(function () {
  'use strict';
  var L = window.Ledger;
  var S = window.Sync;
  var X = window.Export;
  var A = window.AndroidApp || null; // جسر تطبيق أندرويد إن وُجد
  var C = window.Contacts;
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
  var syncRun = null;      // وعد المزامنة الجارية
  var syncNote = '';       // تنبيه يبقى بعد دمج سحابة تبدلت
  var noteToShow = '';
  var BEFORE_SYNC = KEY + '-before-sync';
  var LAST_SYNC = KEY + '-last-sync';
  var syncAgain = false;
  var syncTimer = null;
  var BEFORE_IMPORT = KEY + '-before-import';
  var LAST_BACKUP = KEY + '-last-backup';
  var PENDING_BACKUP = KEY + '-pending-backup';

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
        go('entries');
        renderEntries();
      });
      var contact = L.contactFor(state, p.person);
      var wa = el('button', 'wa' + (contact ? ' linked' : ''), 'واتساب');
      wa.type = 'button';
      wa.setAttribute('aria-label', 'واتساب ' + p.person + (contact ? ' (رقم مربوط)' : ' (بدون رقم)'));
      wa.addEventListener('click', function () { openWa(p.key); });
      var wrap = el('div', 'person-row');
      wrap.append(row, wa);
      box.append(wrap);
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
    renderWa();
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
    phonePreview('f-phone', 'f-phone-preview', L.normalizeName($('f-person').value));
    var key = L.nameKey($('f-person').value);
    var p = key && L.personBalances(state).filter(function (x) { return x.key === key; })[0];
    $('f-balance').replaceChildren();
    if (p) $('f-balance').append('رصيده الحالي (', el('bdi', '', p.person), '): ', balanceNode(p.balance));
    var c = key && L.contactFor(state, $('f-person').value);
    if (c) $('f-balance').append(p ? ' · ' : '', 'مربوط بواتساب ', ltr('+' + c.phone), ' (', el('bdi', '', c.name), ')');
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

  var dateTouched = false; // اختار المستخدم تاريخاً بنفسه
  var seenToday = today();

  function dateWarning() {
    var v = $('f-date').value;
    $('f-date-warn').hidden = !v || v.slice(0, 7) === today().slice(0, 7);
  }

  // التطبيق قد يبقى مفتوحاً أياماً: نحدّث الشهر والتاريخ الافتراضيين حين يتغير اليوم
  function refreshToday() {
    var now = today();
    if (now === seenToday) return;
    var wasCurrent = month === seenToday.slice(0, 7);
    seenToday = now;
    if (editingId) return;
    if (wasCurrent && !dateTouched && month !== now.slice(0, 7)) {
      month = now.slice(0, 7);
      $('month').value = month;
      selected = null;
      resetSalaryForm();
      render();
    }
    if (!dateTouched) $('f-date').value = defaultDate();
    dateWarning();
  }

  function resetForm() {
    editingId = null;
    dateTouched = false;
    picked = null;
    $('entry-form').reset();
    $('f-phone-preview').textContent = '';
    $('f-date').value = defaultDate();
    dateWarning();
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
    // رقم كُتب أو اختير لشخص آخر لا يُربط بصاحب هذه الحوالة
    $('f-phone').value = '';
    picked = null;
    $('edit-note').textContent = 'أنت تعدّل حوالة ' + e.person + ' بقيمة ' + L.formatAmount(e.amount) + '. للإضافة اضغط إلغاء أولاً.';
    $('edit-note').hidden = false;
    $('form-card').classList.add('editing');
    $('form-ok').textContent = '';
    $('f-type').value = e.type;
    $('f-person').value = e.person;
    $('f-amount').value = L.formatAmount(e.amount).replace(/,/g, '');
    $('f-date').value = e.date;
    dateWarning();
    $('f-note').value = e.note || '';
    $('form-title').textContent = 'تعديل الحوالة';
    $('f-submit').textContent = 'حفظ التعديل';
    $('f-cancel').hidden = false;
    $('form-error').textContent = '';
    renderEntries();
    renderHints();
    go('home');
  }

  function remove(id) {
    sync();
    var e = find(id);
    if (!e) { render(); return; }
    if (!confirm('حذف حوالة (' + (e.type === 'in' ? 'استلمت من ' : 'حوّلت إلى ') + e.person + ') بقيمة ' + L.formatAmount(e.amount) + ' بتاريخ ' + e.date + '؟')) return;
    sync();
    var next = L.deleteEntry(state, id);
    var key = L.nameKey(e.person), c = L.contactFor(next, e.person);
    if (c && !next.entries.some(function (x) { return L.nameKey(x.person) === key; }) &&
        confirm('لم تبق حوالات لـ«' + e.person + '». فك ربط رقم واتساب +' + c.phone + ' أيضاً؟')) next = L.removeContact(next, e.person);
    var err = save(next);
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
    refreshToday();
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
    var linked = linkFromForm(res.state, fields.person);
    if (linked.error) { $('form-error').textContent = linked.error; return; }
    var next = wasEdit ? moveContact(linked.state, current.person, fields.person) : linked.state;
    var err = save(next);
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
    $('f-date').value = today();
    dateWarning();
    lastAdd = Date.now();
    $('form-ok').textContent = (wasEdit ? 'تم حفظ التعديل: ' : 'تمت الإضافة: ') +
      (fields.type === 'in' ? 'استلمت من ' : 'حوّلت إلى ') + L.normalizeName(fields.person) + ' ' +
      L.formatAmount(L.parseAmount(fields.amount)) + ' بتاريخ \u2066' + fields.date.replace(/-/g, '\u2011') + '\u2069' +
      (linked.saved ? ' — ورُبط رقم واتساب' : '');
    render();
  });

  $('f-cancel').addEventListener('click', function () { resetForm(); render(); });
  $('filter').addEventListener('input', function () { selected = null; renderEntries(); });
  $('person-clear').addEventListener('click', function () { selected = null; renderEntries(); });
  ['f-amount', 'f-person', 'f-phone', 'salary-input'].forEach(function (id) { $(id).addEventListener('input', renderHints); });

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

  function toBase64(data) {
    var bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    var s = '', i;
    for (i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  function backupDone(day) {
    try { localStorage.setItem(LAST_BACKUP, day); } catch (e) { /* غير مهم */ }
    render();
    backupMsg('تم تجهيز النسخة. تأكد أنها انحفظت في ملفاتك.');
  }

  // معالج دائم: أندرويد قد يعيد إنشاء الصفحة أثناء نافذة الحفظ، فالعملية المعلقة محفوظة في التخزين
  window.onExported = function () {
    var day = null;
    try {
      day = localStorage.getItem(PENDING_BACKUP);
      localStorage.removeItem(PENDING_BACKUP);
    } catch (e) { /* لا تخزين */ }
    if (day) backupDone(day);
  };

  function exportFile(name, text, type, isBackup) {
    var finish = function () { if (isBackup) backupDone(today()); };
    if (A) {
      // التطبيق المثبت يسأل: حفظ أو مشاركة، ثم يبلغنا عند النجاح
      try {
        if (isBackup) localStorage.setItem(PENDING_BACKUP, today());
        else localStorage.removeItem(PENDING_BACKUP);
      } catch (e) { /* لا تخزين */ }
      A.exportFile(name, type, toBase64(text));
      return;
    }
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
    exportFile('debts-backup-' + today() + '.json', L.serialize(state), 'application/json', true);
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
    if (!syncConfig()) forgetBase();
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
      if (!syncConfig() || blocked) { confirmImport(res, true); return; }
      // نزامن أولاً حتى يشمل الاستبدال حركات الهواتف الأخرى
      backupMsg('جارٍ المزامنة قبل الاسترجاع…');
      runSync().then(function (ok) { backupMsg(''); confirmImport(res, ok); });
    };
    reader.readAsText(file);
  });

  function confirmImport(res, synced) {
      sync();
      var lost = Object.keys(state.contacts || {}).filter(function (k) {
        return !Object.prototype.hasOwnProperty.call(res.state.contacts || {}, k);
      }).length;
      var phones = phoneChanges(res.state, 'وبالملف');
      if (!confirm('سيتم استبدال كل البيانات الحالية (' + state.entries.length +
        ' حركة) ببيانات الملف (' + res.state.entries.length + ' حركة). ' +
        (lost ? 'تنبيه: ' + lost + ' من أرقام واتساب المربوطة غير موجودة في الملف وستُحذف. ' : '') +
        (res.state.entries.length ? '' : 'تنبيه: الملف لا يحتوي أي حركة! ') +
        (phones.length ? '\nتنبيه: أرقام واتساب ستتغير، تأكد منها:\n' + phones.join('\n') + '\n' : '') +
        (syncConfig() ? 'المزامنة مفعّلة، فالاستبدال سينتقل لكل أجهزتك. ' : '') +
        (synced ? '' : 'تنبيه: تعذّرت المزامنة الآن، فقد تبقى حركات أضيفت مؤخراً على هواتفك الأخرى. ') + 'متابعة؟')) return;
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
      if (!syncConfig()) forgetBase();
      corrupt = false;
      $('alert').hidden = true;
      $('undo-import').hidden = wasCorrupt;
      $('filter').value = '';
      selected = null;
      resetForm();
      resetSalaryForm();
      render();
      backupMsg('تم استرجاع النسخة.');
  }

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

  /* ---------- جهات الاتصال ---------- */
  var picked = null; // آخر جهة اتصال عبّأت حقلي الاسم والرقم في نموذج الحوالة
  var waKey = null;  // مفتاح الشخص في نافذة واتساب
  var waPicked = null; // آخر جهة اتصال عبّأت حقل الرقم في نافذة واتساب
  var android = C.canTargetApp(navigator.userAgent);
  var picker = !!A || !!(navigator.contacts && navigator.contacts.select);
  var MAX_VCF = 10 * 1024 * 1024;
  var MAX_SHOWN = 100;

  function ltr(text) {
    var b = el('bdi', '', text);
    b.dir = 'ltr';
    return b;
  }

  function phonePreview(inputId, outId, name) {
    var raw = $(inputId).value.trim();
    var out = $(outId);
    out.replaceChildren();
    out.classList.remove('owe-t');
    if (!raw) return;
    var phone = L.normalizePhone(raw);
    if (!phone) {
      out.textContent = 'رقم غير مكتمل أو غير صحيح (أردني: 07XXXXXXXX، غيره: + ثم رمز الدولة).';
      out.classList.add('owe-t');
      return;
    }
    out.append('سيُربط الرقم ', ltr('+' + phone));
    if (name) out.append(' باسم «', el('bdi', '', name), '»');
  }

  // يربط الرقم المكتوب في النموذج مع الحوالة. حقل فارغ = لا تغيير.
  function linkFromForm(next, person) {
    var raw = $('f-phone').value.trim();
    if (!raw) return { state: next };
    var old = L.contactFor(next, person);
    var res = L.setContact(next, person, raw, old ? old.app : 'wa');
    if (!res.ok) return { error: res.error };
    var phone = L.contactFor(res.state, person).phone;
    if (old && old.phone === phone) return { state: next };
    if (!confirmLink(L.normalizeName(person), phone, old, picked)) return { state: next };
    return { state: res.state, saved: true };
  }

  // تأكيد قبل ربط رقم جهة اتصال باسم مختلف، أو تبديل رقم مربوط
  function confirmLink(name, phone, old, from) {
    if (from && from.phone === phone && from.name && L.nameKey(from.name) !== L.nameKey(name) &&
        !confirm('الرقم +' + phone + ' من جهة اتصال «' + from.name + '». تربطه باسم «' + name + '»؟')) return false;
    return !old || old.phone === phone || confirm('«' + name + '» مربوط بالرقم +' + old.phone + '. تغييره إلى +' + phone + '؟');
  }

  // تعديل اسم آخر حوالة لشخص: نعرض نقل رقمه. لا ننقله بصمت حتى لا يصل كشف لغير صاحبه.
  function moveContact(next, from, to) {
    var key = L.nameKey(from), c = L.contactFor(next, from);
    if (!c || key === L.nameKey(to) || L.contactFor(next, to) ||
        next.entries.some(function (e) { return L.nameKey(e.person) === key; })) return next;
    if (!confirm('هل «' + L.normalizeName(to) + '» هو نفسه «' + c.name + '»؟ موافق = انقل رقم واتساب +' + c.phone + ' للاسم الجديد.')) return next;
    return L.setContact(L.removeContact(next, from), to, '+' + c.phone, c.app).state;
  }

  function usePhone(input, phone) {
    var n = L.normalizePhone(phone);
    $(input).value = n ? '+' + n : phone;
  }

  // يملأ النموذج أو نافذة واتساب من جهة اتصال
  function applyContact(target, name, phone) {
    if (target === 'form') {
      if (name) $('f-person').value = name.slice(0, 100);
      // بدون رقم: نفرغ الحقل حتى لا يبقى رقم شخص آخر
      if (phone) usePhone('f-phone', phone);
      else $('f-phone').value = '';
      picked = { name: name, phone: L.normalizePhone(phone || '') };
      renderHints();
    } else {
      $('wa-msg').textContent = '';
      $('wa-msg').classList.remove('error');
      if (!phone) { contactError(target, 'جهة الاتصال بدون رقم.'); return; }
      usePhone('wa-phone', phone);
      waPicked = { name: name, phone: L.normalizePhone(phone) };
      renderWaPreview();
      renderWa();
      $('wa-msg').textContent = (name ? 'من جهة الاتصال «' + name + '». ' : '') + 'تأكد ثم اضغط «ربط الرقم».';
    }
  }

  function contactError(target, text) {
    var box = $(target === 'form' ? 'form-error' : 'wa-msg');
    box.textContent = text;
    if (target !== 'form') box.classList.add('error');
  }

  function choose(target, contacts) {
    var items = [];
    contacts.forEach(function (c) {
      (c.phones.length ? c.phones : ['']).forEach(function (phone) {
        items.push({ name: c.name, phone: phone, search: L.nameKey(c.name + ' ' + phone) });
      });
    });
    if (!items.length) { contactError(target, 'لم نجد جهات اتصال في الملف.'); return; }
    if (items.length === 1) { applyContact(target, items[0].name, items[0].phone); return; }
    var draw = function () {
      var q = L.nameKey($('pick-filter').value);
      var found = items.filter(function (x) { return x.search.indexOf(q) !== -1; });
      $('pick-more').textContent = found.length > MAX_SHOWN ? 'يظهر أول ' + MAX_SHOWN + ' من ' + found.length + '. استعمل البحث.' : '';
      $('pick-list').replaceChildren.apply($('pick-list'), found.slice(0, MAX_SHOWN).map(function (x) {
        var b = el('button', 'pick');
        b.type = 'button';
        b.append(el('bdi', '', x.name || 'بدون اسم'), ' — ', x.phone ? ltr(x.phone) : 'بدون رقم');
        if (x.phone && !L.normalizePhone(x.phone)) b.append(' (رقم غير صالح لواتساب)');
        b.addEventListener('click', function () {
          $('pick-dialog').close();
          applyContact(target, x.name, x.phone);
        });
        return b;
      }));
    };
    $('pick-filter').value = '';
    $('pick-filter').oninput = draw;
    draw();
    $('pick-dialog').showModal();
  }

  function fromPhone(target) {
    if (A) {
      window.onContactPicked = function (name, phone) {
        choose(target, [{ name: L.normalizeName(name).slice(0, 100), phones: [L.normalizeName(phone)].filter(Boolean) }]);
      };
      A.pickContact();
      return;
    }
    navigator.contacts.select(['name', 'tel'], { multiple: false }).then(function (list) {
      if (!list.length) return;
      choose(target, [{
        name: L.normalizeName((list[0].name || [])[0] || '').slice(0, 100),
        phones: (list[0].tel || []).map(function (t) { return L.normalizeName(t); }).filter(Boolean)
      }]);
    }).catch(function () { contactError(target, 'تعذّر فتح جهات الاتصال. اكتب الرقم أو استورد ملف vcf.'); });
  }

  function fromFile(target, input) {
    var file = input.files[0];
    if (!file) return;
    input.value = '';
    if (file.size > MAX_VCF) { contactError(target, 'ملف جهات الاتصال كبير جداً. صدّر الأشخاص المطلوبين فقط.'); return; }
    file.text().then(function (text) {
      choose(target, C.parseVCard(text));
    }).catch(function () { contactError(target, 'تعذّرت قراءة الملف.'); });
  }

  /* ---------- واتساب ---------- */
  function waPerson() {
    return waKey && L.personBalances(state).filter(function (x) { return x.key === waKey; })[0];
  }

  function waStatement() {
    return X.statement(state, waKey, { asOf: today(), notes: $('wa-notes').checked });
  }

  function renderWaPreview() {
    var p = waPerson();
    if (p) phonePreview('wa-phone', 'wa-preview', p.person);
  }

  // لا يلمس حقل الرقم حتى لا يمسح ما يكتبه المستخدم
  function renderWa() {
    if (!waKey) return;
    var p = waPerson();
    if (!p) { $('wa-dialog').close(); waKey = null; return; }
    var c = L.contactFor(state, p.person);
    $('wa-title').replaceChildren('واتساب — ', el('bdi', '', p.person));
    $('wa-linked').replaceChildren();
    if (c) $('wa-linked').append('المربوط: ', ltr('+' + c.phone), c.app === 'wab' ? ' (واتساب الأعمال)' : ' (واتساب)');
    else $('wa-linked').textContent = 'لا يوجد رقم مربوط.';
    $('wa-unlink').hidden = !c;
    var message = X.statementText(waStatement());
    $('wa-message').textContent = message;
    var link = $('wa-chat');
    var url = c && !unsavedPhone(p) && C.chatUrl(c.phone, c.app, message, android);
    if (url) link.href = url;
    else link.removeAttribute('href');
    // رابط intent يجب أن يفتح في نفس النافذة
    link.target = android ? '_self' : '_blank';
    $('wa-app-hint').textContent = !c ? 'اربط رقماً أولاً لفتح محادثته.' : (android || A)
      ? 'سيحاول فتح ' + (c.app === 'wab' ? 'واتساب الأعمال' : 'واتساب') + ' على محادثته. إذا لم يكن مثبتاً قد يفتح المتجر. اضغط إرسال داخل واتساب.'
      : 'هذا الجهاز أو المتصفح لا يسمح للصفحة بتحديد واتساب أو واتساب الأعمال؛ سيفتح الافتراضي. اضغط إرسال داخل واتساب.';
  }

  // الإرسال يستعمل الرقم المحفوظ؛ إذا اختلفت الخانة عنه نمنعه حتى لا يصل الكشف لرقم قديم
  function unsavedPhone(p) {
    var raw = $('wa-phone').value.trim();
    var c = L.contactFor(state, p.person);
    if (!raw) return c ? 'خانة الرقم فارغة والمربوط \u2066+' + c.phone + '\u2069. أعد كتابته أو اضغط «فك الربط» أولاً.' : '';
    if (c && L.normalizePhone(raw) === c.phone) return '';
    return 'الرقم في الخانة غير محفوظ. اضغط «ربط الرقم» أولاً' + (c ? '.' : ' أو امسح الخانة.');
  }

  function waMsg(id, text, isError) {
    $(id).textContent = text;
    $(id).classList.toggle('error', !!isError);
  }

  function openWa(key) {
    sync();
    waKey = key;
    var p = waPerson();
    if (!p) { waKey = null; render(); return; }
    var c = L.contactFor(state, p.person);
    $('wa-phone').value = c ? '+' + c.phone : '';
    waPicked = null;
    $('wa-app').value = c ? c.app : 'wa';
    $('wa-notes').checked = false;
    waMsg('wa-msg', '');
    waMsg('wa-send-msg', '');
    renderWaPreview();
    renderWa();
    $('wa-dialog').showModal();
  }

  function saveContact(change, done) {
    sync();
    var p = waPerson();
    if (!p) { render(); return; }
    var res = change(p);
    var err = res.ok ? save(res.state) : res.error;
    render();
    waMsg('wa-msg', err || done, !!err);
  }

  // اسم الملف فيه صاحب الكشف والوقت حتى لا يُرفق كشف شخص مكان آخر
  function statementName(person, ext) {
    var safe = Array.from(person.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')).slice(0, 40).join('').replace(/^-+|-+$/g, '');
    var d = new Date();
    return ['kashf', safe, today(), pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds())]
      .filter(Boolean).join('-') + '.' + ext;
  }

  function sendFile(ext, type, build) {
    sync();
    var p = waPerson();
    if (!p || corrupt) { render(); return; }
    var unsaved = unsavedPhone(p);
    if (unsaved) { waMsg('wa-send-msg', unsaved, true); return; }
    var data = build(waStatement());
    if (!data) { waMsg('wa-send-msg', 'الكشف أطول من أن يكون صورة. اختر PDF.', true); return; }
    var name = statementName(p.person, ext);
    if (A) {
      var c = L.contactFor(state, p.person);
      A.sendToWhatsApp(name, type, toBase64(data), c ? c.phone : '', c ? c.app : 'wa');
      waMsg('wa-send-msg', c ? 'افتح واتساب وتأكد أن المحادثة لـ«' + p.person + '» قبل الإرسال.'
        : 'اختر واتساب ثم محادثة «' + p.person + '» نفسه.');
      return;
    }
    var file;
    try { file = new File([data], name, { type: type }); } catch (e) { file = null; }
    var fallback = function (openChat) {
      download(name, data, type);
      var linked = $('wa-chat').hasAttribute('href');
      if (openChat && linked) $('wa-chat').click();
      waMsg('wa-send-msg', 'المشاركة المباشرة غير متاحة لهذا الملف هنا، فنزّلناه باسم ' + name + '. ' +
        (linked ? 'افتح محادثته (الزر أعلاه) وأرفقه من 📎.' : 'أرفقه من داخل المحادثة من 📎.'));
    };
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      waMsg('wa-send-msg', 'في قائمة المشاركة اختر واتساب ثم محادثة «' + p.person + '» نفسه.');
      navigator.share({ files: [file] }).catch(function (e) {
        // انتهت «ضغطة المستخدم» هنا، فلا نفتح نافذة من تلقاء أنفسنا
        if (e.name !== 'AbortError') fallback(false);
      });
      return;
    }
    fallback(true);
  }

  $('f-pick').hidden = $('wa-pick').hidden = !picker;
  $('f-pick').addEventListener('click', function () { fromPhone('form'); });
  $('wa-pick').addEventListener('click', function () { fromPhone('wa'); });
  $('f-vcf').addEventListener('change', function () { $('form-error').textContent = ''; fromFile('form', $('f-vcf')); });
  $('wa-vcf').addEventListener('change', function () { waMsg('wa-msg', ''); fromFile('wa', $('wa-vcf')); });
  $('f-person').addEventListener('input', function () {
    // مسح الاسم يمسح الرقم الذي جاء معه من جهة الاتصال
    if (!$('f-person').value && picked && L.normalizePhone($('f-phone').value) === picked.phone) {
      $('f-phone').value = '';
      picked = null;
      renderHints();
    }
  });
  $('pick-close').addEventListener('click', function () { $('pick-dialog').close(); });
  $('wa-close').addEventListener('click', function () { $('wa-dialog').close(); });
  $('wa-dialog').addEventListener('close', function () {
    // حدث close متأخر؛ قد تكون النافذة فُتحت من جديد
    if (!$('wa-dialog').open) waKey = null;
  });
  $('wa-phone').addEventListener('input', function () { renderWaPreview(); renderWa(); });
  $('wa-notes').addEventListener('change', renderWa);
  $('wa-save').addEventListener('click', function () {
    sync();
    var p = waPerson(), phone = L.normalizePhone($('wa-phone').value);
    if (p && phone && !confirmLink(p.person, phone, L.contactFor(state, p.person), waPicked)) {
      waMsg('wa-msg', 'لم يتغير الرقم المربوط.');
      return;
    }
    saveContact(function (p) { return L.setContact(state, p.person, $('wa-phone').value, $('wa-app').value); }, 'تم ربط الرقم.');
  });
  $('wa-app').addEventListener('change', function () {
    var p = waPerson(), c = p && L.contactFor(state, p.person);
    if (c) saveContact(function (x) { var now = L.contactFor(state, x.person) || c;
      return L.setContact(state, x.person, '+' + now.phone, $('wa-app').value); }, 'تم حفظ اختيار التطبيق.');
  });
  $('wa-unlink').addEventListener('click', function () {
    if (!confirm('فك ربط الرقم؟ الحوالات لا تتأثر.')) return;
    saveContact(function (p) { return { ok: true, state: L.removeContact(state, p.person) }; }, 'تم فك الربط.');
    $('wa-phone').value = '';
    renderWaPreview();
    renderWa();
  });
  $('wa-chat').addEventListener('click', function (e) {
    sync();
    renderWa(); // الرصيد قد يكون تغيّر من نافذة ثانية
    if (!$('wa-chat').hasAttribute('href')) {
      e.preventDefault();
      var who = waPerson(), unsaved = who && unsavedPhone(who);
      if (unsaved) waMsg('wa-msg', unsaved, true);
      return;
    }
    if (A) {
      e.preventDefault();
      var p = waPerson(), c = p && L.contactFor(state, p.person);
      if (c) A.openChat(c.phone, c.app, X.statementText(waStatement()));
    }
  });
  $('wa-png').addEventListener('click', function () { sendFile('png', 'image/png', X.png); });
  $('wa-pdf').addEventListener('click', function () { sendFile('pdf', 'application/pdf', X.reportPdf); });
  $('wa-xlsx').addEventListener('click', function () {
    sendFile('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', X.xlsx);
  });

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
    var copy = null;
    try { copy = localStorage.getItem(BEFORE_SYNC); } catch (e) { /* لا تخزين */ }
    $('sync-precopy').hidden = !copy;
  }
  // علامة فشل المزامنة في الأعلى والقائمة، ووقت آخر نجاح
  function syncHealth(failed) {
    var linked = !!syncConfig(), at = 0;
    try { at = Number(localStorage.getItem(LAST_SYNC)) || 0; } catch (e) { /* لا تخزين */ }
    $('sync-flag').hidden = !(linked && failed);
    document.querySelector('#menu [data-go="sync"] .warn').hidden = !(linked && failed);
    $('sync-last').textContent = !linked ? '' : at
      ? 'آخر مزامنة ناجحة: ' + new Date(at).toLocaleString('ar-JO', { dateStyle: 'short', timeStyle: 'short' })
      : 'لم تنجح أي مزامنة بعد.';
  }
  function scheduleSync() {
    if (!syncConfig()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(runSync, 1500);
  }

  function fail(msg, code) { throw { shown: msg, code: code }; }
  function checkReply(r) {
    if (r.error === 'forbidden') fail('الرمز لا يطابق صاحب هذا الرابط. الصق رمز المزامنة من جهازك الأول.', 'forbidden');
    if (r.error === 'too-big') fail('السجل أكبر من الحد المسموح للمزامنة. بياناتك محفوظة على هذا الجهاز فقط؛ احفظ نسخة احتياطية.');
    if (r.error && r.error !== 'conflict') fail('خطأ من سكربت جوجل.');
    return r;
  }
  function pull(cfg) {
    return S.call(cfg, { action: 'get' }).then(checkReply).then(function (r) {
      var cloud = { rev: r.rev, store: r.store || '', state: null };
      if (!r.data) return cloud;
      return S.decrypt(cfg.secret, r.data).then(function (text) {
        var res = L.deserialize(text);
        if (!res.ok) fail(res.error);
        cloud.state = res.state;
        return cloud;
      }, function () { fail('تعذّر فك التشفير: رمز المزامنة غير صحيح.'); });
    });
  }

  // آخر نسخة اتفقنا عليها مع السحابة، مع رقمها ومعرّف مخزنها وبصمة رمزها
  function readBase(tag) {
    try {
      var o = JSON.parse(localStorage.getItem(SYNC_BASE));
      if (!o) return null;
      if (o.version) o = { state: o }; // الصيغة القديمة
      if (o.tag && o.tag !== tag) return null;
      var res = L.deserialize(JSON.stringify(o.state));
      return res.ok ? { rev: o.rev || 0, store: o.store || '', tag: o.tag, state: res.state } : null;
    } catch (e) { return null; }
  }
  function writeBase(tag, rev, store, base) {
    localStorage.setItem(SYNC_BASE, JSON.stringify({ tag: tag, rev: rev, store: store, state: base }));
  }

  function applyState(next) {
    var err = save(next);
    if (err) fail(err);
    clearTimeout(syncTimer);
    if (editingId && !find(editingId)) resetForm();
    if (document.activeElement !== $('salary-input')) resetSalaryForm();
    render();
  }

  // جولة واحدة: اسحب، ادمج، ارفع. تعيد false إذا لزم إعادتها (تغيير من جهاز آخر أو أثناء الانتظار)
  function syncRound(cfg) {
    var tag;
    return S.tag(cfg.secret).then(function (t) {
      tag = t;
      return pull(cfg);
    }).then(function (cloud) {
      if ((syncConfig() || {}).secret !== cfg.secret) return true;
      sync();
      if (blocked) return true;
      var localRaw = lastRaw;
      var saved = readBase(tag);
      var remote = cloud.state;
      // السحابة رجعت لنسخة أقدم أو تبدل ملفها: لا نعتبر أي شيء محذوفاً
      var replaced = !!saved && saved.rev > 0 &&
        (cloud.rev < saved.rev || !!(saved.store && cloud.store && saved.store !== cloud.store));
      // بدون نسخة محلية أو سحابية لا نعتبر أي شيء محذوفاً
      var base = saved && !replaced && remote && localRaw !== null ? saved.state : null;
      var merged = remote ? L.mergeStates(base, state, remote) : state;
      var push = !remote || !L.sameData(merged, remote)
        ? S.encrypt(cfg.secret, L.serialize(merged)).then(function (data) {
          return S.call(cfg, { action: 'put', rev: cloud.rev, data: data });
        }).then(checkReply)
        : Promise.resolve(cloud);
      return push.then(function (r) {
        if (r.error === 'conflict') return false;
        if ((syncConfig() || {}).secret !== cfg.secret) return true;
        sync();
        if (lastRaw !== localRaw) return false;
        if (!L.sameData(merged, state)) applyState(merged);
        writeBase(tag, r.rev, r.store || '', merged);
        if (replaced) {
          syncNote = noteToShow = 'تنبيه: النسخة السحابية رجعت لنسخة أقدم أو تبدلت، فدمجناها مع هذا الجهاز بدون حذف. قد تعود حركات محذوفة، راجع سجلك.';
        }
        return true;
      });
    });
  }

  // ربط محفوظ لم ينجح ولا مرة ورُفض رمزه (مثل رابط فقط على هاتف ثانٍ): نحذفه
  function dropUnusedLink(cfg) {
    return S.tag(cfg.secret).then(function (tag) {
      if (readBase(tag) || (syncConfig() || {}).secret !== cfg.secret) return;
      localStorage.removeItem(SYNC_CFG);
      renderSync();
    });
  }

  // تعيد وعداً: true إذا نجحت المزامنة
  function runSync() {
    var cfg = syncConfig();
    if (!cfg) return Promise.resolve(false);
    if (syncRun) { syncAgain = true; return syncRun; }
    if (blocked) { syncStatus('المزامنة متوقفة حتى تُحل مشكلة البيانات في الأعلى.', true); syncHealth(true); return Promise.resolve(false); }
    if (!navigator.onLine) { syncStatus('بدون إنترنت — محفوظ على الجهاز وسيُزامَن لاحقاً.'); syncHealth(true); return Promise.resolve(false); }
    syncStatus('جارٍ المزامنة…');
    var tries = 0;
    var round = function () {
      return syncRound(cfg).then(function (done) {
        if (done) return;
        if (++tries >= 4) fail('البيانات تتغير من جهاز آخر، حاول بعد قليل.');
        return round();
      });
    };
    var done = function (ok) {
      syncRun = null;
      if (syncAgain) { syncAgain = false; scheduleSync(); }
      return ok;
    };
    syncRun = round().then(function () {
      if (!syncConfig()) return done(false);
      try { localStorage.setItem(LAST_SYNC, String(Date.now())); } catch (e) { /* لا تخزين */ }
      syncStatus('✓ تمت المزامنة ' + new Date().toLocaleTimeString('ar-JO', { hour: '2-digit', minute: '2-digit' }) +
        (syncNote ? ' — ' + syncNote : ''));
      syncHealth(false);
      if (noteToShow) { var note = noteToShow; noteToShow = ''; setTimeout(function () { alert(note); }, 0); }
      return done(true);
    }, function (e) {
      syncStatus(e && e.shown || 'تعذّرت المزامنة. تأكد من الإنترنت ومن نشر السكربت (Anyone). بياناتك محفوظة على الجهاز.', true);
      syncHealth(true);
      if (e && e.code === 'forbidden') dropUnusedLink(cfg);
      return done(false);
    });
    return syncRun;
  }

  /* ---------- الربط ---------- */
  // نص يأتي من السحابة: سطر واحد وبلا محارف تقلب الاتجاه حتى لا يزوّر نص النافذة
  function clean(name) {
    return L.normalizeName(String(name).replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')).slice(0, 40);
  }
  function phoneText(phone) { return '\u2066+' + phone + '\u2069'; }
  // أرقام المصدر المختلفة عن الجهاز؛ المبدّلة أولاً حتى لا يخفيها الاختصار
  function phoneChanges(other, where) {
    var mine = state.contacts || {}, theirs = other.contacts || {};
    var changed = [], added = [];
    Object.keys(theirs).forEach(function (k) {
      var old = Object.prototype.hasOwnProperty.call(mine, k) ? mine[k].phone : null;
      if (old === theirs[k].phone) return;
      (old ? changed : added).push('• ' + clean(theirs[k].name) + ': ' +
        (old ? 'على جهازك ' + phoneText(old) + '، ' + where + ' ' : 'رقم جديد ') + phoneText(theirs[k].phone));
    });
    var all = changed.concat(added);
    return all.length > 15 ? all.slice(0, 15).concat('و' + (all.length - 15) + ' أرقام أخرى.') : all;
  }
  function linkSummary(remote) {
    var phones = phoneChanges(remote, 'وبالسحابة');
    var lines = [
      'هذا الرمز عليه بيانات. إذا وصلك من شخص آخر اضغط «إلغاء»: بعد الربط يرى صاحبه سجلك ويعدّله.',
      'بالسحابة: ' + remote.entries.length + ' حركة. على هذا الجهاز: ' + state.entries.length + ' حركة.'
    ];
    if (phones.length) {
      lines.push('أرقام واتساب من السحابة (تأكد منها قبل الإرسال):');
      lines = lines.concat(phones);
    }
    lines.push('«نسخة السحابة»: تستبدل ما على هذا الجهاز (الأنسب لهاتف جديد). «دمج»: يجمع الاثنين، وقد تعود حركات محذوفة.');
    lines.push('في الحالتين نحتفظ بنسخة من بيانات هذا الجهاز.');
    return lines.join('\n');
  }
  function askLink(remote) {
    var dialog = $('link-dialog');
    $('link-text').textContent = linkSummary(remote);
    dialog.returnValue = '';
    return new Promise(function (resolve) {
      dialog.addEventListener('close', function () { resolve(dialog.returnValue); }, { once: true });
      dialog.showModal();
    });
  }
  ['cloud', 'merge', 'cancel'].forEach(function (choice) {
    $('link-' + choice).addEventListener('click', function () { $('link-dialog').close(choice); });
  });

  // لا نحفظ الربط ولا نرفع شيئاً قبل أن يقبل الرابط الرمز ويوافق المستخدم
  function connect(cfg, pasted) {
    var tag;
    var cancelled = function () {
      $('sync-input').value = '';
      syncStatus('أُلغي الربط. لم يتغير شيء.');
    };
    var link = function () {
      try {
        localStorage.removeItem(LAST_SYNC);
        localStorage.setItem(SYNC_CFG, JSON.stringify(cfg));
      } catch (e) { fail('تعذّر الحفظ على الجهاز.'); }
      syncNote = noteToShow = '';
      $('sync-input').value = '';
      renderSync();
      syncHealth(false);
      runSync();
    };
    return S.tag(cfg.secret).then(function (t) {
      tag = t;
      return pull(cfg);
    }).then(function (cloud) {
      sync();
      if (blocked) fail('المزامنة متوقفة حتى تُحل مشكلة البيانات في الأعلى.');
      // رجوع لنفس الرمز: النسخة المشتركة السابقة تكفي للدمج الصحيح
      if ((readBase(tag) || {}).tag) return link();
      forgetBase();
      if (!cloud.state) {
        if (pasted && state.entries.length && !confirm('هذا رمز جاهز لكن لا بيانات عليه بعد. سيُرفع سجلك (' +
          state.entries.length + ' حركة) ويستطيع كل من معه الرمز قراءته. لا تتابع إذا وصلك من شخص آخر. متابعة؟')) return cancelled();
        return link();
      }
      return askLink(cloud.state).then(function (choice) {
        if (choice !== 'cloud' && choice !== 'merge') return cancelled();
        sync();
        if (lastRaw !== null) {
          try { localStorage.setItem(BEFORE_SYNC, L.serialize(state)); }
          catch (e) { fail('لا توجد مساحة لحفظ نسخة من بياناتك، فلم نربط شيئاً.'); }
        }
        if (choice === 'cloud') {
          applyState(cloud.state);
          writeBase(tag, cloud.rev, cloud.store, cloud.state);
        }
        link();
      });
    });
  }

  $('sync-connect').addEventListener('click', function () {
    var text = $('sync-input').value;
    var cfg = S.parseCode(text);
    if (!cfg) { syncStatus('الرابط أو الرمز غير صحيح. يجب أن يبدأ بـ https://script.google.com وينتهي بـ /exec', true); return; }
    if (!window.crypto || !crypto.subtle) { syncStatus('هذا المتصفح لا يدعم التشفير. افتح التطبيق عبر https.', true); return; }
    var button = $('sync-connect');
    button.disabled = true;
    syncStatus('جارٍ المزامنة…');
    connect(cfg, text.indexOf('#') !== -1).catch(function (e) {
      syncStatus(e && e.shown || 'تعذّر الربط. يلزم إنترنت ورابط سكربت منشور (Anyone). لم يتغير شيء.', true);
    }).then(function () { button.disabled = false; });
  });
  $('sync-precopy').addEventListener('click', function () {
    exportFile('debts-before-sync-' + today() + '.json', localStorage.getItem(BEFORE_SYNC), 'application/json');
  });
  $('sync-flag').addEventListener('click', function () { go('sync'); });
  $('sync-now').addEventListener('click', runSync);
  $('sync-copy').addEventListener('click', function () {
    $('sync-code').select();
    var done = function () { syncStatus('تم نسخ الرمز.'); };
    if (navigator.clipboard) navigator.clipboard.writeText($('sync-code').value).then(done, function () { if (document.execCommand('copy')) done(); });
    else if (document.execCommand('copy')) done();
  });
  $('sync-disconnect').addEventListener('click', function () {
    if (!confirm('فصل المزامنة عن هذا الجهاز؟ بياناتك تبقى هنا وعلى Drive. احفظ الرمز أولاً إذا بدك ترجع.')) return;
    var cfg = syncConfig();
    // نُبقي آخر نسخة مشتركة (مع بصمة الرمز) حتى لا تضيع تعديلات عند إعادة الربط
    S.tag(cfg.secret).then(function (tag) {
      var saved = readBase(tag);
      if (saved && !saved.tag) writeBase(tag, saved.rev, saved.store, saved.state);
      localStorage.removeItem(SYNC_CFG);
      syncNote = noteToShow = '';
      renderSync();
      syncHealth(false);
      syncStatus('تم الفصل.');
    });
  });
  window.addEventListener('online', runSync);
  window.addEventListener('offline', function () {
    if (syncConfig()) syncStatus('بدون إنترنت — محفوظ على الجهاز وسيُزامَن لاحقاً.');
    syncHealth(true);
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { refreshToday(); runSync(); } });
  window.addEventListener('focus', refreshToday);
  $('f-date').addEventListener('input', function () { dateTouched = true; dateWarning(); });

  /* ---------- القائمة ---------- */
  // جهة القائمة حسب لغة الجهاز: العربية وأخواتها يمين، وغيرها يسار
  document.documentElement.dataset.side = /^(ar|he|fa|ur)\b/i.test(navigator.language || 'ar') ? 'right' : 'left';
  var views = Array.prototype.slice.call(document.querySelectorAll('[data-view]'));
  var navItems = Array.prototype.slice.call(document.querySelectorAll('#menu [data-go]'));
  var view = 'home';

  function setMenu(open) {
    $('menu').hidden = $('menu-shade').hidden = !open;
    $('menu-btn').setAttribute('aria-expanded', String(open));
  }
  function go(name) {
    view = name;
    views.forEach(function (s) { s.hidden = s.dataset.view !== name; });
    navItems.forEach(function (b) {
      if (b.dataset.go === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    setMenu(false);
    window.scrollTo(0, 0);
  }
  $('menu-btn').addEventListener('click', function () { setMenu($('menu').hidden); });
  $('menu-shade').addEventListener('click', function () { setMenu(false); });
  navItems.forEach(function (b) { b.addEventListener('click', function () { go(b.dataset.go); }); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMenu(false); });
  // زر الرجوع في أندرويد: true إذا استهلكناه
  window.appBack = function () {
    // نافذة اختيار جهة الاتصال تفتح فوق نافذة واتساب، فتُغلق أولاً
    var dialog = document.querySelector('#pick-dialog[open]') || document.querySelector('dialog[open]');
    if (dialog) dialog.close();
    else if (!$('menu').hidden) setMenu(false);
    else if (view !== 'home') go('home');
    else return false;
    return true;
  };
  go('home');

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
  syncHealth(false);
  runSync();

  // المانيفست وعامل الخدمة يعملان فقط عبر http وليس من file://
  if (!A && (location.protocol === 'https:' || location.protocol === 'http:')) {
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
