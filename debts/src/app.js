(function () {
  'use strict';
  var L = window.Ledger;
  var S = window.Sync;
  var X = window.Export;
  var KEY = 'debts-ledger-v1';
  var BAD_PREFIX = KEY + '-corrupt-';
  var MAX_IMPORT = 10 * 1024 * 1024;

  var state = L.emptyState();
  var lastRaw = null;      // آخر نص قرأناه أو كتبناه في التخزين
  var blocked = false;     // true: لا نكتب فوق بيانات لم نستطع نسخها
  var badRaw = null;
  var editingId = null;
  var editingSnapshot = '';
  var selected = null;     // مفتاح الشخص المعروضة حركاته
  var corrupt = false;
  var lastAdd = 0;
  var SYNC_CFG = KEY + '-sync';
  var SYNC_BASE = KEY + '-sync-base';
  var syncBusy = false;
  var syncAgain = false;
  var syncTimer = null;
  var BEFORE_IMPORT = KEY + '-before-import';
  var LAST_BACKUP = KEY + '-last-backup';

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  // الأرقام دائماً من اليسار لليمين حتى تبقى إشارة السالب في مكانها
  function num(fils, cls) {
    var b = el('bdi', cls, L.formatAmount(fils));
    b.dir = 'ltr';
    return b;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  var month = today().slice(0, 7);

  function showAlert(text, withDownload, withFresh) {
    $('alert-text').textContent = text;
    $('alert-download').hidden = !withDownload;
    $('alert-fresh').hidden = !withFresh;
    $('alert').hidden = false;
  }

  /* ---------- التخزين ---------- */
  function damagedCopies() {
    var keys = [], i, k;
    for (i = 0; i < localStorage.length; i++) {
      k = localStorage.key(i);
      if (k.indexOf(BAD_PREFIX) === 0) keys.push(k);
    }
    return keys.sort();
  }

  function keepCopy(raw) {
    if (damagedCopies().some(function (k) { return localStorage.getItem(k) === raw; })) return;
    localStorage.setItem(BAD_PREFIX + Date.now(), raw);
  }

  function load() {
    var raw;
    try {
      raw = localStorage.getItem(KEY);
    } catch (e) {
      blocked = true;
      showAlert('المتصفح يمنع الحفظ على هذا الجهاز، لذلك لن تُحفظ أي بيانات. جرّب متصفحاً آخر أو أغلق وضع التصفح الخاص.');
      return;
    }
    lastRaw = raw;
    blocked = false;
    corrupt = false;
    $('alert').hidden = true;
    if (raw === null) { state = L.emptyState(); return; }
    var res = L.deserialize(raw);
    if (res.ok) { state = res.state; return; }
    state = L.emptyState();
    badRaw = raw;
    blocked = true;
    corrupt = true;
    if (res.newer) { showAlert(res.error, true); return; }
    try {
      keepCopy(raw);
      showAlert('تعذّرت قراءة البيانات المحفوظة. لم تُمسح، واحتفظنا بنسخة منها. الحفظ متوقف: استرجع نسخة احتياطية أو ابدأ من جديد.', true, true);
    } catch (e) {
      showAlert('تعذّرت قراءة البيانات المحفوظة ولا توجد مساحة لنسخها، لذلك أوقفنا الحفظ حتى لا تضيع. نزّل النسخة التالفة.', true);
    }
  }

  // إذا تغيرت البيانات من نافذة ثانية نقرأها قبل أي تعديل
  function sync() {
    try {
      if (localStorage.getItem(KEY) !== lastRaw) load();
    } catch (e) { /* load يعرض التنبيه */ }
  }

  function save(next) {
    if (blocked) return 'الحفظ متوقف على هذا الجهاز (انظر التنبيه في الأعلى).';
    var raw = L.serialize(next);
    try {
      localStorage.setItem(KEY, raw);
    } catch (e) {
      return 'تعذّر الحفظ: مساحة التخزين ممتلئة أو ممنوعة.';
    }
    lastRaw = raw;
    state = next;
    // التراجع عن الاسترجاع يمسح ما أُدخل بعده، فنخفيه عند أول تعديل لاحق
    $('undo-import').hidden = true;
    scheduleSync();
    return '';
  }

  /* ---------- العرض ---------- */
  function balanceNode(balance) {
    var cls = balance > 0 ? 'owe-t' : balance < 0 ? 'owed-t' : 'zero-t';
    var span = el('span', 'bal ' + cls);
    if (balance === 0) {
      span.textContent = 'مسدد';
    } else {
      span.append(balance > 0 ? 'عليّ له ' : 'إلي عنده ', num(Math.abs(balance)));
    }
    return span;
  }

  function renderSummary() {
    var m = L.monthSummary(state, month);
    var t = L.totals(state);
    var values = {
      'sum-salary': m.salary, 'sum-in': m.in, 'sum-out': m.out,
      'sum-remaining': m.remaining, 'sum-iowe': t.iOwe, 'sum-owed': t.owedToMe
    };
    Object.keys(values).forEach(function (id) {
      $(id).replaceChildren(num(values[id]));
    });
    $('sum-remaining').classList.toggle('neg', m.remaining < 0);
  }

  function renderPeople() {
    var list = L.personBalances(state);
    var box = $('people');
    var options = $('people-list');
    box.replaceChildren();
    options.replaceChildren();
    if (!list.length) box.append(el('p', 'empty', 'لا يوجد أشخاص بعد.'));
    list.forEach(function (p) {
      var row = el('button', 'person');
      row.type = 'button';
      row.dataset.person = p.person;
      row.append(el('bdi', 'name', p.person), balanceNode(p.balance));
      row.addEventListener('click', function () {
        selected = p.key;
        $('filter').value = '';
        renderEntries();
        $('entries-title').scrollIntoView({ block: 'start' });
      });
      box.append(row);
      var opt = el('option');
      opt.value = p.person;
      options.append(opt);
    });
  }

  function renderPersonView() {
    var p = selected && L.personBalances(state).filter(function (x) { return x.key === selected; })[0];
    if (!p) selected = null;
    $('person-view').hidden = !p;
    if (!p) return null;
    $('person-summary').replaceChildren(el('bdi', 'name', p.person), ' — استلمت ', num(p.in), ' · حوّلت ', num(p.out), ' · ', balanceNode(p.balance));
    return p;
  }

  function renderEntries() {
    var q = L.nameKey($('filter').value);
    var p = renderPersonView();
    var box = $('entries');
    var rows = state.entries.filter(function (e) {
      if (p) return L.nameKey(e.person) === p.key;
      if (!q) return e.date.slice(0, 7) === month;
      return L.nameKey(e.person + ' ' + (e.note || '')).indexOf(q) !== -1;
    });
    // الأحدث تاريخاً أولاً، وعند التساوي آخر ما أُضيف
    rows.reverse().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    $('entries-title').textContent = p ? 'كل حركات الشخص' : q ? 'نتائج البحث (كل الأشهر)' : 'حركات الشهر';
    box.replaceChildren();
    if (!rows.length) {
      box.append(el('p', 'empty', q ? 'لا توجد نتائج.' : 'لا توجد حركات في هذا الشهر.'));
    }
    rows.forEach(function (e) {
      var row = el('div', 'entry' + (e.id === editingId ? ' editing' : ''));
      row.dataset.id = e.id;
      var top = el('div', 'top');
      top.append(el('bdi', 'name', e.person), num(e.amount, 'amt ' + (e.type === 'in' ? 'owe-t' : 'owed-t')));
      var meta = el('div', 'meta');
      var date = el('bdi', '', e.date);
      date.dir = 'ltr';
      meta.append(e.type === 'in' ? 'استلمت منه · ' : 'حوّلت له · ', date);
      row.append(top, meta);
      if (e.note) {
        var note = el('div', 'note', e.note);
        note.dir = 'auto';
        row.append(note);
      }
      var acts = el('div', 'acts');
      var edit = el('button', 'edit', 'تعديل');
      var del = el('button', 'del', 'حذف');
      edit.type = del.type = 'button';
      edit.addEventListener('click', function () { startEdit(e.id); });
      del.addEventListener('click', function () { remove(e.id); });
      var label = ' ' + e.person + ' ' + L.formatAmount(e.amount) + ' ' + e.date;
      edit.setAttribute('aria-label', 'تعديل' + label);
      del.setAttribute('aria-label', 'حذف' + label);
      acts.append(edit, del);
      row.append(acts);
      box.append(row);
    });
  }

  function render() {
    renderSummary();
    renderPeople();
    renderEntries();
    renderHints();
    var last = '', copies = 0;
    try { last = localStorage.getItem(LAST_BACKUP); copies = damagedCopies().length; } catch (e) { /* لا تخزين */ }
    $('last-backup').textContent = last ? 'آخر نسخة احتياطية: ' + last : 'لم تحفظ نسخة احتياطية بعد.';
    $('damaged-download').hidden = !copies;
  }

  function preview(inputId, outId) {
    var raw = $(inputId).value;
    var f = L.parseAmount(raw);
    $(outId).textContent = f ? '= ' + L.formatAmount(f) + ' دينار' : '';
  }

  function renderHints() {
    preview('f-amount', 'f-preview');
    preview('salary-input', 'salary-preview');
    var key = L.nameKey($('f-person').value);
    var p = key && L.personBalances(state).filter(function (x) { return x.key === key; })[0];
    $('f-balance').replaceChildren();
    if (p) $('f-balance').append('رصيده الحالي (', el('bdi', '', p.person), '): ', balanceNode(p.balance));
  }

  // يُستدعى عند تغيير الشهر أو البيانات كلها، حتى لا نمسح ما يكتبه المستخدم
  function resetSalaryForm() {
    var own = Object.prototype.hasOwnProperty.call(state.salaries, month);
    var salary = L.salaryFor(state, month);
    $('salary-default').checked = !own;
    $('salary-input').value = salary ? L.formatAmount(salary).replace(/,/g, '') : '';
    $('salary-msg').textContent = '';
    $('salary-msg').classList.remove('error');
  }

  /* ---------- الحركات ---------- */
  // التاريخ الافتراضي داخل الشهر المعروض، لإدخال حركات قديمة بدون أخطاء
  function defaultDate() {
    return today().slice(0, 7) === month ? today() : month + '-01';
  }

  function resetForm() {
    editingId = null;
    $('entry-form').reset();
    $('f-date').value = defaultDate();
    $('edit-note').hidden = true;
    $('form-card').classList.remove('editing');
    $('form-title').textContent = 'إضافة حوالة';
    $('f-submit').textContent = 'إضافة';
    $('f-cancel').hidden = true;
    $('form-error').textContent = '';
  }

  function find(id) {
    return state.entries.find(function (e) { return e.id === id; });
  }

  function startEdit(id) {
    sync();
    var e = find(id);
    if (!e) { render(); return; }
    editingId = id;
    editingSnapshot = JSON.stringify(e);
    $('edit-note').textContent = 'أنت تعدّل حوالة ' + e.person + ' بقيمة ' + L.formatAmount(e.amount) + '. للإضافة اضغط إلغاء أولاً.';
    $('edit-note').hidden = false;
    $('form-card').classList.add('editing');
    $('form-ok').textContent = '';
    $('f-type').value = e.type;
    $('f-person').value = e.person;
    $('f-amount').value = L.formatAmount(e.amount).replace(/,/g, '');
    $('f-date').value = e.date;
    $('f-note').value = e.note || '';
    $('form-title').textContent = 'تعديل الحوالة';
    $('f-submit').textContent = 'حفظ التعديل';
    $('f-cancel').hidden = false;
    $('form-error').textContent = '';
    renderEntries();
    renderHints();
    $('form-title').scrollIntoView({ block: 'start' });
  }

  function remove(id) {
    sync();
    var e = find(id);
    if (!e) { render(); return; }
    if (!confirm('حذف حوالة (' + (e.type === 'in' ? 'استلمت من ' : 'حوّلت إلى ') + e.person + ') بقيمة ' + L.formatAmount(e.amount) + ' بتاريخ ' + e.date + '؟')) return;
    sync();
    var err = save(L.deleteEntry(state, id));
    if (err) { alert(err); return; }
    if (editingId === id) resetForm();
    render();
  }

  // "1,500" تعني ألفاً وخمسمئة؛ نتأكد لأن الدينار بثلاث خانات
  function confirmThousands(raw) {
    var f = L.parseAmount(raw);
    if (!f || !/[,\u066C]/.test(raw) || f < 1000000) return true;
    return confirm('المبلغ ' + L.formatAmount(f) + ' دينار (الفاصلة للآلاف). صحيح؟');
  }

  $('entry-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    // ضغطة مزدوجة بعد إضافة ناجحة
    if (!$('f-person').value && !$('f-amount').value && Date.now() - lastAdd < 1000) return;
    sync();
    $('form-ok').textContent = '';
    var fields = {
      type: $('f-type').value,
      person: $('f-person').value,
      amount: $('f-amount').value,
      date: $('f-date').value,
      note: $('f-note').value
    };
    if (editingId) {
      var current = find(editingId);
      if (!current || JSON.stringify(current) !== editingSnapshot) {
        resetForm();
        render();
        $('form-error').textContent = 'هذه الحوالة تغيّرت من نافذة ثانية. افتح التعديل من جديد.';
        return;
      }
    }
    var wasEdit = !!editingId;
    var res = wasEdit ? L.updateEntry(state, editingId, fields) : L.addEntry(state, fields);
    if (!res.ok) { $('form-error').textContent = res.error; return; }
    var far = new Date(Date.now() + 31 * 86400000).toISOString().slice(0, 10);
    if ((fields.date > far || fields.date < '2000-01-01') &&
        !confirm('التاريخ ' + fields.date + ' غير معتاد. متأكد؟')) return;
    if (!confirmThousands(fields.amount)) return;
    var err = save(res.state);
    if (err) { $('form-error').textContent = err; return; }
    // ننتقل لشهر الحوالة حتى يراها المستخدم
    if (fields.date.slice(0, 7) !== month) {
      month = fields.date.slice(0, 7);
      $('month').value = month;
      resetSalaryForm();
    }
    $('filter').value = '';
    selected = null;
    resetForm();
    lastAdd = Date.now();
    $('form-ok').textContent = (wasEdit ? 'تم حفظ التعديل: ' : 'تمت الإضافة: ') +
      (fields.type === 'in' ? 'استلمت من ' : 'حوّلت إلى ') + L.normalizeName(fields.person) + ' ' +
      L.formatAmount(L.parseAmount(fields.amount)) + ' بتاريخ \u2066' + fields.date.replace(/-/g, '\u2011') + '\u2069';
    render();
  });

  $('f-cancel').addEventListener('click', function () { resetForm(); render(); });
  $('filter').addEventListener('input', function () { selected = null; renderEntries(); });
  $('person-clear').addEventListener('click', function () { selected = null; renderEntries(); });
  ['f-amount', 'f-person', 'salary-input'].forEach(function (id) { $(id).addEventListener('input', renderHints); });

  $('month').addEventListener('change', function () {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test($('month').value)) return;
    month = $('month').value;
    sync();
    selected = null;
    $('filter').value = '';
    $('form-ok').textContent = '';
    resetForm();
    resetSalaryForm();
    render();
  });
  $('month').addEventListener('blur', function () { $('month').value = month; });

  /* ---------- الراتب ---------- */
  function saveSalary() {
    sync();
    var onwards = $('salary-default').checked;
    var raw = $('salary-input').value;
    var res = L.setSalary(state, raw, month, onwards);
    if (res.ok && !confirmThousands(raw)) return;
    var err = res.ok ? save(res.state) : res.error;
    var msg = $('salary-msg');
    if (!err) resetSalaryForm();
    var later = Object.keys(state.salaryFrom).filter(function (m) { return m > month; }).sort()[0];
    msg.textContent = err || (onwards ? 'تم حفظ الراتب من شهر ' + month + (later ? ' حتى قبل ' + later + ' (له راتب مسجل).' : ' وطالع.') : 'تم حفظ راتب شهر ' + month + ' فقط.');
    msg.classList.toggle('error', !!err);
    render();
  }
  $('salary-save').addEventListener('click', saveSalary);
  $('salary-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); saveSalary(); }
  });

  /* ---------- النسخ الاحتياطي ---------- */
  function download(name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var a = el('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  function backupMsg(text, isError) {
    $('backup-msg').textContent = text;
    $('backup-msg').classList.toggle('error', !!isError);
  }

  function exportFile(name, text, type, done) {
    var finish = function () { if (done) done(); };
    var file;
    // على الآيفون (خصوصاً من الشاشة الرئيسية) المشاركة أضمن من التنزيل
    try { file = new File([text], name, { type: type }); } catch (e) { file = null; }
    if (file && navigator.canShare && matchMedia('(pointer:coarse)').matches && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).then(finish, function (e) {
        if (e.name !== 'AbortError') { download(name, text, type); finish(); }
      });
      return;
    }
    download(name, text, type);
    finish();
  }

  $('export-json').addEventListener('click', function () {
    sync();
    if (corrupt) { backupMsg('البيانات الحالية تالفة، نزّل النسخة التالفة من الأعلى.', true); return; }
    exportFile('debts-backup-' + today() + '.json', L.serialize(state), 'application/json', function () {
      try { localStorage.setItem(LAST_BACKUP, today()); } catch (e) { /* غير مهم */ }
      render();
      backupMsg('تم تجهيز النسخة. تأكد أنها انحفظت في ملفاتك.');
    });
  });
  $('alert-download').addEventListener('click', function () {
    exportFile('debts-damaged-' + today() + '.txt', badRaw, 'text/plain');
  });
  $('damaged-download').addEventListener('click', function () {
    var key = damagedCopies().pop();
    if (key) exportFile('debts-damaged-' + today() + '.txt', localStorage.getItem(key), 'text/plain');
  });
  $('alert-fresh').addEventListener('click', function () {
    if (!confirm('البدء بسجل فارغ؟ النسخة التالفة تبقى محفوظة.')) return;
    blocked = false;
    corrupt = false;
    forgetBase();
    var err = save(L.emptyState());
    if (err) { alert(err); return; }
    $('alert').hidden = true;
    resetForm();
    resetSalaryForm();
    render();
  });
  $('undo-import').addEventListener('click', function () {
    var res = L.deserialize(localStorage.getItem(BEFORE_IMPORT));
    if (!res.ok || !confirm('الرجوع للبيانات التي كانت قبل الاسترجاع؟')) return;
    var err = save(res.state);
    if (err) { backupMsg(err, true); return; }
    $('undo-import').hidden = true;
    selected = null;
    resetForm();
    resetSalaryForm();
    render();
    backupMsg('رجعنا للبيانات السابقة.');
  });

  $('import-file').addEventListener('change', function () {
    var input = $('import-file');
    var file = input.files[0];
    if (!file) return;
    input.value = '';
    backupMsg('');
    if (file.size > MAX_IMPORT) { backupMsg('الملف كبير جداً.', true); return; }
    var reader = new FileReader();
    reader.onerror = function () { backupMsg('تعذّرت قراءة الملف.', true); };
    reader.onload = function () {
      var res = L.deserialize(String(reader.result));
      if (!res.ok) { backupMsg(res.error, true); return; }
      sync();
      if (!confirm('سيتم استبدال كل البيانات الحالية (' + state.entries.length +
        ' حركة) ببيانات الملف (' + res.state.entries.length + ' حركة). ' +
        (res.state.entries.length ? '' : 'تنبيه: الملف لا يحتوي أي حركة! ') +
        (syncConfig() ? 'المزامنة مفعّلة، فالاستبدال سينتقل لكل أجهزتك. ' : '') + 'متابعة؟')) return;
      sync();
      // نحتفظ بالحالي قبل الاستبدال، وإذا كان تالفاً فنسخته محفوظة أصلاً
      var err = '';
      var wasCorrupt = corrupt;
      try {
        if (wasCorrupt) keepCopy(badRaw);
        else localStorage.setItem(BEFORE_IMPORT, L.serialize(state));
      } catch (e) { err = 'لا توجد مساحة لحفظ نسخة من البيانات الحالية، فلم نسترجع شيئاً.'; }
      if (!err) {
        if (wasCorrupt) blocked = false;
        err = save(res.state);
        if (err && wasCorrupt) blocked = true;
      }
      if (err) { backupMsg(err, true); return; }
      corrupt = false;
      $('alert').hidden = true;
      $('undo-import').hidden = wasCorrupt;
      $('filter').value = '';
      selected = null;
      resetForm();
      resetSalaryForm();
      render();
      backupMsg('تم استرجاع النسخة.');
    };
    reader.readAsText(file);
  });

  /* ---------- تصدير التقارير ---------- */
  function exportReport(ext, type, build) {
    sync();
    var msg = $('export-msg');
    msg.classList.remove('error');
    var scope = $('export-scope').value === 'month' ? month : null;
    var data = corrupt ? null : build(X.report(state, scope));
    if (!data) {
      msg.textContent = corrupt ? 'البيانات الحالية تالفة، لا يمكن تصديرها.' : 'التقرير أطول من أن يكون صورة. اختر PDF أو شهراً واحداً.';
      msg.classList.add('error');
      return;
    }
    msg.textContent = '';
    exportFile('debts-' + (scope || 'all-' + today()) + '.' + ext, data, type);
  }
  $('export-pdf').addEventListener('click', function () { exportReport('pdf', 'application/pdf', X.reportPdf); });
  $('export-xlsx').addEventListener('click', function () {
    exportReport('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', X.xlsx);
  });
  $('export-png').addEventListener('click', function () { exportReport('png', 'image/png', X.png); });

  /* ---------- المزامنة ---------- */
  function syncConfig() {
    try { return JSON.parse(localStorage.getItem(SYNC_CFG)); } catch (e) { return null; }
  }
  function forgetBase() {
    try { localStorage.removeItem(SYNC_BASE); } catch (e) { /* لا تخزين */ }
  }
  function syncStatus(text, isError) {
    $('sync-status').textContent = text;
    $('sync-status').classList.toggle('error', !!isError);
  }
  function renderSync() {
    var cfg = syncConfig();
    $('sync-on').hidden = !cfg;
    $('sync-off').hidden = !!cfg;
    $('sync-code').value = cfg ? cfg.url + '#' + cfg.secret : '';
  }
  function scheduleSync() {
    if (!syncConfig()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(runSync, 1500);
  }

  function fail(msg) { throw { shown: msg }; }
  function checkReply(r) {
    if (r.error === 'forbidden') fail('الرمز لا يطابق صاحب هذا الرابط. الصق رمز المزامنة من جهازك الأول.');
    if (r.error && r.error !== 'conflict') fail('خطأ من سكربت جوجل.');
    return r;
  }

  // جولة واحدة: اسحب، ادمج، ارفع. تعيد false إذا لزم إعادتها (تغيير من جهاز آخر أو أثناء الانتظار)
  function syncRound(cfg) {
    var rev;
    return S.call(cfg, { action: 'get' }).then(checkReply).then(function (r) {
      rev = r.rev;
      if (!r.data) return null;
      return S.decrypt(cfg.secret, r.data).then(function (text) {
        var res = L.deserialize(text);
        if (!res.ok) fail(res.error);
        return res.state;
      }, function () { fail('تعذّر فك التشفير: رمز المزامنة غير صحيح.'); });
    }).then(function (remote) {
      if ((syncConfig() || {}).secret !== cfg.secret) return true;
      sync();
      if (blocked) return true;
      var localRaw = lastRaw;
      var base = null;
      // بدون نسخة محلية أو سحابية لا نعتبر أي شيء محذوفاً
      if (remote && localRaw !== null) {
        var saved = L.deserialize(localStorage.getItem(SYNC_BASE));
        if (saved.ok) base = saved.state;
      }
      var merged = remote ? L.mergeStates(base, state, remote) : state;
      var push = !remote || !L.sameData(merged, remote)
        ? S.encrypt(cfg.secret, L.serialize(merged)).then(function (data) {
          return S.call(cfg, { action: 'put', rev: rev, data: data });
        }).then(checkReply)
        : Promise.resolve({});
      return push.then(function (r) {
        if (r.error === 'conflict') return false;
        if ((syncConfig() || {}).secret !== cfg.secret) return true;
        sync();
        if (lastRaw !== localRaw) return false;
        if (!L.sameData(merged, state)) {
          var err = save(merged);
          if (err) fail(err);
          clearTimeout(syncTimer);
          if (editingId && !find(editingId)) resetForm();
          if (document.activeElement !== $('salary-input')) resetSalaryForm();
          render();
        }
        localStorage.setItem(SYNC_BASE, L.serialize(merged));
        return true;
      });
    });
  }

  function runSync() {
    var cfg = syncConfig();
    if (!cfg) return;
    if (syncBusy) { syncAgain = true; return; }
    if (blocked) { syncStatus('المزامنة متوقفة حتى تُحل مشكلة البيانات في الأعلى.', true); return; }
    if (!navigator.onLine) { syncStatus('بدون إنترنت — محفوظ على الجهاز وسيُزامَن لاحقاً.'); return; }
    syncBusy = true;
    syncStatus('جارٍ المزامنة…');
    var tries = 0;
    var round = function () {
      return syncRound(cfg).then(function (done) {
        if (done) return;
        if (++tries >= 4) fail('البيانات تتغير من جهاز آخر، حاول بعد قليل.');
        return round();
      });
    };
    round().then(function () {
      if (syncConfig()) syncStatus('✓ تمت المزامنة ' + new Date().toLocaleTimeString('ar-JO', { hour: '2-digit', minute: '2-digit' }));
    }, function (e) {
      syncStatus(e && e.shown || 'تعذّرت المزامنة. تأكد من الإنترنت ومن نشر السكربت (Anyone). بياناتك محفوظة على الجهاز.', true);
    }).then(function () {
      syncBusy = false;
      if (syncAgain) { syncAgain = false; scheduleSync(); }
    });
  }

  $('sync-connect').addEventListener('click', function () {
    var cfg = S.parseCode($('sync-input').value);
    if (!cfg) { syncStatus('الرابط أو الرمز غير صحيح. يجب أن يبدأ بـ https://script.google.com وينتهي بـ /exec', true); return; }
    if (!window.crypto || !crypto.subtle) { syncStatus('هذا المتصفح لا يدعم التشفير. افتح التطبيق عبر https.', true); return; }
    try {
      forgetBase();
      localStorage.setItem(SYNC_CFG, JSON.stringify(cfg));
    } catch (e) { syncStatus('تعذّر الحفظ على الجهاز.', true); return; }
    $('sync-input').value = '';
    renderSync();
    runSync();
  });
  $('sync-now').addEventListener('click', runSync);
  $('sync-copy').addEventListener('click', function () {
    $('sync-code').select();
    var done = function () { syncStatus('تم نسخ الرمز.'); };
    if (navigator.clipboard) navigator.clipboard.writeText($('sync-code').value).then(done, function () {});
    else if (document.execCommand('copy')) done();
  });
  $('sync-disconnect').addEventListener('click', function () {
    if (!confirm('فصل المزامنة عن هذا الجهاز؟ بياناتك تبقى هنا وعلى Drive. احفظ الرمز أولاً إذا بدك ترجع.')) return;
    localStorage.removeItem(SYNC_CFG);
    forgetBase();
    renderSync();
    syncStatus('تم الفصل.');
  });
  window.addEventListener('online', runSync);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) runSync(); });

  /* ---------- التشغيل ---------- */
  window.addEventListener('storage', function (e) {
    if (e.key !== KEY && e.key !== null) return;
    sync();
    if (editingId && !find(editingId)) resetForm();
    if (document.activeElement !== $('salary-input')) resetSalaryForm();
    render();
  });

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  load();
  $('month').value = month;
  resetForm();
  resetSalaryForm();
  render();
  renderSync();
  runSync();

  // المانيفست وعامل الخدمة يعملان فقط عبر http وليس من file://
  if (location.protocol === 'https:' || location.protocol === 'http:') {
    var link = el('link');
    link.rel = 'manifest';
    link.href = 'manifest.json';
    document.head.append(link);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').then(function () {
        return navigator.serviceWorker.ready;
      }).then(function (reg) {
        // تطبيق المصاريف على نفس الموقع قد يمسح ملفاتنا المخزنة؛ نعيد تخزينها
        reg.active.postMessage('recache');
      }).catch(function () { /* يعمل التطبيق بدونه */ });
    }
  }
})();
