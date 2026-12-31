/* واجهة المصاريف والدخل والفئات ورسائل البنك وودجتس الرئيسية. المنطق في ledger.js */
window.Book = function (c) {
  'use strict';
  var L = c.L, X = c.X, A = c.A, $ = c.$, el = c.el, num = c.num;
  var cat = null;      // الفئة المفتوحة
  var editing = null;  // حركة قيد التعديل
  var snapshot = '';   // كما كانت حين فتحناها
  var kind = 'expense';
  var found = [];      // حركات رسائل البنك بانتظار المراجعة
  var inbox = [];      // الرسائل المقروءة: {body, date, from, id, item}
  var preset = null;   // معرّف ثابت لحركة تُضاف يدوياً من رسالة
  var WIDGETS = [['summary', 'المتاح للصرف'], ['debts', 'لي وعليّ'], ['due', 'قريباً (المتكررة)'], ['recent', 'أحدث المعاملات'], ['bank', 'رسائل البنك'], ['accounts', 'حسابات الناس'],
    ['wallet', 'دخل الشهر ومصروفه'], ['quick', 'أزرار الإضافة السريعة'], ['cats', 'أكثر الفئات صرفاً']];
  var DEFAULT_OFF = ['quick', 'cats'];

  function cats() { return c.state().cats || []; }
  function catName(id) {
    var found = cats().filter(function (x) { return x.id === id; })[0];
    return found ? found.name : 'بدون فئة';
  }
  function button(cls, text, label, fn) {
    var b = el('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', fn);
    return b;
  }
  function amount(node, fils, cur) {
    node.replaceChildren(num(fils), cur ? ' ' + L.CURRENCIES[cur] : '');
    return node;
  }
  function empty(box, text) { box.append(el('p', 'empty', text)); }
  // المجاميع بالدينار؛ العملات الأخرى تُذكر منفصلة حتى لا تضيع
  function foreign(list) {
    var sums = {};
    list.forEach(function (m) {
      if (!m.cur) return;
      var t = sums[m.cur] || (sums[m.cur] = { expense: 0, income: 0 });
      t[m.kind] += m.amount;
    });
    return Object.keys(sums).map(function (cur) {
      return ['expense', 'income'].filter(function (k) { return sums[cur][k]; }).map(function (k) {
        return L.KINDS[k] + ' ' + c.masked(L.formatAmount(sums[cur][k])) + ' ' + L.CURRENCIES[cur];
      }).join(' · ');
    }).join(' · ');
  }

  // يحفظ ويعيد الرسم؛ يرجع نص الخطأ
  function apply(res) {
    if (!res.ok) return res.error;
    var err = c.save(res.state);
    if (!err) c.render();
    return err;
  }

  /* ---------- الحركات ---------- */
  function catById(id) { return cats().filter(function (x) { return x.id === id; })[0]; }
  function isProject(id) { var x = catById(id); return !!x && x.group === 'project'; }
  function projects() { return cats().filter(function (x) { return x.group === 'project'; }); }
  function projectOf(m) { return m.proj || (isProject(m.cat) ? m.cat : ''); }

  function moveIcon(m) {
    var x = catById(m.cat);
    if (m.kind === 'income') return 'cash';
    return x && x.group === 'project' ? 'folder' : x && x.group === 'merchant' ? 'cart' : 'tag';
  }
  // inCat: الصف داخل صفحة فئة، فالعنوان من الملاحظة أو الفئة الفرعية لا اسم الصفحة
  function moveRow(m, actions, inCat) {
    var row = el('div', 'move'), info = el('div', 'info');
    var date = el('bdi', '', m.date);
    date.dir = 'ltr';
    var meta = el('small');
    meta.append(date);
    var title = catName(m.cat), note = m.note ? c.masked(L.cut(m.note, 80)) : '';
    var who = m.mem ? memberName(m.mem) : '';
    if (inCat) {
      var sub = m.cat !== inCat && catById(m.cat);
      var extra = m.proj && m.proj === m.cat ? '' : m.proj && m.proj !== inCat && catById(m.proj);
      title = who || (sub ? sub.name : note || L.KINDS[m.kind]);
      if (sub && who) meta.append(' · ', sub.name);
      if ((sub || who) && note) meta.append(' · ', note);
      if (extra) meta.append(' · ', extra.name);
    } else {
      if (m.proj && catById(m.proj)) meta.append(' · ', catById(m.proj).name);
      if (who) meta.append(' · ', who);
      if (note) meta.append(' · ', note);
    }
    info.append(el('bdi', 'name', title), meta);
    var sum = amount(el('span', 'amt ' + (m.kind === 'expense' ? 'owe-t' : 'owed-t')), m.amount, m.cur);
    sum.prepend(m.kind === 'expense' ? '▼ ' : '▲ ');
    if (!inCat) {
      var mark = el('span', 'ic'), its = catById(m.cat);
      if (its) mark.classList.add('tint', 'k-' + L.catColor(its));
      mark.append(c.icon(moveIcon(m)));
      row.append(mark);
    }
    row.append(info, sum);
    if (actions) {
      var acts = el('span', 'acts'), what = L.KINDS[m.kind] + ' ' + catName(m.cat) + ' ' + m.date;
      acts.append(button('edit', '✎', 'تعديل ' + what, function () { open(m.kind, { move: m }); }),
        button('del owe-t', '✕', 'حذف ' + what, function () {
          if (!confirm('حذف ' + what + '؟')) return;
          c.sync();
          apply({ ok: true, state: L.removeMove(c.state(), m.id) });
        }));
      row.append(acts);
    }
    return row;
  }

  // أنواع الفئات المستعملة: المحجوزة أولاً ثم ما كتبه المستخدم
  function groups() {
    var used = cats().map(function (x) { return x.group; });
    var own = used.filter(function (g, i) { return !Object.prototype.hasOwnProperty.call(L.GROUPS, g) && used.indexOf(g) === i; })
      .sort(function (a, b) { return a.localeCompare(b, 'ar'); });
    return Object.keys(L.GROUPS).concat(own);
  }
  // اسم النوع كما يكتبه المستخدم
  function typeName(g) { return g === 'project' ? 'مشروع' : g === 'merchant' ? 'تاجر' : g === 'general' ? 'عام' : g; }

  function fillCats(select, chosen) {
    var options = [new Option('بدون فئة', '')];
    groups().forEach(function (g) {
      var list = cats().filter(function (x) { return x.group === g; });
      if (!list.length) return;
      var group = document.createElement('optgroup');
      group.label = L.groupLabel(g);
      list.forEach(function (x) { group.append(new Option(x.name, x.id)); });
      options.push(group);
    });
    select.replaceChildren.apply(select, options);
    select.value = chosen || '';
    if (select.selectedIndex === -1) select.value = '';
  }

  /* ---------- ألوان الفئات ---------- */
  var COLOR_NAMES = { indigo: 'نيلي', emerald: 'أخضر', amber: 'كهرماني', red: 'أحمر', violet: 'بنفسجي', cyan: 'سماوي',
    pink: 'وردي', lime: 'ليموني', orange: 'برتقالي', teal: 'فيروزي', blue: 'أزرق', purple: 'أرجواني' };
  function dot(x) {
    var d = el('i', 'cdot k-' + L.catColor(x));
    d.setAttribute('aria-hidden', 'true');
    return d;
  }
  ['c-color', 'e-color'].forEach(function (id) {
    L.CAT_COLORS.forEach(function (key) {
      var label = el('label', 'k-' + key), radio = el('input');
      radio.type = 'radio';
      radio.name = id;
      radio.value = key;
      radio.setAttribute('aria-label', COLOR_NAMES[key]);
      label.title = COLOR_NAMES[key];
      label.append(radio, el('span'));
      $(id).append(label);
    });
  });
  function choice(id) {
    var on = $(id).querySelector('input:checked');
    return on ? on.value : '';
  }
  function choose(id, value) {
    Array.prototype.forEach.call($(id).querySelectorAll('input'), function (r) { r.checked = r.value === value; });
    $(id).dataset.initial = value;
  }
  // اللون المشتق لا يُحفظ إلا إذا اختار المستخدم غيره
  function changed(id) { return choice(id) === $(id).dataset.initial ? undefined : choice(id); }
  function flowLabel(x) { return x.flow ? L.KINDS[x.flow] : 'مصروف ودخل'; }
  function fits(x, k) { return !x.flow || x.flow === k; }

  /* ---------- شاشة الإضافة ---------- */
  var type = '';     // نوع الفئة الجديدة المختار
  var proj = '';     // القائمة المختارة
  var secSel = '';   // القسم المختار داخلها
  var memSel = '';   // الشخص المختار
  var picked = '';   // الفئة التي جاء منها النص المكتوب
  var side = '';     // الزر المقترح في تبويب الدين
  var sms = null;    // رسالة البنك التي تُضاف يدوياً
  var dated = false; // للتاريخ قيمة من حركة أو رسالة أو من المستخدم

  function typed() { return L.normalizeName($('mv-cat').value); }
  // اسم مكرر (من جهازين): الفئة التي فُتحت أو اختيرت تسبق غيرها
  function match(text, state) {
    var key = L.nameKey(text);
    if (!key) return null;
    var same = ((state || c.state()).cats || []).filter(function (x) { return L.nameKey(x.name) === key; });
    return same.filter(function (x) { return x.id === picked; })[0] || same[0];
  }
  function findProject(name) {
    var key = L.nameKey(name);
    return projects().filter(function (x) { return L.nameKey(x.name) === key; })[0];
  }
  function chip(text, pressed, fn) {
    var b = button('', text, '', fn);
    b.setAttribute('aria-pressed', String(pressed));
    return b;
  }
  // اقتراحات من فئات المستخدم، وخيار إنشاء ما كتبه
  function renderSugg() {
    var box = $('mv-sugg'), text = typed(), key = L.nameKey(text), hit = match(text);
    box.replaceChildren();
    if (!hit) {
      var used = {};
      (c.state().moves || []).forEach(function (m, i) { used[m.cat] = i + 1; });
      // قبل الكتابة: رقائق مختصرة من آخر الفئات استعمالاً
      var into = key ? box : el('div', 'chips');
      if (!key) box.append(into);
      cats().filter(function (x) { return x.group !== 'project' && L.nameKey(x.name).indexOf(key) !== -1; })
        // المناسبة للمصروف أو الدخل المختار أولاً، ثم الأحدث استعمالاً
        .sort(function (a, b) { return fits(b, kind) - fits(a, kind) || (used[b.id] || 0) - (used[a.id] || 0); })
        .slice(0, key ? 3 : 8).forEach(function (x) {
          var b = button('', '', '', function () { picked = x.id; $('mv-cat').value = x.name; settle(); });
          b.append(dot(x), el('bdi', '', x.name));
          if (key) b.append(el('small', '', flowLabel(x) + (x.group === 'general' ? '' : ' · ' + typeName(x.group))));
          into.append(b);
        });
      if (key) box.append(button('new', 'إنشاء «' + text + '»', '', function () { $('mv-cat').value = text; renderTypes(); settle(); $('mv-sugg').replaceChildren(); }));
    } else box.append(el('p', 'preview', 'النوع: ' + typeName(hit.group) + (fits(hit, kind) ? '' : ' · فئة ' + L.KINDS[hit.flow] + ' موجودة، ستُستعمل')));
    renderTypes();
  }
  function renderTypes() {
    var fresh = !!typed() && !match(typed());
    $('mv-type-box').hidden = !fresh;
    var box = $('mv-types');
    box.replaceChildren();
    // أنواع المستخدم فقط؛ لا شيء جاهز
    groups().filter(function (g) { return g !== 'project' && cats().some(function (x) { return x.group === g; }); }).forEach(function (g) {
      box.append(chip(typeName(g), type === g, function () { type = type === g ? '' : g; $('mv-type').hidden = true; renderTypes(); }));
    });
    var other = chip('+ اكتب نوع', type === '__new', function () {
      type = '__new';
      $('mv-type').hidden = false;
      renderTypes();
      $('mv-type').focus();
    });
    other.classList.add('dash');
    box.append(other);
  }
  function renderProjs() {
    var box = $('mv-projs');
    function pick(id) { if (proj !== id) secSel = memSel = ''; proj = id; closeNew(); renderProjs(); }
    box.replaceChildren(chip('بدون', !proj, function () { pick(''); }));
    var list = projects();
    // ربط قديم بفئة تغيّر نوعها: يبقى ظاهراً حتى يفكه المستخدم
    var old = editing && editing.proj && !isProject(editing.proj) && catById(editing.proj);
    if (old && proj === old.id) list = list.concat([old]);
    list.forEach(function (x) {
      box.append(chip(x.name, proj === x.id, function () { pick(x.id); }));
    });
    var add = button('dash', '+ مشروع', 'مشروع جديد', function () {
      $('mv-new-box').hidden = false;
      $('mv-new').focus();
    });
    box.append(add);
    renderWho();
  }
  // أقسام القائمة المختارة وأشخاصها، كلها اختيارية
  function renderWho() {
    var sections = (c.state().sections || []).filter(function (x) { return x.proj === proj; });
    // بلا قائمة: فقط الشخص المختار الذي حُذفت قائمته، حتى لا ينفصل عن دفعته
    var all = (c.state().members || []).filter(function (x) { return proj ? x.proj === proj : !x.proj && x.id === memSel; });
    var mem = all.filter(function (x) { return x.id === memSel; })[0];
    if (!mem) memSel = '';
    else secSel = mem.sec || '';
    if (!sections.some(function (x) { return x.id === secSel; })) secSel = '';
    var members = all.filter(function (x) { return !secSel || x.sec === secSel; });
    $('mv-who').hidden = !sections.length && !all.length;
    $('mv-secs-box').hidden = !sections.length;
    $('mv-mems-box').hidden = !members.length;
    $('mv-secs').replaceChildren.apply($('mv-secs'), sections.map(function (x) {
      return chip(x.name, secSel === x.id, function () { secSel = secSel === x.id ? '' : x.id; memSel = ''; renderWho(); });
    }));
    memberLock();
    $('mv-mems').replaceChildren.apply($('mv-mems'), members.map(function (x) {
      return chip(x.name, memSel === x.id, function () {
        if (memSel === x.id) memSel = '';
        else { memSel = x.id; secSel = x.sec || ''; }
        renderWho();
      });
    }));
  }
  function closeNew() {
    $('mv-new').value = '';
    $('mv-new-box').hidden = true;
  }
  // يُخفي لوحة الأرقام أثناء الكتابة بلوحة الهاتف
  function typing(on) { $('move-dialog').classList.toggle('typing', on); }
  function settle() {
    typing(false);
    if (document.activeElement) document.activeElement.blur();
    var hit = match(typed());
    if (hit) renderSugg();
  }

  // المبلغ قد يكون عملية حسابية
  function amountValue() {
    var raw = $('mv-amount').value.trim();
    if (!/[0-9\u0660-\u0669\u06F0-\u06F9]\s*[+\-*\/×÷−]/.test(raw)) return raw;
    var v = L.calculate(raw);
    return v === null ? '' : v;
  }
  function fitAmount() {
    var i = $('mv-amount');
    i.style.fontSize = '';
    var size = parseFloat(getComputedStyle(i).fontSize);
    while (i.scrollWidth > i.clientWidth && size > 16) i.style.fontSize = (size -= 2) + 'px';
  }
  function preview() {
    fitAmount();
    var f = L.parseAmount(amountValue());
    $('q-preview').textContent = f ? '= ' + L.formatAmount(f) + ' ' + L.CURRENCIES[$('mv-cur').value] : '';
    $('q-words').textContent = f ? c.words(f, $('mv-cur').value) : '';
    $('mv-unit').textContent = { JOD: 'د.أ', USD: '$', SAR: 'ر.س' }[$('mv-cur').value];
  }

  function setKind(k) {
    kind = k;
    var debt = k === 'debt';
    // الإضافة الجديدة بتاريخ اليوم ولو كان المعروض شهراً آخر
    if (!dated) $('mv-date').value = c.today();
    Array.prototype.forEach.call(document.querySelectorAll('#add-kind [data-kind]'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.kind === k));
    });
    $('move-dialog').dataset.kind = k;
    $('add-move').hidden = debt;
    $('add-debt').hidden = !debt;
    $('mv-save').hidden = debt;
    $('q-flow').hidden = $('q-save').hidden = !debt;
    $('q-out').setAttribute('aria-pressed', String(side === 'out'));
    $('q-in').setAttribute('aria-pressed', String(side === 'in'));
    memberLock();
    $('mv-save').textContent = debt ? '' : editing ? 'حفظ التعديل' : 'حفظ ' + (k === 'expense' ? 'المصروف' : 'الدخل');
    $('mv-error').textContent = '';
    debtBalance();
    if (!debt) renderSugg();
  }
  // مع شخص محدد: لا تبويب «دين» (يُفقد الاسم)، والعنوان يقول لمن المبلغ
  function memberLock() {
    var name = memSel && memberName(memSel);
    document.querySelector('#add-kind [data-kind=debt]').disabled = !!editing || !!name;
    $('move-title').textContent = kind === 'debt' ? 'إضافة دين' :
      name && !editing ? (kind === 'expense' ? 'دفعة إلى ' : 'قبض من ') + name :
      (editing ? 'تعديل ' : 'إضافة ') + L.KINDS[kind];
  }
  function debtBalance() {
    var key = L.nameKey($('q-person').value);
    var p = key && L.personBalances(c.state()).filter(function (x) { return x.key === key; })[0];
    $('q-balance').textContent = p && c.balanceText(p) ? 'رصيده الآن: ' + c.masked(c.balanceText(p)) : '';
  }

  // o: {cat, move, sms, person, side, cur}
  function open(k, o) {
    o = o || {};
    c.sync();
    var move = o.move || null;
    sms = o.sms || null;
    dated = !!(o.move || o.sms);
    preset = sms ? sms.id : null;
    editing = move;
    snapshot = move ? JSON.stringify(move) : '';
    side = o.side || '';
    type = '';
    var chosen = move ? move.cat : o.cat || '';
    picked = chosen;
    proj = move ? projectOf(move) : isProject(chosen) ? chosen : '';
    secSel = move ? move.sec || '' : o.sec || '';
    memSel = move ? move.mem || '' : o.mem || '';
    var x = catById(chosen);
    $('mv-cat').value = x && x.group !== 'project' ? x.name : '';
    $('mv-type').value = '';
    $('mv-type').hidden = true;
    closeNew();
    c.fillAmount($('mv-amount'), move ? move.amount : 0);
    $('mv-note').value = move ? move.note : sms ? L.cut(sms.body.replace(/\s+/g, ' '), 200) : '';
    if (dated) $('mv-date').value = move ? move.date : sms.date;
    $('mv-cur').value = (move && move.cur) || o.cur || 'JOD';
    $('q-person').value = o.person || '';
    $('q-person').readOnly = !!o.person;
    c.debtReset();
    $('q-calc').hidden = true;
    $('q-calc-toggle').setAttribute('aria-expanded', 'false');
    typing(false);
    setKind(k);
    renderProjs();
    preview();
    if (!$('move-dialog').open) $('move-dialog').showModal();
    $('move-dialog').querySelector('.add-body').scrollTop = 0;
    fitAmount();
    $('mv-amount').focus();
  }

  $('mv-save').addEventListener('click', function () {
    c.sync();
    var error = $('mv-error');
    if (editing) {
      var now = (c.state().moves || []).filter(function (m) { return m.id === editing.id; })[0];
      if (!now || JSON.stringify(now) !== snapshot) {
        error.textContent = now ? 'تغيّرت الحركة من جهاز أو نافذة ثانية. أغلق وافتحها من جديد.' : 'الحركة حُذفت من جهاز أو نافذة ثانية.';
        return;
      }
    }
    // الفئة المكتوبة: الموجودة بنفس الاسم، وإلا تُنشأ مع الحركة في حفظ واحد
    var state = c.state(), link = proj;
    // اسم قائمة جديدة كُتب ولم يُضغط «إضافة»: يُنشأ أو يُختار مع الحفظ
    var fresh = $('mv-new-box').hidden ? '' : L.normalizeName($('mv-new').value);
    if (fresh) {
      var known = findProject(fresh);
      if (known) link = known.id;
      else {
        var added = L.saveCat(state, { name: fresh, group: 'project' });
        if (!added.ok) { error.textContent = added.error; return; }
        state = added.state;
        link = added.id;
      }
    }
    var name = typed(), hit = match(name, state), catId = hit ? hit.id : '';
    if (name && !hit) {
      var made = L.saveCat(state, { name: name, group: type === '__new' ? $('mv-type').value : type, flow: kind });
      if (!made.ok) { error.textContent = made.error; return; }
      state = made.state;
      catId = made.id;
    }
    // من الحالة الجديدة: قد تكون الفئة المكتوبة أُنشئت الآن بنوع «مشروع»
    var asProject = (state.cats || []).some(function (x) { return x.id === catId && x.group === 'project'; });
    if (asProject && link && link !== catId) { error.textContent = '«' + name + '» اسم مشروع. اكتب فئة أخرى أو اختر نفس المشروع.'; return; }
    // بدون فئة: المشروع هو الفئة، كما في الإصدارات السابقة
    // ربط قديم بفئة لم تعد مشروعاً لا يصير هو الفئة
    if (!catId && link && (state.cats || []).some(function (x) { return x.id === link && x.group === 'project'; })) catId = link;
    var amount = c.isKept($('mv-amount')) ? c.amountOf($('mv-amount')) : amountValue();
    var input = { id: editing ? editing.id : preset || undefined, kind: kind, amount: amount, cat: catId, proj: link,
      mem: link === proj ? memSel : '', sec: link === proj && !memSel ? secSel : '',
      note: $('mv-note').value, date: $('mv-date').value, cur: $('mv-cur').value };
    var res = L.saveMove(state, input);
    if (res.ok && !c.confirmThousands(input.amount, input.cur)) return;
    if (res.ok && !confirmOver(input)) return;
    // ننتقل لشهر الحركة حتى يراها المستخدم
    var before = c.month();
    if (res.ok) c.showMonth(input.date.slice(0, 7));
    var err = apply(res);
    if (err) { c.showMonth(before); error.textContent = err; }
    else {
      $('move-dialog').close();
      if (preset) showMessages();
    }
  });
  // لمن له مستحقات: دفعة أكبر من الباقي له (أو بعد سداده) تحتاج تأكيداً
  function confirmOver(input) {
    if (input.kind !== 'expense' || !input.mem) return true;
    var s = L.memberStats(c.state(), input.mem).cur[input.cur], amount = L.parseAmount(input.amount);
    if (!s || !s.theirs) return true;
    var old = editing && editing.mem === input.mem && (editing.cur || 'JOD') === input.cur ? editing.amount : 0;
    var left = Math.max(s.balance + old, 0);
    if (amount <= left || (old && amount <= old)) return true;
    return confirm((left ? 'المبلغ أكبر من الباقي له (' + L.formatAmount(left) + ').' : 'لا يوجد له باقٍ، وهذه دفعة زيادة.') + ' متابعة؟');
  }
  $('mv-new-add').addEventListener('click', function () {
    c.sync();
    var name = $('mv-new').value, hit = findProject(name);
    if (!hit) {
      var res = L.saveCat(c.state(), { name: name, group: 'project' });
      var err = apply(res);
      if (err) { $('mv-error').textContent = err; return; }
      proj = res.id;
    } else proj = hit.id;
    closeNew();
    $('mv-error').textContent = '';
    settle();
    renderProjs();
  });
  function onEnter(id, fn) {
    $(id).addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); fn(); }
    });
  }
  onEnter('mv-cat', settle);
  function memberName(id) {
    var x = (c.state().members || []).filter(function (y) { return y.id === id; })[0];
    return x ? x.name : '';
  }
  onEnter('mv-type', settle);
  onEnter('mv-new', function () { $('mv-new-add').click(); });
  $('mv-close').addEventListener('click', function () { $('move-dialog').close(); });
  Array.prototype.forEach.call(document.querySelectorAll('#add-kind [data-kind]'), function (b) {
    b.addEventListener('click', function () { setKind(b.dataset.kind); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('#keypad [data-k]'), function (b) {
    // لا يسرق التركيز من خانة المبلغ
    b.addEventListener('pointerdown', function (e) { e.preventDefault(); });
    b.addEventListener('click', function () {
      var input = $('mv-amount'), k = b.dataset.k;
      input.value = k === 'del' ? input.value.slice(0, -1) : (input.value + k).slice(0, 60);
      preview();
    });
  });
  $('mv-amount').addEventListener('input', preview);
  $('mv-date').addEventListener('input', function () { dated = true; });
  $('mv-cur').addEventListener('change', preview);
  $('mv-cat').addEventListener('input', renderSugg);
  $('q-person').addEventListener('input', function () { debtBalance(); c.debtLink(); });
  ['mv-cat', 'mv-type', 'mv-new', 'mv-note', 'q-person', 'q-group'].forEach(function (id) {
    $(id).addEventListener('focus', function () { if (!$(id).readOnly) typing(true); });
  });
  ['focus', 'pointerdown'].forEach(function (type) { $('mv-amount').addEventListener(type, function () { typing(false); }); });
  $('q-calc-toggle').addEventListener('click', function () {
    var show = $('q-calc').hidden;
    $('q-calc').hidden = !show;
    $('q-calc-toggle').setAttribute('aria-expanded', String(show));
    typing(false);
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-op]'), function (b) {
    b.addEventListener('click', function () { $('mv-amount').value += b.dataset.op; preview(); });
  });
  $('q-equals').addEventListener('click', function () {
    var v = L.calculate($('mv-amount').value);
    if (v === null) { $('mv-error').textContent = 'العملية الحسابية غير صحيحة'; return; }
    $('mv-error').textContent = '';
    $('mv-amount').value = v;
    preview();
  });

  /* ---------- شاشة المصاريف ---------- */
  function renderMoney() {
    var all = L.movesList(c.state(), c.month()), t = L.moveTotals(all);
    var key = L.nameKey($('m-search').value);
    var list = !key ? all : all.filter(function (m) { return L.nameKey(catName(m.cat) + ' ' + m.note).indexOf(key) !== -1; });
    $('m-totals').replaceChildren('دخل ', num(t.income), ' · مصاريف ', num(t.expense), ' (هذا الشهر، بدون الراتب والديون)');
    var other = foreign(all);
    if (other) $('m-totals').append(' — بعملات أخرى: ' + other);
    var box = $('m-list');
    box.replaceChildren();
    var day = '';
    list.slice(0, 300).forEach(function (m) {
      if (m.date !== day) {
        day = m.date;
        var t = L.moveTotals(list.filter(function (x) { return x.date === day; }));
        var head = el('h4', 'day'), when = el('bdi', '', day);
        when.dir = 'ltr';
        head.append(when);
        if (t.expense) head.append(' · صرفت ', num(t.expense));
        if (t.income) head.append(' · دخل ', num(t.income));
        box.append(head);
      }
      box.append(moveRow(m, true));
    });
    if (list.length > 300) empty(box, 'تظهر أول 300 حركة. استعمل البحث.');
    if (!list.length) empty(box, key ? 'لا نتائج.' : 'لا مصاريف ولا دخل في هذا الشهر.');
  }
  $('m-search').addEventListener('input', renderMoney);
  $('m-xlsx').addEventListener('click', function () {
    var rows = L.movesList(c.state(), c.month()).reverse().map(function (m) {
      return [m.date, L.KINDS[m.kind], X.catText(c.state(), m), m.amount, L.CURRENCIES[m.cur || 'JOD'], m.note];
    });
    if (!rows.length) { alert('لا توجد حركات في هذا الشهر.'); return; }
    c.exportFile('money-' + c.month() + '.xlsx', X.xlsx({ kind: 'moves', title: 'المصاريف والدخل ' + c.month(), rows: rows }),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });

  // دخل ومصاريف آخر 6 أشهر (دينار، بدون الراتب)
  function renderSix() {
    var box = $('six'), rows = [], y = +c.month().slice(0, 4), m = +c.month().slice(5, 7);
    for (var i = 0; i < 6; i++) {
      var key = y + '-' + (m < 10 ? '0' : '') + m;
      var t = L.moveTotals(L.movesList(c.state(), key));
      rows.push([key, t]);
      if (!--m) { m = 12; y--; }
    }
    var max = rows.reduce(function (a, r) { return Math.max(a, r[1].income, r[1].expense); }, 0);
    box.replaceChildren();
    if (!max) { empty(box, 'لا بيانات بعد.'); return; }
    rows.forEach(function (r) {
      var row = el('div', 'six'), name = el('bdi', '', r[0]);
      name.dir = 'ltr';
      row.append(name);
      [['income', 'دخل'], ['expense', 'مصاريف']].forEach(function (k) {
        var bar = el('progress', k[0] === 'expense' ? 'over' : '');
        bar.max = max;
        bar.value = r[1][k[0]];
        bar.setAttribute('aria-label', k[1] + ' ' + r[0] + ' ' + L.formatAmount(r[1][k[0]]));
        var line = el('div', 'six-line');
        line.append(el('small', '', k[1]), bar, num(r[1][k[0]]));
        row.append(line);
      });
      box.append(row);
    });
  }

  /* ---------- الفئات والمشاريع ---------- */
  var catTab = 'all';
  function renderCats() {
    var box = $('cat-list');
    box.replaceChildren();
    var all = cats().filter(function (x) { return x.group !== 'project'; });
    var list = all.filter(function (x) { return catTab === 'all' || fits(x, catTab); })
      .sort(function (a, b) { return a.name.localeCompare(b.name, 'ar'); });
    var month = c.month();
    $('cat-month').textContent = month === c.today().slice(0, 7) ? 'المبالغ لهذا الشهر' : 'المبالغ لشهر ' + c.monthName(month);
    $('cat-month').hidden = !list.length;
    if (!all.length) empty(box, 'لا توجد فئات بعد. اضغط «جديد» واكتب أول فئة بكلماتك، مثل «بقالة» أو «بنزين».');
    else if (!list.length) empty(box, 'لا فئات ' + L.KINDS[catTab] + ' بعد.');
    // في البداية زر واضح تحت الرسالة، وبعدها إجراء ثانوي أسفل القائمة
    $('cat-suggest').className = all.length ? 'link' : 'btn ghost wide-block';
    list.forEach(function (x) {
      var t = L.moveTotals(L.movesList(c.state(), month, x.id));
      var row = button('catrow cat-item', '', '', function () { openCat(x.id); });
      var mark = el('span', 'ic tint k-' + L.catColor(x)), info = el('span', 'info'), sub = el('small'), sums = el('span', 'sums');
      mark.append(c.icon('hash'));
      sub.append(flowLabel(x));
      if (x.group !== 'general') sub.append(' · ', typeName(x.group));
      if (x.budget && x.flow !== 'income') sub.append(' · الميزانية ', num(x.budget));
      var person = personFor(x.name);
      if (person) sub.append(' · الدين: ' + c.masked(c.balanceText(person)));
      info.append(el('bdi', 'name', x.name), sub);
      if (x.budget && x.flow !== 'income' && t.expense > x.budget) info.append(el('span', 'late', 'تجاوز الميزانية'));
      // في «الكل» لا نخفي مبلغاً من الاتجاه الآخر
      var kinds = catTab !== 'all' ? [catTab] : ['expense', 'income'].filter(function (k) { return t[k] || k === x.flow; });
      if (!kinds.length) kinds = ['expense'];
      kinds.forEach(function (k) {
        var sum = amount(el('span', k === 'expense' ? 'owe-t' : 'owed-t'), t[k]);
        sum.prepend(k === 'expense' ? '▼ ' : '▲ ');
        sum.setAttribute('title', L.KINDS[k]);
        sums.append(sum);
      });
      row.append(mark, info, sums);
      box.append(row);
    });
    $('type-list').replaceChildren.apply($('type-list'), groups().map(function (g) { return new Option(typeName(g)); }));
  }
  Array.prototype.forEach.call(document.querySelectorAll('#cat-tabs [data-flow]'), function (b) {
    b.addEventListener('click', function () {
      catTab = b.dataset.flow;
      Array.prototype.forEach.call(document.querySelectorAll('#cat-tabs [data-flow]'), function (x) {
        x.setAttribute('aria-pressed', String(x === b));
      });
      renderCats();
    });
  });

  /* ---------- الفئات المقترحة ---------- */
  function boxes(id) { return Array.prototype.slice.call($(id || 'sug-dialog').querySelectorAll('input:not(:disabled)')); }
  function openSuggested() {
    c.sync();
    var names = cats().map(function (x) { return L.nameKey(x.name); });
    ['expense', 'income'].forEach(function (flow) {
      var box = $('sug-' + flow).querySelector('div');
      box.replaceChildren.apply(box, L.SUGGESTED.filter(function (s) { return s.flow === flow; }).map(function (s) {
        var label = el('label', 'check'), check = el('input'), taken = names.indexOf(L.nameKey(s.name)) !== -1;
        check.type = 'checkbox';
        check.value = s.key;
        check.disabled = taken;
        label.append(check, dot({ color: s.color }), el('bdi', '', s.name));
        if (taken) label.append(el('small', '', 'موجودة'));
        return label;
      }));
      $('sug-' + flow).querySelector('[data-all]').disabled = !boxes('sug-' + flow).length;
    });
    $('sug-msg').textContent = '';
    $('sug-dialog').showModal();
    c.guard();
  }
  $('cat-suggest').addEventListener('click', openSuggested);
  Array.prototype.forEach.call(document.querySelectorAll('[data-all]'), function (b) {
    b.addEventListener('click', function () { boxes(b.dataset.all).forEach(function (x) { x.checked = true; }); });
  });
  $('sug-cancel').addEventListener('click', function () { $('sug-dialog').close(); });
  $('sug-add').addEventListener('click', function () {
    c.sync();
    var keys = boxes().filter(function (x) { return x.checked; }).map(function (x) { return x.value; });
    if (!keys.length) { $('sug-msg').textContent = 'ما اخترت أي فئة.'; return; }
    var err = apply(L.addSuggested(c.state(), keys));
    if (err) $('sug-msg').textContent = err;
    else $('sug-dialog').close();
  });

  var catEdit = '', catSnapshot = '';
  function budgetRow() { $('c-budget-row').hidden = choice('c-flow') === 'income'; }
  function openCatDialog(id) {
    c.sync();
    var x = id ? catById(id) : null;
    if (id && !x) return;
    catEdit = x ? x.id : '';
    catSnapshot = x ? JSON.stringify(x) : '';
    $('cd-title').textContent = x ? 'تعديل الفئة' : 'فئة جديدة';
    $('c-name').value = x ? x.name : '';
    $('c-group').value = x && x.group !== 'general' ? typeName(x.group) : '';
    choose('c-flow', x ? x.flow || '' : catTab === 'income' ? 'income' : 'expense');
    var used = cats().map(L.catColor);
    choose('c-color', x ? L.catColor(x)
      : L.CAT_COLORS.filter(function (k) { return used.indexOf(k) === -1; })[0] || L.CAT_COLORS[used.length % L.CAT_COLORS.length]);
    c.fillAmount($('c-budget'), x ? x.budget : 0);
    $('c-delete').hidden = !x;
    $('c-msg').textContent = '';
    budgetRow();
    $('cat-dialog').showModal();
    c.guard();
    if (!x) $('c-name').focus();
  }
  $('cat-new').addEventListener('click', function () { openCatDialog(); });
  $('cat-edit').addEventListener('click', function () { openCatDialog(cat); });
  $('c-cancel').addEventListener('click', function () { $('cat-dialog').close(); });
  $('c-flow').addEventListener('change', budgetRow);
  $('cat-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    c.sync();
    if (catEdit && JSON.stringify(catById(catEdit) || null) !== catSnapshot) {
      $('c-msg').textContent = 'تغيّرت الفئة من جهاز أو نافذة ثانية. أغلق وافتحها من جديد.';
      return;
    }
    var flow = choice('c-flow');
    // الميزانية للمصروف فقط؛ فئة الدخل تبقي ما كان محفوظاً
    var budget = flow === 'income' ? (catEdit ? undefined : '') : c.isKept($('c-budget')) ? undefined : $('c-budget').value;
    var res = L.saveCat(c.state(), { id: catEdit || undefined, name: $('c-name').value, group: $('c-group').value,
      flow: flow || undefined, color: catEdit ? changed('c-color') : choice('c-color'), budget: budget });
    var err = apply(res);
    if (err) { $('c-msg').textContent = err; return; }
    $('cat-dialog').close();
    if (cat === res.id) renderCat(true);
    else if (!catEdit && isProject(res.id)) openCat(res.id);
  });

  function personFor(name) {
    var key = L.nameKey(name);
    return L.personBalances(c.state()).filter(function (p) { return p.key === key; })[0];
  }
  // المشاريع كقائمة مجموعات: آخر حركة ورصيد الأعضاء
  function lastOf(id, p) {
    var members = (c.state().members || []).filter(function (m) { return m.proj === id; });
    var names = new Map(members.map(function (m) { return [m.id, m.name]; }));
    var all = p.moves.map(function (m) { return { item: m, what: m.kind === 'income' ? 'قبض' : 'دفعة', mem: m.mem }; })
      .concat((c.state().dues || []).filter(function (d) { return names.has(d.mem); })
        .map(function (d) { return { item: d, what: d.kind === 'income' ? 'لي عليه' : 'له عليّ', mem: d.mem }; }));
    var last = all.sort(function (a, b) {
      return a.item.date < b.item.date ? 1 : a.item.date > b.item.date ? -1 : added(b.item) - added(a.item);
    })[0];
    return { last: last, members: members, names: names };
  }
  function renderProjects() {
    var box = $('proj-list');
    box.replaceChildren();
    var list = projects().map(function (x) {
      var p = L.projectStats(c.state(), x.id), info = lastOf(x.id, p);
      return { x: x, p: p, info: info, date: info.last ? info.last.item.date : '' };
    }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    // المثبّتة أولاً، وكل فريق بترتيبه
    var pins = c.prefs().pins;
    var pinned = function (it) { return pins.indexOf(it.x.id) !== -1; };
    list = list.filter(pinned).concat(list.filter(function (it) { return !pinned(it); }));
    if (!list.length) empty(box, 'لا مشاريع بعد. أنشئ أول مجموعة وأضف أعضاءها.');
    list.forEach(function (it) {
      var x = it.x, p = it.p, info = it.info, last = info.last;
      var row = button('proj grp k-' + L.catColor(x), '', '', function () { openCat(x.id); });
      var face = el('span', 'gface');
      face.append(c.icon('users'));
      var who = el('span', 'who'), line = el('small', 'last');
      var title = el('span', 'proj-title');
      if (pinned(it)) {
        var pin = c.icon('pin');
        pin.classList.add('pin');
        pin.removeAttribute('aria-hidden');
        pin.setAttribute('role', 'img');
        pin.setAttribute('aria-label', 'مثبّت');
        title.append(pin);
      }
      title.append(el('bdi', 'name', x.name));
      who.append(title);
      if (last) {
        if (info.names.has(last.mem)) line.append(el('bdi', '', info.names.get(last.mem)), ': ');
        line.append(last.what + ' ', num(last.item.amount));
        if (last.item.cur) line.append(' ' + L.CURRENCIES[last.item.cur]);
      } else line.textContent = info.members.length ? members(info.members.length) : 'مجموعة جديدة';
      who.append(line);
      if (p.budget) {
        if (p.cost > p.budget) who.append(el('span', 'late', 'تجاوز الميزانية'));
        who.append(meter(p.cost, p.budget, 'الميزانية'));
      }
      var side = el('span', 'side-col');
      var when = el('small', 'when');
      if (it.date) { when.textContent = +it.date.slice(8) + '/' + +it.date.slice(5, 7); when.dir = 'ltr'; }
      side.append(when);
      var roll = L.listRoll(c.state(), x.id);
      var sum = function (label, value, cls) {
        var node = el('span', 'bal ' + cls);
        node.append(el('span', 'w', label), num(value));
        side.append(node);
      };
      if (roll.claim) sum('لي ', roll.claim, 'owed-t');
      if (roll.owe) sum('عليّ ', roll.owe, 'owe-t');
      var other = false;
      Object.keys(roll.foreign).forEach(function (cur) {
        [['لي ', roll.foreign[cur].claim, 'owed-t'], ['عليّ ', roll.foreign[cur].owe, 'owe-t']].forEach(function (x) {
          if (!x[1]) return;
          sum(x[0], x[1], x[2]);
          side.lastChild.append(' ' + L.CURRENCIES[cur]);
          other = true;
        });
      });
      // بلا أرصدة أعضاء: الصافي النقدي
      if (!roll.claim && !roll.owe && !other) sum('الصافي ', p.cash, p.cash < 0 ? 'owe-t' : p.cash > 0 ? 'owed-t' : 'zero-t');
      row.append(face, who, side);
      // زر الخيارات خارج الصف: لا يفتح المشروع
      var item = el('div', 'proj-item'), more = button('proj-more', '', 'خيارات ' + x.name, function () { openMenu(x.id); });
      more.append(c.icon('more'));
      item.append(row, more);
      box.append(item);
    });
    // أول مرة: النموذج مفتوح
    if (!list.length) $('proj-new').open = true;
  }
  /* ---------- خيارات المشروع من القائمة ---------- */
  var menuFor = null;
  function openMenu(id) {
    c.sync();
    var x = catById(id);
    if (!x) return;
    menuFor = id;
    $('pm-title').replaceChildren(el('bdi', '', x.name));
    $('pm-pin').textContent = c.prefs().pins.indexOf(id) === -1 ? 'تثبيت المشروع' : 'إلغاء التثبيت';
    $('pm-dialog').showModal();
    c.guard();
  }
  // يغلق القائمة ثم ينفّذ، إن بقي المشروع موجوداً
  function fromMenu(button, act) {
    $(button).addEventListener('click', function () {
      $('pm-dialog').close();
      c.sync();
      if (catById(menuFor)) act(menuFor);
    });
  }
  function unpin(id) { return c.prefs().pins.filter(function (x) { return x !== id; }); }
  fromMenu('pm-pin', function (id) {
    var pins = unpin(id);
    if (pins.length === c.prefs().pins.length) pins.push(id);
    c.setPref('pins', pins);
    renderProjects();
  });
  fromMenu('pm-invoice', function (id) { c.invoice(id); });
  fromMenu('pm-rename', function (id) {
    openCat(id);
    $('cat-edit-box').open = true;
    $('cat-edit-box').scrollIntoView();
    $('e-name').focus();
  });
  // نفس الحذف وتأكيده من صفحة المشروع
  fromMenu('pm-delete', function (id) { cat = id; removeShown(); });
  $('pm-close').addEventListener('click', function () { $('pm-dialog').close(); });
  function members(n) { return n === 1 ? 'عضو واحد' : n === 2 ? 'عضوان' : n + (n <= 10 ? ' أعضاء' : ' عضواً'); }
  function meter(value, max, label) {
    var bar = el('progress', value > max ? 'over' : '');
    bar.max = max;
    bar.value = Math.min(value, max);
    if (label) bar.setAttribute('aria-label', label);
    return bar;
  }
  function openCat(id) {
    cat = id;
    $('grp-more').open = false;
    $('e-msg').textContent = '';
    renderCat(true);
    c.go('cat');
  }
  function parent() { return isProject(cat) ? 'projects' : 'cats'; }
  function renderCat(fill) {
    var x = catById(cat);
    if (!x) {
      cat = null;
      if (c.view() === 'cat') c.go('projects');
      return;
    }
    var project = x.group === 'project';
    var p = project ? L.projectStats(c.state(), x.id) : null;
    var list = project ? p.moves : L.movesList(c.state(), null, x.id), t = L.moveTotals(list);
    $('cat-title').replaceChildren(dot(x), x.name);
    var view = $('cat-title').closest('section');
    view.classList.toggle('group', project);
    $('grp-face').className = 'gface k-' + L.catColor(x);
    $('grp-face').toggleAttribute('hidden', !project);
    var names = (c.state().members || []).filter(function (m) { return m.proj === x.id; }).map(function (m) { return m.name; });
    $('grp-names').hidden = !project;
    // المشروع: ثلاثة أرقام في البطاقة، والباقي مطوي تحت «تفاصيل المشروع»
    $('grp-more-sum').hidden = $('grp-lines').hidden = $('grp-owe-box').hidden = !project;
    $('cat-net-box').hidden = project;
    if (!project) $('grp-more').open = true;
    $(project ? 'grp-net' : 'cat-net-box').append($('cat-net'));
    if (project) $('grp-more').append($('cat-moves-card'));
    else $('cat-edit-box').before($('cat-moves-card'));
    $('grp-names').textContent = names.length ? members(names.length) + ': ' + names.join('، ') : 'لا أعضاء بعد';
    $('cat-type').textContent = project ? '' : flowLabel(x) + (x.group === 'general' ? '' : ' · النوع: ' + typeName(x.group));
    $('cat-edit').hidden = project;
    $('cat-edit-box').hidden = !project;
    $('cat-back-text').textContent = project ? 'المشاريع' : 'كل الفئات';
    $('cat-income-label').textContent = project ? 'قبضت' : 'دخل';
    $('cat-expense-label').textContent = project ? 'دفعت' : 'صرفت';
    amount($('cat-expense'), t.expense);
    amount($('cat-income'), t.income);
    amount($('cat-net'), t.income - t.expense);
    $('cat-net').className = t.income < t.expense ? 'owe-t' : 'owed-t';
    var other = foreign(list);
    $('cat-foreign').textContent = other ? 'بعملات أخرى (لا تدخل في المجاميع): ' + other : '';

    $('proj-contract').hidden = !(project && x.contract);
    if (project && x.contract) {
      amount($('proj-value'), x.contract);
      amount($('proj-expected'), p.expected);
      $('proj-expected').className = p.expected < 0 ? 'owe-t' : 'owed-t';
    }

    // تجاوز الميزانية يبقى ظاهراً والتفاصيل مطوية
    $('grp-alarm').textContent = project && x.budget && p.cost > x.budget ? ' ⚠ تجاوزت الميزانية' : '';
    var box = $('cat-budget-box'), bar = $('cat-budget'), text = $('cat-budget-text');
    box.hidden = bar.hidden = text.hidden = !x.budget || x.flow === 'income';
    if (x.budget) {
      var used = project ? p.cost : t.expense;
      var share = Math.round(used * 100 / x.budget);
      bar.value = Math.min(100, share);
      bar.classList.toggle('over', used > x.budget);
      box.classList.toggle('alarm', used > x.budget);
      text.replaceChildren(used > x.budget ? '⚠ تجاوزت الميزانية بـ ' : share >= 80 ? '⚠ قاربت الميزانية (' + share + '%). المتبقي ' : 'المتبقي من الميزانية ',
        num(Math.abs(x.budget - used)), ' من ', num(x.budget));
      if (used !== t.expense) text.append(' · تشمل المستحق غير المدفوع');
    }

    // «بدون نوع» وحده يكرر رقم المصروف
    $('proj-types-box').hidden = !(project && p.types.some(function (pair) { return pair[0]; }));
    var types = $('proj-types');
    types.replaceChildren();
    if (project) p.types.forEach(function (pair) {
      var row = el('div', 'type-row'), top = el('b'), label = pair[0] ? typeName(pair[0]) : 'بدون نوع';
      top.append(el('span', '', label), num(pair[1]));
      row.append(top, meter(pair[1], p.types[0][1], label));
      types.append(row);
    });

    $('cat-add-expense').textContent = 'مصروف';
    $('cat-add-income').textContent = project ? 'قبض' : 'دخل';

    $('list-people').hidden = !project;
    if (project) c.renderList(x.id);
    var person = personFor(x.name);
    $('cat-person').hidden = !person;
    if (person) $('cat-person').textContent = '⇄ حوالاته ورصيده (' + person.count + ')';
    $('cat-person').onclick = function () { c.openAccount(person.key); };
    var moves = $('cat-moves');
    moves.replaceChildren();
    moves.classList.toggle('timeline', project);
    list.slice(0, 300).forEach(function (m) { moves.append(moveRow(m, true, x.id)); });
    if (!list.length) empty(moves, project ? 'لا حركات على هذا المشروع بعد.' : 'لا حركات على هذه الفئة بعد.');
    if (fill) {
      choose('e-color', L.catColor(x));
      $('e-name').value = x.name;
      $('e-group').value = typeName(x.group);
      c.fillAmount($('e-budget'), x.budget);
      c.fillAmount($('e-contract'), x.contract);
    }
  }
  $('cat-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    c.sync();
    var err = apply(L.saveCat(c.state(), { name: $('c-name').value, group: $('c-group').value, budget: $('c-budget').value }));
    $('c-msg').textContent = err || 'تمت الإضافة.';
    $('c-msg').classList.toggle('error', !!err);
    if (!err) $('c-name').value = $('c-group').value = $('c-budget').value = '';
  });
  $('proj-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    c.sync();
    var res = L.saveCat(c.state(), { name: $('p-name').value, group: 'project', contract: $('p-contract').value, budget: $('p-budget').value });
    var err = apply(res);
    $('p-msg').textContent = err;
    $('p-msg').classList.toggle('error', !!err);
    if (err) return;
    $('p-name').value = $('p-contract').value = $('p-budget').value = '';
    $('proj-new').open = false;
    openCat(res.id);
  });
  $('cat-back').addEventListener('click', function () { c.go(parent()); });
  $('e-save').addEventListener('click', function () {
    c.sync();
    if (!catById(cat)) return;
    // الخانة المخفية الفارغة لا تُرسل، فتبقى القيمة المحفوظة
    var sent = function (id) { return c.isKept($(id)) ? undefined : $(id).value; };
    var err = apply(L.saveCat(c.state(), { id: cat, name: $('e-name').value, group: $('e-group').value,
      budget: sent('e-budget'), contract: sent('e-contract'), color: changed('e-color') }));
    if (!err) renderCat(true);
    $('e-msg').textContent = err || 'تم الحفظ.';
    $('e-msg').classList.toggle('error', !!err);
  });
  function removeShown() {
    var project = isProject(cat), back = parent();
    if (!confirm(project ? 'حذف المشروع «' + catName(cat) + '»؟ حركاتها تبقى ويُفك ربطها بها، وسجلات أعضائه تبقى في صفحة «الناس».'
      : 'حذف الفئة «' + catName(cat) + '»؟ حركاتها تبقى بدون فئة.')) return;
    c.sync();
    var gone = cat;
    cat = null;
    if (apply({ ok: true, state: L.removeCat(c.state(), gone) })) cat = gone;
    else {
      c.setPref('pins', unpin(gone));
      if ($('cat-dialog').open) $('cat-dialog').close();
      c.go(back);
    }
  }
  $('e-delete').addEventListener('click', removeShown);
  $('c-delete').addEventListener('click', removeShown);
  function add(k, o) { open(k, o); }
  $('cat-add-expense').addEventListener('click', function () { open('expense', { cat: cat }); c.guard(); });
  $('cat-add-income').addEventListener('click', function () { open('income', { cat: cat }); c.guard(); });
  $('m-expense').addEventListener('click', function () { open('expense'); });
  $('m-income').addEventListener('click', function () { open('income'); });
  $('h-expense').addEventListener('click', function () { open('expense'); });
  $('h-income').addEventListener('click', function () { open('income'); });
  $('h-transfer').addEventListener('click', c.openQuick);
  $('h-bank').addEventListener('click', function () { c.go('bank'); });
  $('h-bank-banner').addEventListener('click', function () { c.go('bank'); });
  function tappable(node, fn) {
    node.addEventListener('click', fn);
    node.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }
  tappable($('salary-card'), function () { c.go('salary'); });
  $('w-all').addEventListener('click', function () { c.go('money'); });

  /* ---------- رسائل البنك ---------- */
  function smsSay(text, isError) {
    $('sms-msg').textContent = text;
    $('sms-msg').classList.toggle('error', !!isError);
  }
  // messages: [{body, date, from}]
  function review(messages) {
    inbox = messages.map(function (m) {
      var date = m.date || c.today();
      var item = L.parseSms(m.body, date);
      // معرّف 1.15 (تاريخ ونص) نبقيه للتعرف على ما سُجّل، ونضيف وقت الرسالة للتفريق بين المتطابقتين
      var legacy = [L.smsId(m.body, date)].concat(item ? [item.id] : []);
      var id = item ? item.id : legacy[0];
      if (m.ts) id += '_' + m.ts.toString(36);
      if (item) item.id = id;
      return { body: m.body, date: date, from: m.from || '', id: id, legacy: legacy, item: item };
    });
    renderSenders();
    showMessages();
  }
  // المرسلون المختارون: المحفوظ، وإلا كل من له رسالة مفهومة
  function chosen() {
    var saved = c.prefs().smsFrom;
    if (saved) return saved;
    return inbox.filter(function (m) { return m.item; }).map(function (m) { return m.from; });
  }
  function renderSenders() {
    var counts = new Map(), on = chosen();
    inbox.forEach(function (m) { if (m.from) counts.set(m.from, (counts.get(m.from) || 0) + 1); });
    var box = $('sms-from');
    box.replaceChildren();
    $('sms-from-box').hidden = !counts.size;
    Array.from(counts).sort(function (a, b) {
      return (on.indexOf(b[0]) !== -1) - (on.indexOf(a[0]) !== -1) || b[1] - a[1];
    }).forEach(function (pair) {
      var label = el('label', 'check'), check = el('input');
      check.type = 'checkbox';
      check.value = pair[0];
      check.checked = on.indexOf(pair[0]) !== -1;
      check.addEventListener('change', function () {
        var list = chosen().filter(function (x) { return x !== pair[0]; });
        c.setPref('smsFrom', (check.checked ? list.concat([pair[0]]) : list).slice(-100));
        showMessages();
      });
      label.append(check, el('bdi', '', pair[0]), ' (' + pair[1] + ')');
      box.append(label);
    });
  }
  function showMessages() {
    c.sync();
    var seen = new Set(c.prefs().smsSeen.concat((c.state().moves || []).map(function (m) { return m.id; })));
    var on = chosen(), other = [];
    found = [];
    inbox.forEach(function (m) {
      if (seen.has(m.id) || m.legacy.some(function (x) { return seen.has(x); }) || (m.from && on.indexOf(m.from) === -1)) return;
      seen.add(m.id);
      if (m.item) found.push(m.item);
      else other.push(m);
    });
    renderSms();
    renderOther(other);
    if (found.length) smsSay('وجدنا ' + found.length + ' حركة. راجعها ثم اضغط «تسجيل المحدد».');
    else if (inbox.some(function (m) { return m.from; }) && !on.length) smsSay('اختر مرسل البنك من القائمة.');
    else smsSay('لا توجد رسائل بنك جديدة نفهمها.');
  }
  // رسائل من المرسلين المختارين لم نفهمها: يضيفها المستخدم بيده
  function renderOther(list) {
    var box = $('sms-other');
    box.replaceChildren();
    $('sms-other-box').hidden = !list.length;
    $('sms-other-title').textContent = 'رسائل ما فهمناها (' + list.length + ')';
    list.slice(0, 100).forEach(function (m) {
      var row = el('div', 'sms'), date = el('bdi', '', m.date);
      date.dir = 'ltr';
      var head = el('b', '', m.from);
      head.append(' ', date);
      row.append(head, el('p', '', c.masked(L.cut(m.body, 300))), button('btn ghost', 'إضافتها كحركة', 'إضافة رسالة ' + m.date, function () {
        open('expense', { sms: m });
      }));
      box.append(row);
    });
  }
  function renderBank() {
    var n = found.length;
    $('bank-title').textContent = n ? n + (n === 1 ? ' حركة' : n <= 10 ? ' حركات' : ' حركة') + ' من رسائل البنك' : 'رسائل البنك';
    $('bank-sub').textContent = n ? 'راجعها وأكّدها بلمسة' : 'اقرأ رسائل البنك وسجّل حركاتها';
  }
  function renderSms() {
    renderBank();
    var box = $('sms-list');
    box.replaceChildren();
    found.forEach(function (item) {
      var row = el('div', 'sms'), label = el('label', 'check'), check = el('input');
      check.type = 'checkbox';
      // إزالة العلامة تبقى بعد «تسجيل المحدد»
      var isSalary = item.kind === 'income' && /راتب|salary/i.test(item.note) && L.salaryFor(c.state(), item.date.slice(0, 7)) > 0;
      if (isSalary && item.skip === undefined) item.skip = true;
      check.checked = !item.skip;
      check.addEventListener('change', function () { item.skip = !check.checked; });
      var date = el('bdi', '', item.date);
      date.dir = 'ltr';
      label.append(check, amount(el('b'), item.amount, item.cur), ' · ', date);
      var line = el('div', 'row'), type = el('select'), where = el('select');
      type.setAttribute('aria-label', 'النوع');
      where.setAttribute('aria-label', 'الفئة');
      Object.keys(L.KINDS).forEach(function (k) { type.append(new Option(L.KINDS[k], k)); });
      type.value = item.kind;
      type.addEventListener('change', function () { item.kind = type.value; });
      // اسم فئة مذكور في الرسالة يختارها
      var key = L.nameKey(item.note);
      var hit = cats().filter(function (x) { return key.indexOf(L.nameKey(x.name)) !== -1; })[0];
      fillCats(where, item.cat !== undefined ? item.cat : hit && hit.id);
      where.addEventListener('change', function () { item.cat = where.value; });
      line.append(type, where);
      row.append(label, line, el('p', '', c.masked(item.note)));
      if (isSalary) row.append(el('p', 'owe-t', 'راتبك مسجّل في «الراتب»، فلا تسجّله مرة ثانية.'));
      item.check = check;
      item.type = type;
      item.where = where;
      box.append(row);
    });
    $('sms-actions').hidden = !found.length;
  }
  $('sms-save').addEventListener('click', function () {
    c.sync();
    var state = c.state(), count = 0, left = [];
    found.forEach(function (item) {
      if (!item.check.checked) { left.push(item); return; }
      var res = L.saveMove(state, { id: item.id, kind: item.type.value, cat: item.where.value, cur: item.cur,
        amount: L.formatAmount(item.amount).replace(/,/g, ''), date: item.date, note: item.note });
      if (res.ok) { state = res.state; count++; }
      else left.push(item);
    });
    if (!count) { smsSay('لم تحدد أي حركة.', true); return; }
    var err = c.save(state);
    if (err) { smsSay(err, true); return; }
    found = left;
    renderSms();
    c.render();
    smsSay('سجّلنا ' + count + ' حركة.');
  });
  $('sms-dismiss').addEventListener('click', function () {
    var drop = found.filter(function (i) { return !i.check.checked; });
    if (!drop.length) { smsSay('أزل العلامة عن الحركات التي تريد تجاهلها.', true); return; }
    c.setPref('smsSeen', c.prefs().smsSeen.concat(drop.map(function (i) { return i.id; })).slice(-2000));
    found = found.filter(function (i) { return i.check.checked; });
    renderSms();
    smsSay('تجاهلنا ' + drop.length + '.');
  });
  $('sms-parse').addEventListener('click', function () {
    review($('sms-text').value.split('\n').filter(function (x) { return x.trim(); }).map(function (body) { return { body: body }; }));
  });
  $('sms-read').addEventListener('click', function () {
    smsSay('جارٍ القراءة…');
    A.readSms(+$('sms-days').value);
  });
  // يستدعيها تطبيق أندرويد: المصفوفة أو null إذا رُفض الإذن
  window.onSms = function (messages) {
    if (!messages) {
      smsSay('لم يُمنح إذن الرسائل. من إعدادات الهاتف: التطبيقات ← Wallet ← الأذونات ← الرسائل. إذا كان مقفلاً اضغط ⋮ ثم «السماح بالإعدادات المحظورة». أو الصق الرسالة هنا.', true);
      return;
    }
    review(messages);
  };

  /* ---------- ودجتس الرئيسية ---------- */
  function order() {
    var saved = c.prefs().order, ids = WIDGETS.map(function (w) { return w[0]; });
    var list = saved.filter(function (id, i) { return ids.indexOf(id) !== -1 && saved.indexOf(id) === i; });
    // الودجت الجديد يأخذ مكانه الافتراضي لا آخر القائمة
    ids.forEach(function (id, i) {
      if (list.indexOf(id) === -1) list.splice(i ? list.indexOf(ids[i - 1]) + 1 : 0, 0, id);
    });
    return list;
  }
  function isOff(id) {
    var p = c.prefs();
    return p.off.indexOf(id) !== -1 || (DEFAULT_OFF.indexOf(id) !== -1 && p.on.indexOf(id) === -1);
  }
  function arrange() {
    var main = document.querySelector('main');
    var first = main.querySelector('[data-widget]'), marker = document.createComment('');
    main.insertBefore(marker, first);
    order().forEach(function (id) {
      var node = main.querySelector('[data-widget="' + id + '"]');
      node.classList.toggle('w-off', isOff(id));
      main.insertBefore(node, marker);
    });
    marker.remove();
    var box = $('widgets'), list = order();
    box.replaceChildren();
    list.forEach(function (id, i) {
      var name = WIDGETS.filter(function (w) { return w[0] === id; })[0][1];
      var row = el('div', 'widget-row'), label = el('label', 'check'), check = el('input');
      check.type = 'checkbox';
      check.checked = !isOff(id);
      check.addEventListener('change', function () {
        var without = function (list) { return list.filter(function (x) { return x !== id; }); };
        var off = without(c.prefs().off), on = without(c.prefs().on);
        c.setPref('off', check.checked ? off : off.concat([id]));
        c.setPref('on', check.checked ? on.concat([id]) : on);
        arrange();
      });
      label.append(check, name);
      var up = button('btn ghost', '▲', 'رفع ' + name, function () {
        var next = order();
        next.splice(i - 1, 0, next.splice(i, 1)[0]);
        c.setPref('order', next);
        arrange();
      });
      up.disabled = !i;
      row.append(label, up);
      box.append(row);
    });
  }
  // حوالة أو دين في «آخر الحركات»، بنفس تسمية شاشة الحساب
  function debtRow(e) {
    var row = el('div', 'move'), info = el('div', 'info'), mark = el('span', 'ic face', Array.from(e.person)[0]);
    mark.classList.add(c.avatarClass(e.person));
    mark.setAttribute('aria-hidden', 'true');
    var date = el('bdi', '', e.date);
    date.dir = 'ltr';
    var meta = el('small');
    meta.append(date, ' · ', e.type === 'in' ? 'استلمت منه' : 'حوّلت له');
    if (e.note) meta.append(' · ', c.masked(L.cut(e.note, 80)));
    info.append(el('bdi', 'name', e.person), meta);
    var sum = amount(el('span', 'amt ' + (e.type === 'in' ? 'owe-t' : 'owed-t')), e.amount, e.cur);
    sum.prepend(el('small', 'dir', e.type === 'in' ? '▲ له ' : '▼ عليه '));
    row.append(mark, info, sum);
    return row;
  }
  // وقت الإضافة من المعرّف، للترتيب داخل اليوم الواحد
  function added(x) { return /^[0-9a-z]{8}-/.test(x.id) ? parseInt(x.id.split('-')[0], 36) : 0; }
  function latest(count) {
    var moves = L.movesList(c.state()).map(function (m) {
      return { item: m, row: function () { return moveRow(m, false); }, go: function () { open(m.kind, { move: m }); } };
    });
    var debts = c.state().entries.slice().reverse().map(function (e) {
      return { item: e, row: function () { return debtRow(e); }, go: function () { c.openAccount(L.nameKey(e.person)); } };
    });
    return moves.concat(debts).sort(function (a, b) {
      return a.item.date < b.item.date ? 1 : a.item.date > b.item.date ? -1 : added(b.item) - added(a.item);
    }).slice(0, count);
  }
  function renderWidgets() {
    var m = L.monthSummary(c.state(), c.month());
    var income = m.salary + m.income;
    amount($('w-income'), income);
    amount($('w-expense'), m.expense);
    amount($('w-net'), income - m.expense);
    renderBank();
    var box = $('w-cats');
    box.replaceChildren();
    var spend = L.spendByCat(c.state(), c.month()).slice(0, 4);
    spend.forEach(function (pair) {
      var row = button('catrow', '', '', function () { if (pair[0]) openCat(pair[0]); else c.go('money'); });
      var top = el('b'), bar = el('progress'), x = catById(pair[0]), title = el('span', 'name');
      if (x) { row.classList.add('k-' + L.catColor(x)); title.append(dot(x)); }
      title.append(el('bdi', '', catName(pair[0])));
      top.append(title, amount(el('span'), pair[1]));
      bar.max = spend[0][1];
      bar.value = pair[1];
      row.append(top, bar);
      box.append(row);
    });
    if (!spend.length) empty(box, 'لا مصاريف هذا الشهر.');
    box = $('w-recent');
    box.replaceChildren();
    var recent = latest(5);
    recent.forEach(function (x) {
      var row = x.row();
      row.classList.add('tap');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      tappable(row, x.go);
      box.append(row);
    });
    if (!recent.length) empty(box, 'لا حركات بعد.');
    // ودجت شاشة الهاتف: نخفي المبلغ مع القفل أو «إخفاء المبالغ»
    pushWidget();
  }
  // دائماً الشهر الحالي، لا الشهر المعروض. مخفي مع القفل أو «إخفاء المبالغ»
  function pushWidget() {
    if (!(A && A.setWidget)) return;
    var hidden = c.prefs().hide || localStorage.getItem('debts-ledger-v1-lock');
    // نفس رقم الواجهة للشهر الحالي: المتبقي ناقص المحجوز للمتكررة
    var today = c.today(), month = today.slice(0, 7);
    var now = L.monthSummary(c.state(), month), free = now.remaining - L.reserved(c.state(), month, today);
    A.setWidget(hidden ? '••••' : L.formatAmount(free) + ' دينار', hidden ? '' : 'مصاريف ' + L.formatAmount(now.expense));
  }

  // أزرار ودجت الهاتف. مع القفل ننتظر فتحه
  window.onShortcut = function (name) {
    if (window.Lock && window.Lock.locked()) { setTimeout(function () { window.onShortcut(name); }, 500); return; }
    if (name === 'expense' || name === 'income') {
      if (!document.querySelector('dialog[open]')) open(name);
    }
  };

  return {
    add: add,
    parent: parent,
    openCat: openCat,
    listRow: function (m, id) { return moveRow(m, true, id); },
    current: function () { return cat; },
    amountValue: amountValue,
    refill: function () { c.refill($('e-budget')); c.refill($('e-contract')); },
    start: function () {
      $('sms-phone').hidden = !(A && A.readSms);
      $('android-widgets').hidden = !(A && A.setWidget);
      arrange();
    },
    pushWidget: pushWidget,
    render: function () {
      renderMoney();
      renderSix();
      renderCats();
      renderProjects();
      if (cat) renderCat(false);
      renderWidgets();
    }
  };
};
