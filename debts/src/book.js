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
  var WIDGETS = [['summary', 'ملخص الشهر'], ['quick', 'أزرار الإضافة السريعة'], ['wallet', 'مصاريف الشهر ودخله'],
    ['due', 'المستحقات المتكررة'], ['accounts', 'حسابات الناس'], ['cats', 'أكثر الفئات صرفاً'], ['recent', 'آخر المصاريف والدخل']];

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
  function moveRow(m, actions, inCat) {
    var row = el('div', 'move'), info = el('div');
    var date = el('bdi', '', m.date);
    date.dir = 'ltr';
    var meta = el('small');
    meta.append(date, m.note && !inCat ? ' · ' + c.masked(L.cut(m.note, 80)) : '');
    info.append(el('bdi', 'name', inCat ? (m.note ? c.masked(L.cut(m.note, 60)) : L.KINDS[m.kind]) : catName(m.cat)), meta);
    var sum = amount(el('span', 'amt ' + (m.kind === 'expense' ? 'owe-t' : 'owed-t')), m.amount, m.cur);
    sum.prepend(m.kind === 'expense' ? '▼ ' : '▲ ');
    row.append(info, sum);
    if (actions) {
      var acts = el('span', 'acts'), what = L.KINDS[m.kind] + ' ' + catName(m.cat) + ' ' + m.date;
      acts.append(button('edit', '✎', 'تعديل ' + what, function () { open(m.kind, m.cat, m); }),
        button('del owe-t', '✕', 'حذف ' + what, function () {
          if (!confirm('حذف ' + what + '؟')) return;
          c.sync();
          apply({ ok: true, state: L.removeMove(c.state(), m.id) });
        }));
      row.append(acts);
    }
    return row;
  }

  function fillCats(select, chosen) {
    var options = [new Option('بدون فئة', '')];
    Object.keys(L.GROUPS).forEach(function (g) {
      var list = cats().filter(function (x) { return x.group === g; });
      if (!list.length) return;
      var group = document.createElement('optgroup');
      group.label = L.GROUPS[g];
      list.forEach(function (x) { group.append(new Option(x.name, x.id)); });
      options.push(group);
    });
    select.replaceChildren.apply(select, options);
    select.value = chosen || '';
    if (select.selectedIndex === -1) select.value = '';
  }

  function open(k, catId, move, sms) {
    c.sync();
    preset = sms ? sms.id : null;
    kind = k;
    editing = move || null;
    snapshot = move ? JSON.stringify(move) : '';
    $('move-title').textContent = (move ? 'تعديل ' : 'إضافة ') + L.KINDS[k];
    fillCats($('mv-cat'), move ? move.cat : catId);
    $('mv-cat').append(new Option('➕ مشروع أو فئة جديدة…', '__new'));
    $('mv-new-box').hidden = true;
    $('mv-new').value = '';
    $('mv-amount').value = move ? L.formatAmount(move.amount).replace(/,/g, '') : '';
    $('mv-note').value = move ? move.note : sms ? L.cut(sms.body.replace(/\s+/g, ' '), 200) : '';
    $('mv-date').value = move ? move.date : sms ? sms.date : c.today().slice(0, 7) === c.month() ? c.today() : c.month() + '-01';
    $('mv-cur').value = (move && move.cur) || 'JOD';
    $('mv-error').textContent = '';
    $('move-dialog').showModal();
  }
  $('mv-save').addEventListener('click', function () {
    c.sync();
    if (editing) {
      var now = (c.state().moves || []).filter(function (m) { return m.id === editing.id; })[0];
      if (!now || JSON.stringify(now) !== snapshot) {
        $('mv-error').textContent = now ? 'تغيّرت الحركة من جهاز أو نافذة ثانية. أغلق وافتحها من جديد.' : 'الحركة حُذفت من جهاز أو نافذة ثانية.';
        return;
      }
    }
    if ($('mv-cat').value === '__new') { $('mv-error').textContent = 'أضف اسم الفئة أولاً أو اختر غيرها.'; return; }
    var input = { id: editing ? editing.id : preset || undefined, kind: kind, amount: $('mv-amount').value, cat: $('mv-cat').value,
      note: $('mv-note').value, date: $('mv-date').value, cur: $('mv-cur').value };
    var res = L.saveMove(c.state(), input);
    if (res.ok && !c.confirmThousands(input.amount, input.cur)) return;
    // ننتقل لشهر الحركة حتى يراها المستخدم
    var before = c.month();
    if (res.ok) c.showMonth(input.date.slice(0, 7));
    var err = apply(res);
    if (err) { c.showMonth(before); $('mv-error').textContent = err; }
    else {
      $('move-dialog').close();
      if (preset) showMessages();
    }
  });
  $('mv-cat').addEventListener('change', function () {
    var fresh = $('mv-cat').value === '__new';
    $('mv-new-box').hidden = !fresh;
    if (fresh) $('mv-new').focus();
  });
  $('mv-new-add').addEventListener('click', function () {
    c.sync();
    var res = L.saveCat(c.state(), { name: $('mv-new').value, group: 'project' });
    var err = apply(res);
    if (err) { $('mv-error').textContent = err; return; }
    fillCats($('mv-cat'), res.id);
    $('mv-cat').append(new Option('➕ مشروع أو فئة جديدة…', '__new'));
    $('mv-new-box').hidden = true;
    $('mv-error').textContent = '';
  });
  $('mv-close').addEventListener('click', function () { $('move-dialog').close(); });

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
      return [m.date, L.KINDS[m.kind], catName(m.cat), m.amount, L.CURRENCIES[m.cur || 'JOD'], m.note];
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

  /* ---------- الفئات ---------- */
  function renderCats() {
    var box = $('cat-list');
    box.replaceChildren();
    if (!cats().length) empty(box, 'لا توجد فئات بعد. أضف أول مشروع أو تاجر.');
    Object.keys(L.GROUPS).forEach(function (g) {
      var list = cats().filter(function (x) { return x.group === g; });
      if (!list.length) return;
      box.append(el('h3', '', L.GROUPS[g]));
      list.forEach(function (x) {
        var t = L.moveTotals(L.movesList(c.state(), null, x.id));
        var row = button('catrow', '', '', function () { openCat(x.id); });
        var top = el('b'), info = el('small');
        top.append(el('bdi', 'name', x.name), amount(el('span', 'owe-t'), t.expense));
        if (t.income) info.append('دخل ', num(t.income), ' ');
        if (x.budget) info.append('الميزانية ', num(x.budget), ' ');
        var key = L.nameKey(x.name);
        var person = L.personBalances(c.state()).filter(function (p) { return p.key === key; })[0];
        if (person) info.append('· الدين: ' + c.masked(c.balanceText(person)));
        row.append(top, info);
        box.append(row);
      });
    });
  }
  function openCat(id) {
    cat = id;
    $('e-msg').textContent = '';
    renderCat(true);
    c.go('cat');
  }
  function renderCat(fill) {
    var x = cats().filter(function (y) { return y.id === cat; })[0];
    if (!x) {
      cat = null;
      if (c.view() === 'cat') c.go('cats');
      return;
    }
    var list = L.movesList(c.state(), null, x.id), t = L.moveTotals(list);
    $('cat-title').textContent = x.name;
    amount($('cat-expense'), t.expense);
    amount($('cat-income'), t.income);
    amount($('cat-net'), t.income - t.expense);
    var other = foreign(list);
    $('cat-foreign').textContent = other ? 'بعملات أخرى (لا تدخل في المجاميع): ' + other : '';
    var bar = $('cat-budget'), text = $('cat-budget-text');
    bar.hidden = text.hidden = !x.budget;
    if (x.budget) {
      bar.value = Math.min(100, Math.round(t.expense * 100 / x.budget));
      bar.classList.toggle('over', t.expense > x.budget);
      text.replaceChildren(t.expense > x.budget ? '⚠ تجاوزت الميزانية بـ ' : 'المتبقي من الميزانية ', num(Math.abs(x.budget - t.expense)), ' من ', num(x.budget));
    }
    var key = L.nameKey(x.name);
    var person = L.personBalances(c.state()).filter(function (p) { return p.key === key; })[0];
    $('cat-person').hidden = !person;
    if (person) $('cat-person').textContent = '⇄ حوالاته ورصيده (' + person.count + ')';
    $('cat-person').onclick = function () { c.openAccount(key); };
    var box = $('cat-moves');
    box.replaceChildren();
    list.slice(0, 300).forEach(function (m) { box.append(moveRow(m, true, true)); });
    if (!list.length) empty(box, 'لا حركات على هذه الفئة بعد.');
    if (fill) {
      $('e-name').value = x.name;
      $('e-group').value = x.group;
      $('e-budget').value = x.budget ? L.formatAmount(x.budget).replace(/,/g, '') : '';
    }
  }
  $('cat-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    c.sync();
    var err = apply(L.saveCat(c.state(), { name: $('c-name').value, group: $('c-group').value, budget: $('c-budget').value }));
    $('c-msg').textContent = err || 'تمت الإضافة.';
    $('c-msg').classList.toggle('error', !!err);
    if (!err) $('c-name').value = $('c-budget').value = '';
  });
  $('cat-back').addEventListener('click', function () { c.go('cats'); });
  $('e-save').addEventListener('click', function () {
    c.sync();
    if (!cats().some(function (x) { return x.id === cat; })) return;
    var err = apply(L.saveCat(c.state(), { id: cat, name: $('e-name').value, group: $('e-group').value, budget: $('e-budget').value }));
    $('e-msg').textContent = err || 'تم الحفظ.';
    $('e-msg').classList.toggle('error', !!err);
  });
  $('e-delete').addEventListener('click', function () {
    if (!confirm('حذف الفئة «' + catName(cat) + '»؟ حركاتها تبقى بدون فئة.')) return;
    c.sync();
    if (!apply({ ok: true, state: L.removeCat(c.state(), cat) })) c.go('cats');
  });
  $('cat-add-expense').addEventListener('click', function () { open('expense', cat); });
  $('cat-add-income').addEventListener('click', function () { open('income', cat); });
  $('m-expense').addEventListener('click', function () { open('expense'); });
  $('m-income').addEventListener('click', function () { open('income'); });
  $('h-expense').addEventListener('click', function () { open('expense'); });
  $('h-income').addEventListener('click', function () { open('income'); });
  $('h-transfer').addEventListener('click', c.openQuick);
  $('h-bank').addEventListener('click', function () { c.go('bank'); });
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
        open('expense', '', null, m);
      }));
      box.append(row);
    });
  }
  function renderSms() {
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
      smsSay('لم يُمنح إذن الرسائل. من إعدادات الهاتف: التطبيقات ← سجل الديون ← الأذونات ← الرسائل. إذا كان مقفلاً اضغط ⋮ ثم «السماح بالإعدادات المحظورة». أو الصق الرسالة هنا.', true);
      return;
    }
    review(messages);
  };

  /* ---------- ودجتس الرئيسية ---------- */
  function order() {
    var saved = c.prefs().order, ids = WIDGETS.map(function (w) { return w[0]; });
    var list = saved.filter(function (id, i) { return ids.indexOf(id) !== -1 && saved.indexOf(id) === i; });
    return list.concat(ids.filter(function (id) { return list.indexOf(id) === -1; }));
  }
  function arrange() {
    var main = document.querySelector('main'), off = c.prefs().off;
    var first = main.querySelector('[data-widget]'), marker = document.createComment('');
    main.insertBefore(marker, first);
    order().forEach(function (id) {
      var node = main.querySelector('[data-widget="' + id + '"]');
      node.classList.toggle('w-off', off.indexOf(id) !== -1);
      main.insertBefore(node, marker);
    });
    marker.remove();
    var box = $('widgets'), list = order();
    box.replaceChildren();
    list.forEach(function (id, i) {
      var name = WIDGETS.filter(function (w) { return w[0] === id; })[0][1];
      var row = el('div', 'widget-row'), label = el('label', 'check'), check = el('input');
      check.type = 'checkbox';
      check.checked = off.indexOf(id) === -1;
      check.addEventListener('change', function () {
        var now = c.prefs().off.filter(function (x) { return x !== id; });
        c.setPref('off', check.checked ? now : now.concat([id]));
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
  function renderWidgets() {
    var m = L.monthSummary(c.state(), c.month());
    var income = m.salary + m.income;
    amount($('w-income'), income);
    amount($('w-expense'), m.expense);
    amount($('w-net'), income - m.expense);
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
    var recent = L.movesList(c.state()).slice(0, 5);
    recent.forEach(function (x) {
      var row = moveRow(x, false);
      row.classList.add('tap');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      tappable(row, function () { open(x.kind, x.cat, x); });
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
    var now = L.monthSummary(c.state(), c.today().slice(0, 7));
    A.setWidget(hidden ? '••••' : L.formatAmount(now.remaining) + ' دينار', hidden ? '' : 'مصاريف ' + L.formatAmount(now.expense));
  }

  // أزرار ودجت الهاتف. مع القفل ننتظر فتحه
  window.onShortcut = function (name) {
    if (window.Lock && window.Lock.locked()) { setTimeout(function () { window.onShortcut(name); }, 500); return; }
    if (name === 'expense' || name === 'income') {
      if (!document.querySelector('dialog[open]')) open(name);
    }
  };

  return {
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
      if (cat) renderCat(false);
      renderWidgets();
    }
  };
};
