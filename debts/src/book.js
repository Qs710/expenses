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
  var WIDGETS = [['summary', 'المتاح للصرف'], ['bank', 'رسائل البنك'], ['wallet', 'دخل الشهر ومصروفه'], ['due', 'قريباً (المتكررة)'],
    ['recent', 'آخر الحركات'], ['quick', 'أزرار الإضافة السريعة'], ['accounts', 'حسابات الناس'], ['cats', 'أكثر الفئات صرفاً']];
  var DEFAULT_OFF = ['quick', 'accounts', 'cats'];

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
    if (inCat) {
      var sub = m.cat !== inCat && catById(m.cat);
      var extra = m.proj && m.proj === m.cat ? '' : m.proj && m.proj !== inCat && catById(m.proj);
      title = sub ? sub.name : note || L.KINDS[m.kind];
      if (sub && note) meta.append(' · ', note);
      if (extra) meta.append(' · ', extra.name);
    } else {
      if (m.proj && catById(m.proj)) meta.append(' · ', catById(m.proj).name);
      if (note) meta.append(' · ', note);
    }
    info.append(el('bdi', 'name', title), meta);
    var sum = amount(el('span', 'amt ' + (m.kind === 'expense' ? 'owe-t' : 'owed-t')), m.amount, m.cur);
    sum.prepend(m.kind === 'expense' ? '▼ ' : '▲ ');
    if (!inCat) {
      var mark = el('span', 'ic');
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

  /* ---------- شاشة الإضافة ---------- */
  var type = '';     // نوع الفئة الجديدة المختار
  var proj = '';     // المشروع المختار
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
        .sort(function (a, b) { return (used[b.id] || 0) - (used[a.id] || 0); })
        .slice(0, key ? 3 : 8).forEach(function (x) {
          var b = button('', '', '', function () { picked = x.id; $('mv-cat').value = x.name; settle(); });
          b.append(el('bdi', '', x.name));
          if (key) b.append(el('small', '', typeName(x.group)));
          into.append(b);
        });
      if (key) box.append(button('new', 'إنشاء «' + text + '»', '', function () { $('mv-cat').value = text; renderTypes(); settle(); $('mv-sugg').replaceChildren(); }));
    } else box.append(el('p', 'preview', 'النوع: ' + typeName(hit.group)));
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
    function pick(id) { proj = id; closeNew(); renderProjs(); }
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
  function preview() {
    var f = L.parseAmount(amountValue());
    $('q-preview').textContent = f ? '= ' + L.formatAmount(f) + ' ' + L.CURRENCIES[$('mv-cur').value] : '';
    $('mv-unit').textContent = { JOD: 'د.أ', USD: '$', SAR: 'ر.س' }[$('mv-cur').value];
  }

  function setKind(k) {
    kind = k;
    var debt = k === 'debt';
    // الإضافة الجديدة بتاريخ اليوم ولو كان المعروض شهراً آخر
    if (!dated) $('mv-date').value = c.today();
    Array.prototype.forEach.call(document.querySelectorAll('#add-kind [data-kind]'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.kind === k));
      b.disabled = !!editing && b.dataset.kind === 'debt';
    });
    $('add-move').hidden = debt;
    $('add-debt').hidden = !debt;
    $('mv-save').hidden = debt;
    $('q-out').hidden = $('q-in').hidden = !debt;
    $('q-out').className = 'btn wide' + (side === 'out' ? ' suggested' : side === 'in' ? ' other' : '');
    $('q-in').className = 'btn wide' + (side === 'in' ? ' suggested' : side === 'out' ? ' other' : '');
    $('move-title').textContent = debt ? 'إضافة دين' : (editing ? 'تعديل ' : 'إضافة ') + L.KINDS[k];
    $('mv-save').textContent = debt ? '' : editing ? 'حفظ التعديل' : 'حفظ ' + (k === 'expense' ? 'المصروف' : 'الدخل');
    $('mv-error').textContent = '';
    debtBalance();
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
    $('q-calc').hidden = true;
    $('q-calc-toggle').setAttribute('aria-expanded', 'false');
    typing(false);
    setKind(k);
    renderSugg();
    renderProjs();
    preview();
    if (!$('move-dialog').open) $('move-dialog').showModal();
    $('move-dialog').querySelector('.add-body').scrollTop = 0;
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
    // اسم مشروع جديد كُتب ولم يُضغط «إضافة»: يُنشأ أو يُختار مع الحفظ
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
      var made = L.saveCat(state, { name: name, group: type === '__new' ? $('mv-type').value : type });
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
      note: $('mv-note').value, date: $('mv-date').value, cur: $('mv-cur').value };
    var res = L.saveMove(state, input);
    if (res.ok && !c.confirmThousands(input.amount, input.cur)) return;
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
  $('q-person').addEventListener('input', debtBalance);
  ['mv-cat', 'mv-type', 'mv-new', 'mv-note', 'q-person'].forEach(function (id) {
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
  function renderCats() {
    var box = $('cat-list');
    box.replaceChildren();
    if (!cats().length) empty(box, 'لا توجد فئات بعد. اكتب فئتك الأولى.');
    groups().forEach(function (g) {
      var list = cats().filter(function (x) { return x.group === g; });
      if (!list.length) return;
      box.append(el('h3', '', L.groupLabel(g)));
      list.forEach(function (x) {
        var t = L.moveTotals(g === 'project' ? L.projectMoves(c.state(), x.id) : L.movesList(c.state(), null, x.id));
        var row = button('catrow', '', '', function () { openCat(x.id); });
        var top = el('b'), info = el('small');
        top.append(el('bdi', 'name', x.name), amount(el('span', 'owe-t'), t.expense));
        if (t.income) info.append('دخل ', num(t.income), ' ');
        if (x.budget) info.append('الميزانية ', num(x.budget), ' ');
        var person = personFor(x.name);
        if (person) info.append('· الدين: ' + c.masked(c.balanceText(person)));
        row.append(top, info);
        box.append(row);
      });
    });
    $('type-list').replaceChildren.apply($('type-list'), groups().map(function (g) { return new Option(typeName(g)); }));
  }
  function personFor(name) {
    var key = L.nameKey(name);
    return L.personBalances(c.state()).filter(function (p) { return p.key === key; })[0];
  }
  function renderProjects() {
    var box = $('proj-list');
    box.replaceChildren();
    var list = projects();
    if (!list.length) empty(box, 'لا مشاريع بعد. أضف أول مشروع لتعرف مقبوضه ومصروفه وربحه.');
    list.forEach(function (x) {
      var p = L.projectStats(c.state(), x.id);
      var row = button('proj', '', '', function () { openCat(x.id); });
      var top = el('b'), info = el('small'), cash = el('span'), spent = el('span');
      var profit = amount(el('span', p.cash < 0 ? 'owe-t' : 'owed-t'), p.cash);
      top.append(el('bdi', 'name', x.name), profit);
      spent.append('صرفت ', num(p.spent));
      if (p.budget) spent.append(' من ', num(p.budget));
      cash.textContent = p.cash < 0 ? 'عجز نقدي' : 'ربح نقدي';
      info.append(spent, cash);
      row.append(top);
      if (p.budget) row.append(meter(p.spent, p.budget));
      row.append(info);
      box.append(row);
    });
    // أول مرة: النموذج مفتوح
    if (!list.length) $('proj-new').open = true;
  }
  function meter(value, max, label) {
    var bar = el('progress', value > max ? 'over' : '');
    bar.max = max;
    bar.value = Math.min(value, max);
    if (label) bar.setAttribute('aria-label', label);
    return bar;
  }
  function openCat(id) {
    cat = id;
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
    $('cat-title').textContent = x.name;
    $('cat-type').textContent = project ? '' : 'النوع: ' + typeName(x.group);
    $('cat-back-text').textContent = project ? 'كل المشاريع' : 'كل الفئات';
    $('cat-income-label').textContent = project ? 'المقبوض' : 'دخل';
    $('cat-expense-label').textContent = project ? 'المصروف' : 'صرفت';
    $('cat-net-label').textContent = project ? 'الربح النقدي' : 'الصافي';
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

    var box = $('cat-budget-box'), bar = $('cat-budget'), text = $('cat-budget-text');
    box.hidden = bar.hidden = text.hidden = !x.budget;
    if (x.budget) {
      var share = Math.round(t.expense * 100 / x.budget);
      bar.value = Math.min(100, share);
      bar.classList.toggle('over', t.expense > x.budget);
      box.classList.toggle('alarm', t.expense > x.budget);
      text.replaceChildren(t.expense > x.budget ? '⚠ تجاوزت الميزانية بـ ' : share >= 80 ? '⚠ قاربت الميزانية (' + share + '%). المتبقي ' : 'المتبقي من الميزانية ',
        num(Math.abs(x.budget - t.expense)), ' من ', num(x.budget));
    }

    $('proj-types-box').hidden = !(project && p.types.length);
    var types = $('proj-types');
    types.replaceChildren();
    if (project) p.types.forEach(function (pair) {
      var row = el('div', 'type-row'), top = el('b'), label = pair[0] ? typeName(pair[0]) : 'بدون نوع';
      top.append(el('span', '', label), num(pair[1]));
      row.append(top, meter(pair[1], p.types[0][1], label));
      types.append(row);
    });

    $('cat-add-expense').textContent = project ? 'صرف على المشروع' : 'مصروف';
    $('cat-add-income').textContent = project ? 'قبض دفعة' : 'دخل';

    var person = personFor(x.name);
    $('cat-person').hidden = !person;
    if (person) $('cat-person').textContent = '⇄ حوالاته ورصيده (' + person.count + ')';
    $('cat-person').onclick = function () { c.openAccount(person.key); };
    var moves = $('cat-moves');
    moves.replaceChildren();
    moves.classList.toggle('timeline', project);
    list.slice(0, 300).forEach(function (m) { moves.append(moveRow(m, true, x.id)); });
    if (!list.length) empty(moves, project ? 'لا دفعات على هذا المشروع بعد.' : 'لا حركات على هذه الفئة بعد.');
    $('cat-edit-title').textContent = project ? 'تعديل المشروع' : 'تعديل الفئة';
    $('e-contract-row').hidden = !project && !x.contract;
    if (fill) {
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
      budget: sent('e-budget'), contract: sent('e-contract') }));
    if (!err) renderCat(true);
    $('e-msg').textContent = err || 'تم الحفظ.';
    $('e-msg').classList.toggle('error', !!err);
  });
  $('e-delete').addEventListener('click', function () {
    var project = isProject(cat), back = parent();
    if (!confirm(project ? 'حذف المشروع «' + catName(cat) + '»؟ حركاته تبقى ويُفك ربطها به.'
      : 'حذف الفئة «' + catName(cat) + '»؟ حركاتها تبقى بدون فئة.')) return;
    c.sync();
    var gone = cat;
    cat = null;
    if (apply({ ok: true, state: L.removeCat(c.state(), gone) })) cat = gone;
    else c.go(back);
  });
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
      smsSay('لم يُمنح إذن الرسائل. من إعدادات الهاتف: التطبيقات ← صافي ← الأذونات ← الرسائل. إذا كان مقفلاً اضغط ⋮ ثم «السماح بالإعدادات المحظورة». أو الصق الرسالة هنا.', true);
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
    var row = el('div', 'move'), info = el('div', 'info'), mark = el('span', 'ic');
    mark.append(c.icon('users'));
    var date = el('bdi', '', e.date);
    date.dir = 'ltr';
    var meta = el('small');
    meta.append(date, ' · ', e.type === 'in' ? 'استلمت منه' : 'حوّلت له');
    if (e.note) meta.append(' · ', c.masked(L.cut(e.note, 80)));
    info.append(el('bdi', 'name', e.person), meta);
    var sum = amount(el('span', 'amt ' + (e.type === 'in' ? 'owe-t' : 'owed-t')), e.amount, e.cur);
    sum.prepend(e.type === 'in' ? '▲ له ' : '▼ عليه ');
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
      var top = el('b'), bar = el('progress');
      top.append(el('bdi', 'name', catName(pair[0])), amount(el('span'), pair[1]));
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
