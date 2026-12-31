(function () {
  'use strict';
  // WebView أقدم من 86 لا يعرف replaceChildren، وبدونها لا تظهر القوائم ولا المجاميع
  if (!Element.prototype.replaceChildren) {
    Element.prototype.replaceChildren = function () {
      while (this.firstChild) this.removeChild(this.firstChild);
      this.append.apply(this, arguments);
    };
  }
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
  var backTo = null;       // الحساب الذي فُتح منه التعديل
  var PAGE_ROWS = 100;
  var shownRows = PAGE_ROWS;
  var rowsKey = '';
  var corrupt = false;
  var lastAdd = 0;
  var SYNC_CFG = KEY + '-sync';
  var SYNC_BASE = KEY + '-sync-base';
  var SYNC_SENT = KEY + '-sync-sent'; // بصمة آخر رفع لم يصل رده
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
  var MAIN_STAT = KEY + '-main-stat';
  var BACKUP_KEY = KEY + '-backup-key';
  var AUTO_HOLD = KEY + '-auto-hold'; // النسخ التلقائي متوقف بعد استرجاع أو بدء جديد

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
    b.classList.add('money'); // يُخفى بزر العين
    b.dir = 'ltr';
    return b;
  }
  function svg(tag, attrs) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  // أيقونة من الرموز المعرَّفة في القالب
  function icon(name) {
    var s = svg('svg', { class: 'i', 'aria-hidden': 'true' });
    s.append(svg('use', { href: '#i-' + name }));
    return s;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today(plusDays) {
    var d = new Date();
    if (plusDays) d.setDate(d.getDate() + plusDays);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  var month = today().slice(0, 7);

  /* ---------- تفضيلات خاصة بهذا الجهاز ---------- */
  var PREFS = KEY + '-prefs';
  function prefs() {
    var p;
    try { p = JSON.parse(localStorage.getItem(PREFS)); } catch (e) { p = null; }
    p = p && typeof p === 'object' ? p : {};
    return {
      wa1: p.wa1 === true,
      hide: p.hide === true,
      secure: p.secure === true,
      autoUpdate: p.autoUpdate !== false,
      order: Array.isArray(p.order) ? p.order : [],
      off: Array.isArray(p.off) ? p.off : [],
      on: Array.isArray(p.on) ? p.on : [], // ودجتس مخفية افتراضياً أظهرها المستخدم
      smsSeen: Array.isArray(p.smsSeen) ? p.smsSeen : [],
      smsFrom: Array.isArray(p.smsFrom) ? p.smsFrom : null,
      color: ['green', 'blue', 'purple', 'gold', 'slate'].indexOf(p.color) !== -1 ? p.color : 'teal',
      theme: p.theme === 'light' || p.theme === 'dark' ? p.theme : 'auto',
      sort: ['name', 'recent', 'late'].indexOf(p.sort) !== -1 ? p.sort : 'amount',
      late: p.late > 0 && p.late <= 3650 ? Math.round(p.late) : 30,
      head: typeof p.head === 'string' ? p.head.slice(0, 120) : '',
      foot: typeof p.foot === 'string' ? p.foot.slice(0, 120) : '',
      address: typeof p.address === 'string' ? p.address.slice(0, 120) : '',
      phone: typeof p.phone === 'string' ? p.phone.slice(0, 40) : '',
      logo: typeof p.logo === 'string' && p.logo.indexOf('data:image/') === 0 && p.logo.length < 200000 ? p.logo : '',
      confirm: typeof p.confirm === 'string' ? p.confirm.slice(0, 1000) : '',
      showData: p.showData !== false,
      showDate: p.showDate === true,
      asc: p.asc !== false,
      notice: p.notice !== false,
      biz: p.biz === true,
      transfer: p.transfer !== false,
      totals: p.totals !== false,
      time: p.time !== false,
      words: p.words !== false,
      // المشاريع المثبّتة على هذا الجهاز فقط
      pins: Array.isArray(p.pins) ? p.pins : []
    };
  }
  function setPref(name, value) {
    var p = prefs();
    p[name] = value;
    try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch (e) { /* لا تخزين */ }
  }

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
      if (localStorage.getItem(KEY) !== lastRaw) { $('undo-import').hidden = true; load(); }
    } catch (e) { /* load يعرض التنبيه */ }
  }

  function save(next) {
    if (blocked) return 'الحفظ متوقف على هذا الجهاز (انظر التنبيه في الأعلى).';
    var stale = false;
    try { stale = !corrupt && localStorage.getItem(KEY) !== lastRaw; } catch (e) { /* يظهر خطأ الكتابة */ }
    if (stale) {
      sync();
      setTimeout(render, 0);
      return 'تغيّرت البيانات من نافذة ثانية. راجعها وأعد المحاولة.';
    }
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
    autoBackup();
    return '';
  }

  /* ---------- العرض ---------- */
  // مع «إخفاء المبالغ» نحجب الأرقام داخل النصوص أيضاً
  function masked(text) { return prefs().hide ? String(text).replace(/[0-9\u0660-\u0669][0-9\u0660-\u0669.,]*/g, '•••') : text; }
  function money(fils, cur) { return L.formatAmount(fils) + ' ' + L.CURRENCIES[cur || 'JOD']; }

  // خانة مبلغ معبأة من المحفوظ. مع «إخفاء المبالغ» تبقى فارغة، وتركها فارغة يعني إبقاء القيمة
  function fillAmount(input, fils) {
    var text = fils ? L.formatAmount(fils).replace(/,/g, '') : '';
    var hidden = !!text && prefs().hide;
    input.value = input.dataset.filled = hidden ? '' : text;
    input.dataset.kept = hidden ? text : '';
    if (input.dataset.ph === undefined) input.dataset.ph = input.placeholder;
    input.placeholder = hidden ? '•••' : input.dataset.ph;
  }
  function isKept(input) { return !!input.dataset.kept && !input.value.trim(); }
  function amountOf(input) { return isKept(input) ? input.dataset.kept : input.value; }
  // بعد ضغط زر العين: الخانة التي لم يلمسها المستخدم تُخفى أو تظهر
  function refill(input) {
    var text = input.dataset.kept || input.dataset.filled;
    if (text && input.value === input.dataset.filled) fillAmount(input, L.parseAmount(text));
  }

  // لون ثابت لدائرة الحرف الأول حسب الاسم
  function avatarClass(name) {
    var h = 0;
    Array.from(String(name)).forEach(function (ch) { h = (h * 31 + ch.codePointAt(0)) % 997; });
    return 'av' + (h % 6);
  }
  function setAvatar(node, name) {
    node.dataset.initial = Array.from(name)[0];
    node.classList.add(avatarClass(name));
  }
  function dayLabel(d) {
    if (d === today()) return 'اليوم';
    if (d === today(-1)) return 'أمس';
    return d;
  }
  // آخر حركة، كسطر معاينة تحت الاسم
  function listDay(d) {
    var label = dayLabel(d);
    if (label !== d) return label;
    var x = d.split('-');
    return +x[2] + '/' + +x[1] + (x[0] === today().slice(0, 4) ? '' : '/' + x[0]);
  }
  function lastNode(e) {
    var line = el('span', 'last');
    line.append(e.type === 'in' ? 'استلمت منه ' : 'حوّلت له ', num(e.amount), e.cur ? ' ' + L.CURRENCIES[e.cur] : '');
    return line;
  }

  function balancesNode(p) {
    var box = el('span', 'bals');
    L.currenciesOf(p).forEach(function (pair) { box.append(balanceNode(pair[1].balance, pair[0])); });
    return box;
  }

  // رصيد واحد للشخص: ديونه العامة ومشاريعه معاً
  function netBalances(net) {
    var box = el('span', 'bals'), keys = Object.keys(L.CURRENCIES).filter(function (k) { return net[k]; });
    if (!keys.length) box.append(balanceNode(0));
    keys.forEach(function (k) { box.append(balanceNode(net[k], k)); });
    return box;
  }
  function linkedOf(key) {
    return L.people(state).filter(function (x) { return x.key === key && x.members.length; })[0];
  }
  function totalBalances(p) {
    var linked = linkedOf(p.key);
    return linked ? netBalances(linked.net) : balancesNode(p);
  }

  function balanceNode(balance, cur) {
    var cls = balance > 0 ? 'owe-t' : balance < 0 ? 'owed-t' : 'zero-t';
    var span = el('span', 'bal ' + cls);
    if (balance === 0) {
      span.textContent = 'مسدد';
    } else {
      span.append(el('span', 'w', balance > 0 ? 'عليّ له ' : 'إلي عنده '), num(Math.abs(balance)));
    }
    if (cur && cur !== 'JOD') span.append(' ' + L.CURRENCIES[cur]);
    return span;
  }

  // اختيار خاص بهذا الجهاز: لا يدخل في المزامنة ولا النسخ
  function mainStat() {
    var v = '';
    try { v = localStorage.getItem(MAIN_STAT); } catch (e) { /* لا تخزين */ }
    return ['owed', 'iowe', 'net'].indexOf(v) !== -1 ? v : 'remaining';
  }
  $('main-stat').addEventListener('change', function () {
    try { localStorage.setItem(MAIN_STAT, $('main-stat').value); } catch (e) { /* لا تخزين */ }
    renderSummary();
  });

  var MONTH_NAMES = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
  function monthName(m) { return MONTH_NAMES[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }

  function renderSummary() {
    var m = L.monthSummary(state, month);
    var t = L.totals(state);
    // صفحة «الناس» تجمع الديون العامة والقوائم؛ الرئيسية تبقى على الديون العامة
    var lt = L.listTotals(state);
    var values = {
      'sum-salary': m.salary, 'sum-in': m.in, 'sum-out': m.out,
      'sum-iowe': t.iOwe + lt.iOwe, 'sum-owed': t.owedToMe + lt.owedToMe,
      'sum-net': t.owedToMe + lt.owedToMe - t.iOwe - lt.iOwe,
      'home-iowe': t.iOwe + lt.iOwe, 'home-owed': t.owedToMe + lt.owedToMe
    };
    var split = $('people-split');
    split.hidden = !(lt.iOwe || lt.owedToMe);
    var part = function (name, x) {
      var line = el('span', '', name + ': ');
      if (x.owedToMe) line.append('لي ', num(x.owedToMe));
      if (x.owedToMe && x.iOwe) line.append(' · ');
      if (x.iOwe) line.append('عليّ ', num(x.iOwe));
      line.hidden = !(x.owedToMe || x.iOwe);
      return line;
    };
    split.replaceChildren(part('ديون عامة', t), part('المشاريع', lt));
    var choice = mainStat();
    // المتاح للصرف = متبقي الشهر ناقص المتكررة المستحقة للدفع حتى آخره
    var now = today(), held = L.reserved(state, month, now), free = m.remaining - held;
    var main = { remaining: free, owed: t.owedToMe, iowe: t.iOwe, net: t.owedToMe - t.iOwe }[choice];
    values['sum-remaining'] = main;
    $('main-stat').value = choice;
    var hint = $('main-hint');
    if (choice !== 'remaining') hint.replaceChildren('دينار · من كل الأشهر' + (choice === 'net' ? ' · السالب يعني عليّ أكثر' : ''));
    else if (held) hint.replaceChildren('متبقي الشهر ', num(m.remaining), ' · محجوز للمتكررة ', num(held));
    else hint.replaceChildren(state.moves ? 'الراتب + الدخل + المستلم − المصاريف − المحوَّل' : 'الراتب + المستلم − المحوَّل، ' + (month === now.slice(0, 7) ? 'لهذا الشهر' : 'لشهر ' + monthName(month)));
    Object.keys(values).forEach(function (id) {
      $(id).replaceChildren(num(values[id]));
    });
    Object.keys(L.CURRENCIES).slice(1).forEach(function (cur) {
      var x = L.allTotals(state, cur);
      [['home-owed', x.owedToMe], ['home-iowe', x.iOwe]].forEach(function (pair) {
        if (!pair[1]) return;
        var line = el('small', 'fx');
        line.append(num(pair[1]), ' ' + L.CURRENCIES[cur]);
        $(pair[0]).append(line);
      });
    });
    $('sum-remaining').classList.toggle('neg', main < 0);
    var current = now.slice(0, 7) === month;
    var when = current ? 'هذا الشهر' : 'في ' + monthName(month);
    $('main-stat').querySelector('option[value=remaining]').textContent = 'المتاح للصرف ' + when;
    $('w-cats-title').textContent = 'أكثر الفئات صرفاً ' + when;
    $('hero-pace').hidden = !current || choice !== 'remaining';
    var days = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
    var left = days - +now.slice(8, 10) + 1;
    $('hero-bar').max = days;
    $('hero-bar').value = current ? days - left : 0;
    $('hero-days').textContent = left === 1 ? 'آخر يوم بالشهر' : 'باقي ' + left + (left === 2 ? ' يومين' : left <= 10 ? ' أيام' : ' يوماً');
    var per = $('hero-day');
    if (free > 0) per.replaceChildren('حوالي ', num(Math.floor(free / left)), ' باليوم');
    else per.replaceChildren();
  }

  var peopleFilter = 'all';
  // الموجب «له عليّ» في الديون العامة والقوائم معاً
  function sidesOf(net) {
    return Object.keys(net).map(function (cur) { return net[cur] < 0 ? 'owed' : net[cur] > 0 ? 'iowe' : ''; }).join(' ');
  }
  function netNode(p) {
    var node = el('p', 'net'), keys = Object.keys(p.net).filter(function (k) { return p.net[k]; });
    node.append('الصافي: ');
    if (!keys.length) node.append('مسدد');
    keys.forEach(function (k, i) {
      if (i) node.append(' · ');
      node.append(p.net[k] > 0 ? 'له ' : 'لي عنده ', num(Math.abs(p.net[k]), p.net[k] > 0 ? 'owe-t' : 'owed-t'), k === 'JOD' ? '' : ' ' + L.CURRENCIES[k]);
    });
    return node;
  }
  function renderPeople() {
    var list = L.personBalances(state);
    // من له سجل في القوائم: روابط تحت صفه، ومن لا ديون عامة له صف وحده
    var inLists = new Map();
    L.people(state).forEach(function (p) { if (p.members.length) inLists.set(p.key, p); });
    var listOnly = Array.from(inLists.values()).filter(function (p) { return !p.general; });
    var box = $('people');
    var options = $('people-list');
    box.replaceChildren();
    options.replaceChildren();
    if (!list.length && !listOnly.length) box.append(el('p', 'empty', 'لا يوجد أشخاص بعد.'));
    var pref = prefs(), days = {}, last = Object.create(null);
    list.forEach(function (p) { days[p.key] = L.overdueDays(state, p.key, today()); });
    var lastEntry = Object.create(null);
    state.entries.forEach(function (e) {
      var k = L.nameKey(e.person);
      if (!last[k] || e.date >= last[k]) { last[k] = e.date; lastEntry[k] = e; }
    });
    if (pref.sort === 'name') list.sort(function (a, b) { return a.person.localeCompare(b.person, 'ar'); });
    else if (pref.sort === 'recent') list.sort(function (a, b) { return last[a.key] < last[b.key] ? 1 : last[a.key] > last[b.key] ? -1 : 0; });
    else if (pref.sort === 'late') list.sort(function (a, b) { return days[b.key] - days[a.key]; });
    $('acc-sort').value = pref.sort;
    $('acc-sort').hidden = list.length < 2;
    var short = $('w-people');
    short.replaceChildren();
    list.forEach(function (p) {
      var row = el('button', 'person');
      row.type = 'button';
      row.dataset.person = p.person;
      setAvatar(row, p.person);
      var who = el('span', 'who');
      who.append(el('bdi', 'name', p.person), el('span', 'count', p.count === 1 ? 'حركة واحدة' : p.count === 2 ? 'حركتان' : p.count + (p.count <= 10 ? ' حركات' : ' حركة')));
      if (days[p.key] > pref.late) who.append(el('span', 'late', 'متأخر ' + days[p.key] + ' يوم'));
      var acc = L.accountFor(state, p.person);
      var jod = L.currenciesOf(p).filter(function (x) { return x[0] === 'JOD'; })[0];
      var bal = jod ? jod[1].balance : 0;
      if (acc && ((acc.capIn && bal > acc.capIn) || (acc.capOut && -bal > acc.capOut))) who.append(el('span', 'late', 'تجاوز السقف'));
      if (lastEntry[p.key]) who.append(lastNode(lastEntry[p.key]));
      var badge = el('span', 'badge', String(p.count));
      badge.setAttribute('aria-hidden', 'true');
      var info = el('span', 'side-col');
      info.append(el('small', 'when', lastEntry[p.key] ? listDay(last[p.key]) : ''), totalBalances(p));
      row.append(who, badge, info);
      row.addEventListener('click', function () { openAccount(p.key); });
      var contact = L.contactFor(state, p.person);
      var wa = el('button', 'wa' + (contact ? ' linked' : ''));
      wa.type = 'button';
      wa.append(icon('send'), 'ذكّره');
      wa.setAttribute('aria-label', 'واتساب ' + p.person + (contact ? ' (رقم مربوط)' : ' (بدون رقم)'));
      wa.addEventListener('click', function () { remind(p.key); });
      // الاتجاه من أول عملة عليها رصيد: لي = أقبض، عليّ = أسدّد
      var open = L.currenciesOf(p).filter(function (x) { return x[1].balance; })[0];
      var side = !open ? 'zero' : open[1].balance < 0 ? 'owed' : 'iowe';
      var pay = el('button', 'pay', side === 'owed' ? 'سجّل قبض' : side === 'iowe' ? 'سدّد' : 'حركة جديدة');
      pay.type = 'button';
      pay.setAttribute('aria-label', pay.textContent + ' ' + p.person);
      pay.addEventListener('click', function () {
        openQuick(p.person, side === 'owed' ? 'in' : side === 'iowe' ? 'out' : '', open && open[0]);
      });
      var plus = el('button', 'plus', '+');
      plus.type = 'button';
      plus.setAttribute('aria-label', 'إضافة مبلغ لـ' + p.person);
      plus.addEventListener('click', function () { openQuick(p.person, ''); });
      var wrap = el('div', 'person-row');
      wrap.dataset.key = p.key;
      wrap.dataset.group = acc && acc.group ? L.nameKey(acc.group) : '';
      wrap.dataset.side = L.currenciesOf(p).map(function (x) { return x[1].balance < 0 ? 'owed' : x[1].balance > 0 ? 'iowe' : ''; }).join(' ');
      var arrow = el('button', 'arrow ' + (bal > 0 ? 'owe-t' : bal < 0 ? 'owed-t' : 'zero-t'), bal > 0 ? '▲' : bal < 0 ? '▼' : '●');
      arrow.type = 'button';
      arrow.setAttribute('aria-label', 'خيارات ' + p.person);
      arrow.setAttribute('aria-expanded', 'false');
      arrow.addEventListener('click', function () { arrow.setAttribute('aria-expanded', String(wrap.classList.toggle('open'))); });
      wrap.append(row, wa, plus, pay, arrow);
      // كواتساب: الضغط المطوّل على المحادثة يُظهر خياراتها
      row.addEventListener('contextmenu', function (e) { e.preventDefault(); e.currentTarget.parentNode.querySelector('.arrow').click(); });
      var linked = inLists.get(p.key);
      if (linked) {
        var net = netNode(linked);
        wrap.dataset.side = sidesOf(linked.net);
        var split = el('small', 'split', 'ديون عامة: ');
        split.append(balancesNode(p), ' · ومن مشاريعه:');
        wrap.append(split, lists.memberLinks(linked), net);
      }
      box.append(wrap);
      var opt = el('option');
      opt.value = p.person;
      options.append(opt);
    });
    // الرئيسية: قائمة محادثات، الأحدث حركة أولاً
    var at = {};
    state.entries.forEach(function (e, i) { at[L.nameKey(e.person)] = Math.max(at[L.nameKey(e.person)] || 0, i); });
    list.slice().sort(function (a, b) {
      return last[a.key] < last[b.key] ? 1 : last[a.key] > last[b.key] ? -1 : at[b.key] - at[a.key];
    }).slice(0, 50).forEach(function (p) {
      var mini = el('button', 'person');
      mini.type = 'button';
      setAvatar(mini, p.person);
      var w = el('span', 'who');
      w.append(el('bdi', 'name', p.person), lastNode(lastEntry[p.key]));
      var side = el('span', 'side-col');
      side.append(el('small', 'when', dayLabel(last[p.key])), totalBalances(p));
      mini.append(w, side);
      mini.addEventListener('click', function () { openAccount(p.key); });
      short.append(mini);
    });
    if (!list.length && !listOnly.length) short.append(el('p', 'empty', 'لا يوجد أشخاص بعد. اضغط + لتسجّل أول مبلغ.'));
    listOnly.sort(function (a, b) { return a.person.localeCompare(b.person, 'ar'); }).forEach(function (p) {
      var row = el('button', 'person');
      row.type = 'button';
      row.dataset.person = p.person;
      setAvatar(row, p.person);
      var who = el('span', 'who');
      who.append(el('bdi', 'name', p.person), el('span', 'count', 'في المشاريع'));
      row.append(who);
      row.addEventListener('click', function () { lists.openMember(p.members[0].id); });
      var wrap = el('div', 'person-row list-only');
      var listAcc = L.accountFor(state, p.person);
      wrap.dataset.group = listAcc && listAcc.group ? L.nameKey(listAcc.group) : '';
      wrap.dataset.side = sidesOf(p.net);
      wrap.append(row, lists.memberLinks(p));
      if (p.members.length > 1) wrap.append(netNode(p));
      box.append(wrap);
      var opt = el('option');
      opt.value = p.person;
      options.append(opt);
      var mini = el('button', 'person');
      mini.type = 'button';
      setAvatar(mini, p.person);
      var w = el('span', 'who');
      w.append(el('bdi', 'name', p.person), el('span', 'last', 'في المشاريع'));
      var side = el('span', 'side-col');
      side.append(netBalances(p.net));
      mini.append(w, side);
      mini.addEventListener('click', function () { lists.openMember(p.members[0].id); });
      short.append(mini);
    });
    var foot = $('acc-totals');
    foot.replaceChildren();
    // الدينار ظاهر في البطاقتين؛ الأسطر هنا للعملات الأخرى
    Object.keys(L.CURRENCIES).slice(1).forEach(function (cur) {
      var general = L.totals(state, cur), lt = L.listTotals(state, cur);
      var inList = lt.iOwe || lt.owedToMe;
      if (L.usedCurrencies(state).indexOf(cur) === -1 && !inList) return;
      var t = { iOwe: general.iOwe + lt.iOwe, owedToMe: general.owedToMe + lt.owedToMe };
      var line = el('span', '');
      line.append(el('span', 'owe-t', 'عليّ: '), num(t.iOwe, 'owe-t'), ' · ', el('span', 'owed-t', 'لي: '), num(t.owedToMe, 'owed-t'), ' ' + L.CURRENCIES[cur]);
      if (inList) line.append(' (منها المشاريع: عليّ ', num(lt.iOwe), '، لي ', num(lt.owedToMe), ')');
      foot.append(line);
    });
    foot.hidden = !foot.childElementCount;
    $('first-hint').hidden = !!(list.length || listOnly.length);
    $('acc-search').hidden = list.length + listOnly.length < 6;
    renderGroupChips(list.length + listOnly.length);
    renderLibrary();
    fillGroups();
    filterAccounts();
  }

  function renderGroupChips(count) {
    var names = L.groupNames(state);
    if (groupSel && groupSel !== '-' && !groupOfSel()) groupSel = '';
    if (groupSel === '-' && !names.length) groupSel = '';
    var chips = names.length ? [['', 'كل الدفاتر']].concat(names.map(function (n) { return [L.nameKey(n), n]; }), [['-', 'بلا دفتر']]) : [];
    var nodes = chips.map(function (c) {
      var b = el('button', '', c[1]);
      b.type = 'button';
      b.dataset.group = c[0];
      b.setAttribute('aria-pressed', String(groupSel === c[0]));
      b.addEventListener('click', function () { groupSel = c[0]; renderGroupChips(count); filterAccounts(); });
      return b;
    });
    var add = el('button', 'add-group', '+ دفتر');
    add.type = 'button';
    add.addEventListener('click', function () { openGroup(''); });
    if (count) nodes.push(add);
    $('group-chips').replaceChildren.apply($('group-chips'), nodes);
    $('group-edit').hidden = !groupOfSel();
  }

  /* ---------- المكتبة: كل دفتر كتاب على رف ---------- */
  var PER_SHELF = 3, MIN_SHELVES = 4;
  function renderLibrary() {
    var people = L.people(state);
    var books = L.groupNames(state).map(function (name) { return { key: L.nameKey(name), name: name, edit: true }; });
    var rest = { key: '-', name: books.length ? 'بلا دفتر' : 'دفتر الديون' };
    var members = function (book) {
      return people.filter(function (p) {
        var a = L.accountFor(state, p.person), key = a && a.group ? L.nameKey(a.group) : '-';
        return key === book.key;
      });
    };
    if (members(rest).length) books.push(rest);
    var nodes = books.map(function (book) {
      var list = members(book), net = 0, hue = 0;
      list.forEach(function (p) { net += p.net.JOD || 0; });
      Array.from(book.key).forEach(function (ch) { hue = (hue * 31 + ch.charCodeAt(0)) % 6; });
      var wrap = el('div', 'book');
      var open = el('button', 'cover c' + (book.key === '-' ? 'x' : hue));
      open.type = 'button';
      var title = el('span', 'title');
      title.append(el('bdi', '', book.name));
      var foot = el('span', 'sum');
      if (net) foot.append(net > 0 ? 'عليك ' : 'لك ', num(Math.abs(net)));
      else foot.append(list.length ? 'مسدد' : 'فارغ');
      open.append(title, el('span', 'count', list.length === 1 ? 'حساب واحد' : list.length === 2 ? 'حسابان' : list.length + (list.length > 2 && list.length <= 10 ? ' حسابات' : ' حساب')), foot);
      open.addEventListener('click', function () {
        groupSel = book.key === '-' && !L.groupNames(state).length ? '' : book.key;
        selected = null;
        render();
        go('people');
      });
      wrap.append(open);
      if (book.edit) {
        var more = el('button', 'book-more', '⋮');
        more.type = 'button';
        more.setAttribute('aria-label', 'تعديل دفتر ' + book.name);
        more.addEventListener('click', function () { openGroup(book.name); });
        wrap.append(more);
      }
      return wrap;
    });
    var shelves = [];
    for (var i = 0; i < Math.max(MIN_SHELVES, Math.ceil(nodes.length / PER_SHELF)); i++) {
      var shelf = el('div', 'shelf');
      shelf.append.apply(shelf, nodes.slice(i * PER_SHELF, (i + 1) * PER_SHELF));
      shelves.push(shelf);
    }
    $('shelves').replaceChildren.apply($('shelves'), shelves);
  }
  $('book-add').addEventListener('click', function () { openGroup(''); });

  var editingGroup = '';
  function openGroup(name) {
    sync();
    editingGroup = name;
    $('gd-title').textContent = name ? 'تعديل الدفتر' : 'دفتر جديد';
    $('gd-name').value = name;
    $('gd-error').textContent = '';
    $('gd-delete').hidden = !name;
    $('gd-people').replaceChildren.apply($('gd-people'), L.personBalances(state).map(function (p) {
      var label = el('label', 'check'), box = el('input'), a = L.accountFor(state, p.person);
      box.type = 'checkbox';
      box.value = p.person;
      box.checked = !!name && !!a && !!a.group && L.nameKey(a.group) === L.nameKey(name);
      var text = el('span');
      text.append(el('bdi', '', p.person), a && a.group && !box.checked ? ' (' + a.group + ')' : '');
      label.append(box, text);
      return label;
    }));
    $('group-dialog').showModal();
    guard();
  }
  $('group-edit').addEventListener('click', function () { openGroup(groupOfSel()); });
  $('gd-cancel').addEventListener('click', function () { $('group-dialog').close(); });
  $('group-form').addEventListener('submit', function (e) {
    e.preventDefault();
    sync();
    var name = $('gd-name').value.trim();
    if (!name) { $('gd-error').textContent = 'اكتب اسم الدفتر.'; return; }
    var added = L.addGroup(editingGroup ? L.renameGroup(state, editingGroup, name).state : state, name);
    if (!added.ok) { $('gd-error').textContent = added.error; return; }
    var next = added.state;
    var picked = 0;
    Array.prototype.forEach.call($('gd-people').querySelectorAll('input'), function (box) {
      var a = L.accountFor(next, box.value), mine = a && a.group && L.nameKey(a.group) === L.nameKey(name);
      if (box.checked) picked++;
      if (box.checked !== !!mine) next = L.setAccount(next, box.value, { group: box.checked ? name : '' }).state;
    });
    var err = L.sameData(state, next) ? '' : save(next);
    if (err) { $('gd-error').textContent = err; return; }
    groupSel = L.nameKey(name);
    $('group-dialog').close();
    render();
    // مجموعة بلا أشخاص بعد: نفتح دين جديد وفيه اسمها
    if (!picked && !editingGroup && view !== 'library') { openQuick('', ''); $('q-group').value = name; groupTyped = true; }
  });
  $('gd-delete').addEventListener('click', function () {
    if (!confirm('حذف الدفتر «' + editingGroup + '»؟ الأشخاص وحساباتهم تبقى.')) return;
    sync();
    var err = save(L.renameGroup(state, editingGroup, '').state);
    if (err) { $('gd-error').textContent = err; return; }
    groupSel = '';
    $('group-dialog').close();
    render();
  });

  /* ---------- المجموعة والسقف من صفحة الحساب ---------- */
  $('acc-opts').addEventListener('click', function () {
    sync();
    var p = selectedPerson();
    if (!p) { render(); return; }
    var a = L.accountFor(state, p.person) || {};
    $('od-group').value = a.group || '';
    fillAmount($('od-capout'), a.capOut || 0);
    fillAmount($('od-capin'), a.capIn || 0);
    $('od-error').textContent = '';
    fillGroups();
    $('opts-dialog').showModal();
    guard();
  });
  $('od-cancel').addEventListener('click', function () { $('opts-dialog').close(); });
  $('opts-form').addEventListener('submit', function (e) {
    e.preventDefault();
    sync();
    var p = selectedPerson();
    if (!p) { $('opts-dialog').close(); render(); return; }
    var old = L.accountFor(state, p.person) || {}, change = { group: $('od-group').value };
    // مع «إخفاء المبالغ» الخانة الفارغة تعني إبقاء السقف
    [['capOut', 'od-capout'], ['capIn', 'od-capin']].forEach(function (f) {
      var value = $(f[1]).value;
      if (!(value === '' && old[f[0]] && prefs().hide)) change[f[0]] = value;
    });
    var res = L.setAccount(state, p.person, change);
    var err = !res.ok ? res.error : L.sameData(state, res.state) ? '' : save(res.state);
    if (err) { $('od-error').textContent = err; return; }
    $('opts-dialog').close();
    render();
  });

  function filterAccounts() {
    var q = $('acc-search').hidden ? '' : L.nameKey($('acc-search').value);
    Array.prototype.forEach.call($('people').querySelectorAll('.person-row'), function (row) {
      row.hidden = L.nameKey(row.querySelector('.name').textContent).indexOf(q) === -1 ||
        (peopleFilter !== 'all' && row.dataset.side.indexOf(peopleFilter) === -1) ||
        (groupSel === '-' ? !!row.dataset.group : !!groupSel && row.dataset.group !== groupSel);
    });
    renderPeopleBar();
  }

  /* ---------- إشعار بآخر مبلغ ---------- */
  function renderAfterSend(p) {
    $('after-send').hidden = !(prefs().notice && afterSend && afterSend.key === p.key && L.contactFor(state, p.person));
  }
  // من منظور المستلم: «عليك» ما حوّلته له
  function noticeText(p) {
    var a = afterSend, lines = [(a.type === 'out' ? 'عليك: ' : 'لك: ') + money(a.amount, a.cur) + ' بتاريخ ' + a.date];
    var balances = L.currenciesOf(p).filter(function (x) { return x[1].balance; }).map(function (x) {
      return (x[1].balance > 0 ? 'لك عندي ' : 'عليك لي ') + money(Math.abs(x[1].balance), x[0]);
    });
    lines.push('الرصيد الآن: ' + (balances.join('، ') || 'مسدد'));
    return lines.join('\n');
  }
  function sendNotice(channel) {
    sync();
    var p = afterSend && L.personBalances(state).filter(function (x) { return x.key === afterSend.key; })[0];
    var c = p && L.contactFor(state, p.person);
    if (!c) { render(); return; }
    var text = noticeText(p);
    if (channel === 'sms') {
      if (A && A.sendSms) A.sendSms(c.phone, text);
      else window.open('sms:+' + c.phone + '?body=' + encodeURIComponent(text), '_self');
    } else if (A && A.openChat) A.openChat(c.phone, c.app, text);
    else window.open('https://wa.me/' + c.phone + '?text=' + encodeURIComponent(text), '_blank', 'noopener');
  }
  // رسالة النجاح تختفي وحدها؛ رسالة الخطأ تبقى
  var msgTimer = 0;
  new MutationObserver(function () {
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { if (!$('acc-msg').classList.contains('error')) $('acc-msg').textContent = ''; }, 5000);
  }).observe($('acc-msg'), { childList: true });
  $('after-wa').addEventListener('click', function () { sendNotice('wa'); });
  $('after-sms').addEventListener('click', function () { sendNotice('sms'); });

  // مجموع الديون العامة للصفوف الظاهرة
  function renderPeopleBar() {
    var shown = new Set(Array.prototype.filter.call($('people').querySelectorAll('.person-row'), function (r) { return !r.hidden && r.dataset.key; })
      .map(function (r) { return r.dataset.key; }));
    var sums = {};
    L.personBalances(state).forEach(function (p) {
      if (!shown.has(p.key)) return;
      L.currenciesOf(p).forEach(function (x) {
        var s = sums[x[0]] || (sums[x[0]] = { owe: 0, owed: 0 });
        if (x[1].balance > 0) s.owe += x[1].balance; else s.owed -= x[1].balance;
      });
    });
    var bar = $('people-bar');
    bar.replaceChildren.apply(bar, Object.keys(sums).map(function (cur) {
      var line = el('span', 'line');
      line.append(el('span', 'owe-t', 'عليّ: '), num(sums[cur].owe, 'owe-t'), ' · ', el('span', 'owed-t', 'لي: '), num(sums[cur].owed, 'owed-t'), ' ' + L.CURRENCIES[cur]);
      return line;
    }));
    // عند عرض الكل البطاقات تحت القائمة تكفي؛ الشريط للمجموع المفلتر فقط
    bar.hidden = !shown.size || shown.size === $('people').querySelectorAll('.person-row[data-key]').length;
  }

  function renderPersonView() {
    var p = selected && L.personBalances(state).filter(function (x) { return x.key === selected; })[0];
    if (!p) selected = null;
    $('person-view').hidden = !p;
    if (!p) return null;
    var totalsLine = el('div', 'meta sumline');
    L.currenciesOf(p).forEach(function (pair) {
      var line = el('div', '');
      line.append('استلمت ', num(pair[1].in), ' · حوّلت ', num(pair[1].out), ' ' + L.CURRENCIES[pair[0]]);
      totalsLine.append(line);
    });
    var face = el('span', 'face', Array.from(p.person)[0]);
    face.classList.add(avatarClass(p.person));
    face.setAttribute('aria-hidden', 'true');
    $('person-summary').replaceChildren(face, el('bdi', 'name', p.person), totalBalances(p), totalsLine);
    renderAfterSend(p);
    var account = L.accountFor(state, p.person);
    if (account) {
      var about = el('div', 'meta');
      if (account.group) about.append('الدفتر: ', el('bdi', '', account.group), ' ');
      if (account.capOut) about.append('· سقف عليه ', num(account.capOut), ' ');
      if (account.capIn) about.append('· سقف له ', num(account.capIn));
      $('person-summary').append(about);
    }
    var linked = linkedOf(p.key);
    if (linked) $('person-summary').append(lists.memberLinks(linked), netNode(linked));
    renderAccActions(p);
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
    // الرصيد بعد كل حركة، من الأقدم للأحدث ولكل عملة وحدها
    var running = {}, after = {};
    if (p) rows.slice().reverse().forEach(function (e) {
      var cur = e.cur || 'JOD';
      running[cur] = (running[cur] || 0) + (e.type === 'in' ? e.amount : -e.amount);
      after[e.id] = running[cur];
    });
    renderAccFoot(p);
    $('entries-title').textContent = p ? 'كل حركات الشخص' : q ? 'نتائج البحث (كل الأشهر)' : 'حركات الشهر';
    // شاشة الحساب: الاسم في الأعلى، فلا نكرره ولا نعرض البحث
    $('entries').closest('section').classList.toggle('account', !!p);
    document.body.toggleAttribute('data-account', !!p);
    if (view === 'entries') markTab('entries');
    box.replaceChildren();
    if (!rows.length) {
      box.append(el('p', 'empty', q ? 'لا توجد نتائج.' : 'لا توجد حركات في هذا الشهر.'));
    }
    if (p && rows.length) {
      var head = el('div', 'entry-head');
      ['التاريخ', 'المبلغ', 'التفاصيل', 'الرصيد'].forEach(function (t) { head.append(el('span', '', t)); });
      box.append(head);
    }
    var listKey = [month, q, p && p.key].join('|');
    if (listKey !== rowsKey) { rowsKey = listKey; shownRows = PAGE_ROWS; }
    var visible = rows.slice(0, shownRows);
    visible.forEach(function (e, i) {
      var row = el('div', 'entry' + (e.id === editingId ? ' editing' : ''));
      row.dataset.id = e.id;
      var top = el('div', 'top');
      var amount = num(e.amount, 'amt ' + (e.type === 'in' ? 'owe-t' : 'owed-t'));
      var side = el('span', 'side ' + (e.type === 'in' ? 'owe-t' : 'owed-t'), e.type === 'in' ? '▲ له' : '▼ عليه');
      var sum = el('span', 'sum');
      sum.append(amount, e.cur ? ' ' + L.CURRENCIES[e.cur] + ' ' : ' ', side);
      top.append(el('bdi', 'name', e.person), sum);
      var meta = el('div', 'meta');
      var date = el('bdi', '', e.date);
      date.dir = 'ltr';
      var day = el('span', 'd');
      day.append(' · ', date);
      meta.append(e.type === 'in' ? 'استلمت منه' : 'حوّلت له', day);
      var time = entryTime(e);
      if (time) meta.append(' · ', ltr(time));
      row.append(top, meta);
      if (e.note) {
        var note = el('div', 'note', e.note);
        note.dir = 'auto';
        row.append(note);
      }
      if (p) {
        var bal = el('div', 'running');
        bal.append(el('span', 'sr', 'الرصيد بعدها: '), balanceNode(after[e.id], e.cur));
        row.append(bal);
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
      if (p) row.classList.add(e.type === 'in' ? 'got' : 'gave');
      else setAvatar(row, e.person);
      box.append(row);
      if (p && (i === visible.length - 1 || visible[i + 1].date !== e.date)) box.append(el('div', 'day-sep', dayLabel(e.date)));
    });
    if (rows.length > shownRows) {
      var more = el('button', 'btn ghost more', 'عرض المزيد (' + (rows.length - shownRows) + ')');
      more.type = 'button';
      more.addEventListener('click', function () { shownRows += PAGE_ROWS; renderEntries(); });
      box.append(more);
    }
  }

  function render() {
    renderReports();
    renderSummary();
    renderPeople();
    renderEntries();
    renderHints();
    renderWa();
    renderAuto();
    renderRecurring();
    renderBackupKey();
    book.render();
    lists.render();
    var last = '', copies = 0;
    try { last = localStorage.getItem(LAST_BACKUP); copies = damagedCopies().length; } catch (e) { /* لا تخزين */ }
    $('last-backup').textContent = last ? 'آخر نسخة احتياطية: ' + last : 'لم تحفظ نسخة احتياطية بعد.';
    $('damaged-download').hidden = !copies;
  }

  function preview(inputId, outId) {
    var raw = $(inputId).value;
    var f = L.parseAmount(raw);
    $(outId).textContent = f ? '= ' + money(f, inputId === 'f-amount' ? $('f-cur').value : 'JOD') : '';
  }

  function renderHints() {
    $('f-amount-label').textContent = 'المبلغ بال' + L.CURRENCIES[$('f-cur').value || 'JOD'];
    preview('f-amount', 'f-preview');
    preview('salary-input', 'salary-preview');
    phonePreview('f-phone', 'f-phone-preview', L.normalizeName($('f-person').value));
    var key = L.nameKey($('f-person').value);
    var p = key && L.personBalances(state).filter(function (x) { return x.key === key; })[0];
    $('f-balance').replaceChildren();
    if (p) $('f-balance').append('رصيده الحالي (', el('bdi', '', p.person), '): ', balancesNode(p));
    var c = key && L.contactFor(state, $('f-person').value);
    if (c) $('f-balance').append(p ? ' · ' : '', 'مربوط بواتساب ', ltr('+' + c.phone), ' (', el('bdi', '', c.name), ')');
  }

  // يُستدعى عند تغيير الشهر أو البيانات كلها، حتى لا نمسح ما يكتبه المستخدم
  function resetSalaryForm() {
    var own = Object.prototype.hasOwnProperty.call(state.salaries, month);
    var salary = L.salaryFor(state, month);
    salaryDirty = false;
    $('salary-default').checked = !own;
    fillAmount($('salary-input'), salary);
    $('salary-msg').textContent = '';
    $('salary-msg').classList.remove('error');
  }

  /* ---------- النسخ التلقائي (أندرويد) ---------- */
  var AUTO_LAST = KEY + '-auto-last';   // وقت آخر نسخ ناجح
  var AUTO_FAIL = KEY + '-auto-fail';

  function autoName() { return A && A.autoBackupName ? A.autoBackupName() : ''; }

  // لا نكتب سجلاً فارغاً فوق نسخة سابقة (مثلاً بعد ضياع بيانات التطبيق)
  function autoHeld() {
    try { return !!localStorage.getItem(AUTO_HOLD); } catch (e) { return false; }
  }
  // ملف النسخة يبقى على حاله إلى أن يقرر المستخدم
  function holdAuto() {
    if (!autoName()) return;
    try { localStorage.setItem(AUTO_HOLD, '1'); } catch (e) { /* لا تخزين */ }
  }
  function releaseAuto() {
    try { localStorage.removeItem(AUTO_HOLD); } catch (e) { /* لا تخزين */ }
  }

  function autoBackup() {
    if (blocked || !autoName() || autoHeld()) return;
    if (!state.entries.length && !state.contacts && !state.recurring && !state.cats && !state.moves && !state.members && !state.dues && !state.accounts && !state.groups && !Object.keys(state.salaries).length && !Object.keys(state.salaryFrom).length) return;
    var n = ++autoSeq, text = L.serialize(state);
    if (!backupKey()) { A.autoBackupWrite(text); return; }
    // التشفير غير فوري: لا نكتب إلا أحدث نسخة
    seal(text).then(function (sealed) {
      if (n === autoSeq && !autoHeld()) A.autoBackupWrite(sealed);
    }, function () { window.onAutoBackup(false); });
  }

  function renderAuto() {
    var box = $('auto-box');
    if (!A || !A.autoBackupName) return;
    box.hidden = false;
    var name = autoName(), last = '', failed = false;
    try { last = localStorage.getItem(AUTO_LAST); failed = !!localStorage.getItem(AUTO_FAIL); } catch (e) { /* لا تخزين */ }
    $('auto-on').checked = !!name;
    var held = !!name && autoHeld();
    $('auto-warn').hidden = !(name && (failed || held));
    $('auto-hold').hidden = !held;
    $('auto-flag').hidden = !(name && (failed || held));
    $('auto-flag').textContent = held ? '⚠ النسخ التلقائي متوقف — اضغط للتفاصيل' : '⚠ فشل النسخ التلقائي — اضغط للتفاصيل';
    $('auto-status').textContent = !name ? '' : failed
      ? '⚠ آخر نسخ تلقائي فشل. ألغِ التفعيل ثم فعّله واختر المكان من جديد.'
      : 'الملف: ' + name + (last ? ' — آخر نسخ: ' + last : '');
    $('auto-status').classList.toggle('owe-t', !!(name && failed));
  }

  window.onAutoBackupPicked = function () {
    try { localStorage.removeItem(AUTO_LAST); localStorage.removeItem(AUTO_FAIL); } catch (e) { /* لا تخزين */ }
    releaseAuto(); // ملف جديد اختاره المستخدم بنفسه
    sync();
    autoBackup();
    renderAuto();
  };
  window.onAutoBackup = function (ok) {
    try {
      if (ok) {
        var d = new Date();
        localStorage.setItem(AUTO_LAST, today() + ' \u2066' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + '\u2069');
        localStorage.setItem(LAST_BACKUP, today());
        localStorage.removeItem(AUTO_FAIL);
      } else localStorage.setItem(AUTO_FAIL, '1');
    } catch (e) { /* لا تخزين */ }
    renderAuto();
  };
  $('auto-flag').addEventListener('click', function () { go('backup'); });
  $('auto-resume').addEventListener('click', function () {
    if (!confirm('سيُكتب ملف النسخة التلقائية بالبيانات الحالية (' + state.entries.length + ' حركة). متابعة؟')) return;
    releaseAuto();
    autoBackup();
    renderAuto();
  });
  $('auto-on').addEventListener('change', function () {
    var want = $('auto-on').checked;
    if (want) A.autoBackupPick();
    else { A.autoBackupStop(); releaseAuto(); }
    renderAuto(); // تبقى الخانة بدون علامة حتى يختار المكان
  });

  /* ---------- حول التطبيق ---------- */
  var VERSION = +'__VERSION_CODE__';
  var SITE = 'https://qs710.github.io/expenses/debts/';
  $('about-version').textContent = '1.' + VERSION;
  var UPDATE_AT = KEY + '-update-at';
  var canInstall = !!(A && A.installUpdate);

  function latestCode() {
    return fetch(SITE + 'version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (latest) {
      var code = latest && latest.code;
      if (!Number.isInteger(code) || code < 1 || code > 100000) throw new Error('bad');
      return code;
    });
  }
  function updateSay(text, isError) {
    $('update-msg').textContent = text;
    $('update-msg').classList.toggle('error', !!isError);
  }
  function offerUpdate(code) {
    var get = $('update-get');
    updateSay('يوجد إصدار أحدث: 1.' + code + (canInstall ? '. بياناتك تبقى كما هي.' : A ? '. نزّله وثبّته فوق الحالي بدون حذف التطبيق.' : '. أعد تحميل الصفحة.'));
    $('update-install').hidden = !canInstall;
    get.hidden = canInstall;
    get.textContent = A ? 'تنزيل التحديث' : 'إعادة التحميل';
    get.href = A ? SITE + 'debts.apk' : location.pathname;
    $('update-flag').textContent = '⬆ يوجد إصدار 1.' + code + ' — اضغط للتحديث';
    $('update-flag').hidden = false;
  }
  $('update-check').addEventListener('click', function () {
    var button = $('update-check');
    button.disabled = true;
    $('update-get').hidden = $('update-install').hidden = true;
    updateSay('جارٍ البحث…');
    latestCode().then(function (code) {
      if (code <= VERSION) { updateSay('عندك أحدث إصدار.'); $('update-flag').hidden = true; }
      else offerUpdate(code);
    }).catch(function () {
      updateSay('تعذّر البحث. تأكد من الإنترنت وحاول مرة ثانية.', true);
    }).then(function () { button.disabled = false; });
  });
  $('update-install').addEventListener('click', function () {
    $('update-install').disabled = true;
    updateSay('جارٍ التنزيل…');
    A.installUpdate();
  });
  window.onUpdate = function (state, percent) {
    $('update-install').disabled = state === 'downloading';
    if (state === 'downloading') updateSay('جارٍ التنزيل… ' + percent + '%');
    else if (state === 'ready') updateSay('اضغط «تحديث» أو «تثبيت» في نافذة أندرويد.');
    else if (state === 'permission') updateSay('فعّل «السماح من هذا المصدر» ثم ارجع واضغط «تحديث الآن» مرة ثانية.');
    else updateSay(state === 'bad' ? 'الملف المنزَّل ليس تحديثاً صالحاً، لم يُثبَّت.' : 'تعذّر التنزيل. تأكد من الإنترنت وحاول مرة ثانية.', true);
  };
  $('update-flag').addEventListener('click', function () { go('about'); });
  // نافذة تطلب التحديث: تنتظر فتح القفل وإغلاق أي نافذة أخرى. «لاحقاً» يؤجلها لحين فتح التطبيق من جديد
  var updateLater = 0;
  function askUpdate(code) {
    if (code === updateLater || $('update-dialog').open) return;
    if ((window.Lock && window.Lock.locked()) || document.querySelector('dialog[open]')) { setTimeout(function () { askUpdate(code); }, 1000); return; }
    $('up-text').textContent = 'يوجد إصدار جديد 1.' + code + '. حدّث الآن، وبياناتك تبقى كما هي.';
    $('update-dialog').dataset.code = code;
    $('update-dialog').showModal();
  }
  $('up-later').addEventListener('click', function () { $('update-dialog').close(); });
  $('update-dialog').addEventListener('close', function () { updateLater = +$('update-dialog').dataset.code; });
  $('up-now').addEventListener('click', function () {
    $('update-dialog').close();
    go('about');
    $('update-install').click();
  });
  // داخل تطبيق أندرويد: فحص هادئ عند فتح التطبيق (مرة في الساعة على الأكثر)، ويمكن إيقافه من الإعدادات
  function autoCheckUpdate() {
    $('pref-update-row').hidden = !canInstall;
    if (!canInstall || !prefs().autoUpdate) return;
    var last = 0;
    try { last = +localStorage.getItem(UPDATE_AT) || 0; } catch (e) { /* لا تخزين */ }
    if (last > Date.now() - 3600000 && last <= Date.now()) return;
    latestCode().then(function (code) {
      // لا نسجّل الفحص إذا وُجد تحديث، حتى يبقى التنبيه في المرة القادمة
      if (code > VERSION) { offerUpdate(code); askUpdate(code); }
      else try { localStorage.setItem(UPDATE_AT, String(Date.now())); } catch (e) { /* لا تخزين */ }
    }).catch(function () { /* بدون إنترنت: نحاول لاحقاً */ });
  }
  $('pref-update').addEventListener('change', function () { setPref('autoUpdate', $('pref-update').checked); });

  /* ---------- الحركات ---------- */
  // التاريخ الافتراضي داخل الشهر المعروض، لإدخال حركات قديمة بدون أخطاء
  function defaultDate() {
    return today().slice(0, 7) === month ? today() : month + '-01';
  }

  var dateTouched = false; // اختار المستخدم تاريخاً بنفسه
  var seenToday = today();
  var salaryDirty = false; // راتب مكتوب لم يُحفظ

  function dateWarning() {
    var v = $('f-date').value;
    $('f-date-warn').hidden = !v || v.slice(0, 7) === today().slice(0, 7);
  }

  // التطبيق قد يبقى مفتوحاً أياماً: الشهر المعروض يتبع اليوم إن كان هو الشهر الحالي.
  // أثناء التعديل لا نلمس شيئاً ولا نسجّل أننا رأينا اليوم الجديد، فنعالجه بعد الخروج من التعديل.
  function refreshToday() {
    var now = today();
    if (editingId) { dateWarning(); return; }
    if (now === seenToday) return;
    var wasCurrent = month === seenToday.slice(0, 7);
    seenToday = now;
    if (wasCurrent && month !== now.slice(0, 7)) {
      var typed = salaryDirty ? $('salary-input').value : null;
      month = now.slice(0, 7);
      $('month').value = month;
      selected = null;
      resetSalaryForm();
      if (typed !== null) {
        $('salary-input').value = typed;
        salaryDirty = true;
        $('salary-msg').textContent = 'تغيّر الشهر إلى ' + month + '. راجع ثم احفظ.';
      }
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
    fillAmount($('f-amount'), 0);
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
    backTo = view === 'entries' ? selected : null;
    editingId = id;
    editingSnapshot = JSON.stringify(e);
    // رقم كُتب أو اختير لشخص آخر لا يُربط بصاحب هذه الحوالة
    $('f-phone').value = '';
    picked = null;
    $('edit-note').textContent = 'أنت تعدّل حوالة ' + e.person + ' بقيمة ' + masked(money(e.amount, e.cur)) + '. للإضافة اضغط إلغاء أولاً.';
    $('edit-note').hidden = false;
    $('form-card').classList.add('editing');
    $('form-ok').textContent = '';
    $('f-type').value = e.type;
    $('f-person').value = e.person;
    fillAmount($('f-amount'), e.amount);
    $('f-date').value = e.date;
    $('f-cur').value = e.cur || 'JOD';
    dateWarning();
    $('f-note').value = e.note || '';
    $('form-title').textContent = 'تعديل الحوالة';
    $('f-submit').textContent = 'حفظ التعديل';
    $('f-cancel').hidden = false;
    $('form-error').textContent = '';
    renderEntries();
    renderHints();
    go('form');
    $('form-card').scrollIntoView();
  }

  function remove(id) {
    sync();
    var e = find(id);
    if (!e) { render(); return; }
    if (!confirm('حذف حوالة (' + (e.type === 'in' ? 'استلمت من ' : 'حوّلت إلى ') + e.person + ') بقيمة ' + money(e.amount, e.cur) + ' بتاريخ ' + e.date + '؟')) return;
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
  function confirmThousands(raw, cur) {
    var f = L.parseAmount(raw);
    var d = '[0-9\u0660-\u0669\u06F0-\u06F9]';
    if (!f || !new RegExp('[,\u066C]' + d + '{3}(?!' + d + ')').test(raw) || f < 1000000) return true;
    return confirm('المبلغ ' + money(f, cur) + ' (الفاصلة للآلاف). صحيح؟');
  }

  $('entry-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var shownDate = $('f-date').value;
    refreshToday();
    // لا نحفظ بتاريخ لم يره المستخدم
    if ($('f-date').value !== shownDate) {
      $('form-ok').textContent = '';
      $('form-error').textContent = 'تغيّر اليوم فتغيّر التاريخ. راجعه ثم اضغط مرة ثانية.';
      return;
    }
    // ضغطة مزدوجة بعد إضافة ناجحة
    if (!$('f-person').value && !$('f-amount').value && Date.now() - lastAdd < 1000) return;
    sync();
    $('form-ok').textContent = '';
    var fields = {
      type: $('f-type').value,
      person: $('f-person').value,
      amount: amountOf($('f-amount')),
      date: $('f-date').value,
      note: $('f-note').value,
      cur: $('f-cur').value
    };
    if (editingId) {
      var current = find(editingId);
      if (!current) {
        resetForm();
        render();
        $('form-error').textContent = 'هذه الحوالة حُذفت من نافذة أو جهاز آخر.';
        return;
      }
      if (JSON.stringify(current) !== editingSnapshot) {
        editingSnapshot = JSON.stringify(current);
        render();
        $('form-error').textContent = 'هذه الحوالة تغيّرت من نافذة أو جهاز آخر (صارت ' + L.formatAmount(current.amount) +
          '). اضغط حفظ مرة ثانية ليُحفظ تعديلك فوقها.';
        return;
      }
    }
    var wasEdit = !!editingId;
    var res = wasEdit ? L.updateEntry(state, editingId, fields) : L.addEntry(state, fields);
    if (!res.ok) { $('form-error').textContent = res.error; return; }
    var far = today(31);
    if ((fields.date > far || fields.date < '2000-01-01') &&
        !confirm('التاريخ ' + fields.date + ' غير معتاد. متأكد؟')) return;
    if (!confirmThousands(fields.amount, fields.cur)) return;
    if (!confirmPerson(fields.person)) return;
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
    refreshToday();
    lastAdd = Date.now();
    $('form-ok').textContent = (wasEdit ? 'تم حفظ التعديل: ' : 'تمت الإضافة: ') +
      (fields.type === 'in' ? 'استلمت من ' : 'حوّلت إلى ') + L.normalizeName(fields.person) + ' ' +
      masked(money(L.parseAmount(fields.amount), fields.cur)) + ' بتاريخ \u2066' + fields.date.replace(/-/g, '\u2011') + '\u2069' +
      (linked.saved ? ' — ورُبط رقم واتساب' : '');
    var back = wasEdit && backTo;
    var done = $('form-ok').textContent;
    render();
    if (back) {
      openAccount(L.nameKey(fields.person), true);
      $('acc-msg').textContent = done;
      $('acc-msg').classList.remove('error');
    }
  });

  $('f-cur').addEventListener('change', renderHints);
  $('f-cancel').addEventListener('click', function () {
    var back = backTo;
    resetForm(); refreshToday(); render();
    if (back) openAccount(back);
  });
  $('filter').addEventListener('input', function () { selected = null; renderEntries(); });
  $('person-clear').addEventListener('click', function () { selected = null; renderEntries(); go('people'); });
  $('acc-search').addEventListener('input', filterAccounts);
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

  /* ---------- شاشة الحساب ---------- */
  // وقت الإضافة محفوظ في معرّف الحركة
  function entryTime(e) {
    if (!prefs().time) return '';
    var ms = /^[0-9a-z]{8}-/.test(e.id) ? parseInt(e.id.split('-')[0], 36) : 0;
    if (!(ms > 1.6e12 && ms < 4e12)) return '';
    var d = new Date(ms);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function renderAccFoot(p) {
    var foot = $('acc-foot');
    foot.replaceChildren();
    foot.hidden = !p;
    $('acc-bar').hidden = !p;
    if (!p) return;
    $('acc-bar-sum').replaceChildren(balancesNode(p));
    L.currenciesOf(p).forEach(function (pair) {
      var line = el('span', '');
      line.className = 'line';
      var unit = pair[0] === 'JOD' ? '' : ' (' + L.CURRENCIES[pair[0]] + ')';
      [['أعطيته', pair[1].out, 'owed-t'], ['أخذت منه', pair[1].in, 'owe-t']].forEach(function (x) {
        var cell = el('span', 'cell');
        cell.append(el('small', '', x[0] + unit), num(x[1], x[2]));
        line.append(cell);
      });
      foot.append(line);
    });
  }

  function setLink(id, url) {
    if (url) $(id).href = url;
    else $(id).removeAttribute('href');
    $(id).hidden = !url;
  }

  function renderAccActions(p) {
    var c = L.contactFor(state, p.person);
    var statement = X.statement(state, p.key, { asOf: today() });
    var text = X.statementText(statement);
    setLink('acc-call', c && 'tel:+' + c.phone);
    setLink('acc-sms', c && 'sms:+' + c.phone + '?body=' + encodeURIComponent(text.replace(/\p{Surrogate}/gu, '')));
    var url = c && C.chatUrl(c.phone, c.app, confirmText(statement).replace(/\p{Surrogate}/gu, ''), android);
    setLink('acc-confirm', url);
    $('acc-confirm').target = android ? '_self' : '_blank';
    var owing = L.currenciesOf(p).some(function (x) { return x[1].balance; });
    $('acc-close').hidden = $('acc-transfer').hidden = !owing;
  }

  function selectedPerson() {
    return selected && L.personBalances(state).filter(function (x) { return x.key === selected; })[0];
  }

  function balanceText(p) {
    return L.currenciesOf(p).filter(function (x) { return x[1].balance; }).map(function (x) {
      return (x[1].balance > 0 ? 'عليّ له ' : 'إلي عنده ') + money(Math.abs(x[1].balance), x[0]);
    }).join('، ');
  }

  function settleAccount(transfer) {
    sync();
    var p = selectedPerson();
    if (!p) { render(); return; }
    var msg = $('acc-msg');
    msg.textContent = '';
    msg.classList.remove('error');
    if (!transfer) { settleWith(p, false); return; }
    ask('اسم الحساب الذي يُنقل إليه رصيد «' + p.person + '» (' + balanceText(p) + '):', '', function (name) {
      sync();
      var now = selectedPerson();
      if (!now || now.key !== p.key) { render(); return; }
      var to = L.normalizeName(name);
      if (L.nameKey(to) && L.nameKey(to) !== p.key && !confirmPerson(to, 'acc-msg')) { msg.classList.add('error'); return; }
      settleWith(now, true, to);
    });
  }

  // سؤال بنص حر داخل الصفحة (لا prompt): يُغلقه القفل وزر الرجوع، والإغلاق لا يغيّر شيئاً
  var answer = null;
  function ask(text, value, done) {
    answer = done;
    $('ask-title').textContent = text;
    $('ask-input').value = value;
    $('ask-dialog').showModal();
    guard();
    $('ask-input').focus();
  }
  $('ask-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var done = answer;
    answer = null;
    $('ask-dialog').close();
    if (done) done($('ask-input').value);
  });
  $('ask-cancel').addEventListener('click', function () { $('ask-dialog').close(); });
  $('ask-dialog').addEventListener('close', function () { if (!$('ask-dialog').open) answer = null; });

  function settleWith(p, transfer, to) {
    var msg = $('acc-msg');
    if (!confirm((transfer ? 'نقل رصيد «' + p.person + '» (' + balanceText(p) + ') إلى حساب «' + to + '»؟'
      : 'إغلاق رصيد «' + p.person + '» (' + balanceText(p) + ')؟') +
      '\nتُسجَّل حوالة تسوية بتاريخ اليوم وتدخل في حساب هذا الشهر.')) return;
    sync();
    var res = L.settle(state, p.person, today(), transfer ? to : undefined);
    var err = res.ok ? save(res.state) : res.error;
    render();
    msg.textContent = err || (transfer ? 'تم تحويل الرصيد إلى «' + to + '».' : 'تم إغلاق الرصيد.');
    msg.classList.toggle('error', !!err);
  }

  /* ---------- الدين من شاشة الإضافة: له / عليه ---------- */
  function openQuick(person, side, cur) {
    sync();
    book.add('debt', { person: person || '', side: side, cur: cur });
    guard();
  }

  /* ---------- المجموعات ---------- */
  var groupSel = '';        // '' الكل، ‏'-' بلا مجموعة، وإلا مفتاح اسم المجموعة
  var groupTyped = false;   // كتب المستخدم المجموعة بنفسه فلا نبدلها
  var afterSend = null;     // آخر دين سُجل، لعرض إرساله
  function groupOfSel() {
    return L.groupNames(state).filter(function (n) { return L.nameKey(n) === groupSel; })[0] || '';
  }
  function fillGroups() {
    $('group-list').replaceChildren.apply($('group-list'), L.groupNames(state).map(function (n) { var o = el('option'); o.value = n; return o; }));
  }
  function showDebtGroup() {
    if (groupTyped) return;
    var a = L.accountFor(state, $('q-person').value);
    $('q-group').value = a && a.group ? a.group : view === 'people' ? groupOfSel() : '';
  }
  $('q-group').addEventListener('input', function () { groupTyped = !!$('q-group').value; });

  // جهة الاتصال المختارة في شاشة الدين: تُربط بالاسم عند الحفظ
  var debtPicked = null;
  function showDebtLink() {
    var name = $('q-person').value;
    if (!name) debtPicked = null;
    var saved = L.contactFor(state, name);
    var phone = debtPicked ? debtPicked.phone : saved && saved.phone;
    var line = $('q-linked');
    line.replaceChildren();
    if (phone) line.append(debtPicked ? 'سيُربط بواتساب ' : 'مربوط بواتساب ', ltr('+' + phone));
    showDebtGroup();
  }

  function quickAdd(type) {
    if (!$('move-dialog').open) return;
    sync();
    var error = $('mv-error');
    var fields = {
      type: type, person: $('q-person').value, amount: book.amountValue(),
      date: $('mv-date').value, note: $('mv-note').value, cur: $('mv-cur').value
    };
    var res = L.addEntry(state, fields);
    if (!res.ok) { error.textContent = res.error; return; }
    if ((fields.date > today(31) || fields.date < '2000-01-01') && !confirm('التاريخ ' + fields.date + ' غير معتاد. متأكد؟')) return;
    if (!confirmThousands(fields.amount, fields.cur)) return;
    if (!confirmPerson(fields.person, 'mv-error')) return;
    var amount = L.parseAmount(fields.amount);
    var over = fields.cur === 'JOD' && L.overCap(state, fields.person, type, amount);
    if (over && !confirm('«' + L.normalizeName(fields.person) + '» يتجاوز سقف الحساب (' + masked(money(over.cap)) + '): الرصيد سيصير ' + masked(money(Math.abs(over.balance))) + '. تسجّله؟')) return;
    var next = res.state;
    var group = $('q-group').value.trim();
    if (group) {
      var grouped = L.setAccount(next, fields.person, { group: group });
      if (grouped.ok) next = grouped.state;
    }
    if (debtPicked) {
      var old = L.contactFor(state, fields.person);
      if (confirmLink(fields.person, debtPicked.phone, old, debtPicked)) {
        var linked = L.setContact(next, fields.person, '+' + debtPicked.phone, old ? old.app : defaultApp());
        if (linked.ok) next = linked.state;
      }
    }
    var err = save(next);
    if (err) { error.textContent = err; return; }
    $('move-dialog').close();
    afterSend = { key: L.nameKey(fields.person), type: type, amount: amount, cur: fields.cur, date: fields.date };
    render();
    $('acc-msg').textContent = 'تمت الإضافة: ' + (type === 'in' ? 'استلمت من ' : 'حوّلت إلى ') + L.normalizeName(fields.person) + ' ' +
      masked(money(L.parseAmount(fields.amount), fields.cur));
    $('acc-msg').classList.remove('error');
    if (selected !== L.nameKey(fields.person)) openAccount(L.nameKey(fields.person), true);
    else if (view !== 'entries') go('entries');
  }

  function openAccount(key, keepMessage) {
    if (!afterSend || afterSend.key !== key) afterSend = null;
    selected = key;
    $('filter').value = '';
    if (!keepMessage) $('acc-msg').textContent = '';
    go('entries');
    renderEntries();
    window.scrollTo(0, document.documentElement.scrollHeight);
  }

  /* ---------- التقرير الشهري ---------- */
  function legend(cls, label, fils) {
    var line = el('div', 'legend');
    line.append(el('span', 'dot ' + cls), label + ' ', num(fils));
    return line;
  }
  function renderStats() {
    var box = $('stats');
    box.replaceChildren();
    var t0 = L.allTotals(state);
    if (!state.entries.length && !t0.iOwe && !t0.owedToMe) return;
    var t = L.allTotals(state), sum = t.owedToMe + t.iOwe;
    if (sum) {
      var part = Math.round(t.owedToMe / sum * 1000) / 10;
      var ring = svg('svg', { viewBox: '0 0 42 42', class: 'donut', role: 'img', 'aria-label': 'إلي عند الناس ' + part + ' بالمئة' });
      ring.append(svg('circle', { cx: 21, cy: 21, r: 15.915, class: 's-owe' }),
        svg('circle', { cx: 21, cy: 21, r: 15.915, class: 's-owed', 'stroke-dasharray': part + ' ' + (100 - part), 'stroke-dashoffset': 25 }));
      box.append(ring);
    }
    box.append(legend('owed', 'إلي عند الناس', t.owedToMe), legend('owe', 'عليّ للناس', t.iOwe));
    var months = [], y = +month.slice(0, 4), m = +month.slice(5, 7), i;
    for (i = 0; i < 6; i++) {
      months.unshift(y + '-' + pad(m));
      if (!--m) { m = 12; y--; }
    }
    var data = months.map(function (x) { return L.monthSummary(state, x); });
    var max = Math.max.apply(null, data.map(function (d) { return Math.max(d.in, d.out); }));
    box.append(el('h3', '', 'آخر 6 أشهر (دينار)'));
    var chart = svg('svg', { viewBox: '0 0 300 120', class: 'bars', role: 'img', 'aria-label': 'استلمت وحوّلت لكل شهر' });
    data.forEach(function (d, n) {
      // الأقدم على اليمين مثل اتجاه القراءة
      var x = 300 - (n + 1) * 50;
      [['in', 's-owe', 27], ['out', 's-owed', 8]].forEach(function (k) {
        var h = max ? Math.round(d[k[0]] / max * 96) : 0;
        chart.append(svg('rect', { x: x + k[2], y: 100 - h, width: 15, height: h, class: k[1] }));
      });
      var label = svg('text', { x: x + 25, y: 114, 'text-anchor': 'middle' });
      label.textContent = months[n].slice(5);
      chart.append(label);
    });
    box.append(chart);
    var key = el('div', 'legend');
    key.append(el('span', 'dot owe'), 'استلمت ', el('span', 'dot owed'), 'حوّلت');
    box.append(key);
  }

  function renderReports() {
    renderStats();
    var box = $('reports');
    var rows = L.monthlyTotals(state);
    box.replaceChildren();
    if (!rows.length) { box.append(el('p', 'empty', 'لا توجد حركات بعد.')); return; }
    rows.forEach(function (r) {
      var row = el('div', 'entry');
      var top = el('div', 'top');
      top.append(el('bdi', 'name', r.month), el('span', '', L.CURRENCIES[r.cur]));
      var line = el('div', 'meta rsum');
      [['استلمت ', num(r.in, 'owe-t')], ['حوّلت ', num(r.out, 'owed-t')], ['الفرق ', num(r.in - r.out)]].forEach(function (x) {
        var cell = el('span');
        cell.append(x[0], x[1]);
        line.append(cell);
      });
      row.append(top, line);
      box.append(row);
    });
  }

  // لون الشريط العلوي لكل ثيم (يطابق --brand في style.css)
  var COLORS = { teal: '#008069', green: '#0d3b32', blue: '#14286b', purple: '#3b1670', gold: '#4a2c0a', slate: '#1f2937' };
  function applyPrefs() {
    var p = prefs();
    var root = document.documentElement;
    if (p.color === 'teal') root.removeAttribute('data-color');
    else root.setAttribute('data-color', p.color);
    document.querySelector('meta[name=theme-color]').content = COLORS[p.color];
    document.querySelector('#colors input[value=' + p.color + ']').checked = true;
    if (p.theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', p.theme);
    root.classList.toggle('hide-amounts', p.hide);
    root.classList.toggle('no-transfer', !p.transfer);
    root.classList.toggle('no-totals', !p.totals);
    $('eye').setAttribute('aria-pressed', String(p.hide));
    $('eye').replaceChildren(icon(p.hide ? 'eye-off' : 'eye'));
    $('set-hide').checked = p.hide;
    $('menu-eye').textContent = p.hide ? 'إظهار المبالغ' : 'إخفاء المبالغ';
    $('pref-theme').value = p.theme;
    $('pref-late').value = p.late;
    $('pref-head').value = p.head;
    $('pref-foot').value = p.foot;
    $('pref-secure').checked = p.secure;
    $('pref-update').checked = p.autoUpdate;
    $('pref-secure-row').hidden = !(A && A.setSecure);
    $('custom-row').hidden = !(A && A.setDisguise && A.getDisguise);
  }
  // مرة واحدة: من اختار لوناً في نسخة سابقة يرى الشكل الأخضر الجديد، وبعدها يبقى اختياره
  function migrateColor() {
    var p = prefs();
    if (p.wa1) return;
    setPref('wa1', true);
    if (p.color === 'teal') return;
    setPref('color', 'teal');
    if (A && A.setColor) A.setColor(COLORS.teal);
  }
  $('colors').addEventListener('change', function (e) {
    setPref('color', e.target.value);
    applyPrefs();
    if (A && A.setColor) A.setColor(COLORS[prefs().color]);
  });
  $('eye').addEventListener('click', function () {
    setPref('hide', !prefs().hide);
    applyPrefs();
    refill($('salary-input'));
    refill($('f-amount'));
    book.refill();
    lists.refill();
    render();
  });
  window.onLockChange = function () { book.pushWidget(); };
  $('acc-sort').addEventListener('change', function () { setPref('sort', $('acc-sort').value); renderPeople(); });
  [['pref-theme', 'theme'], ['pref-head', 'head'], ['pref-foot', 'foot']].forEach(function (pair) {
    $(pair[0]).addEventListener('change', function () { setPref(pair[1], $(pair[0]).value); applyPrefs(); });
  });
  $('pref-late').addEventListener('change', function () { setPref('late', +$('pref-late').value); applyPrefs(); renderPeople(); });
  $('pref-secure').addEventListener('change', function () { setPref('secure', $('pref-secure').checked);
    if (A && A.setSecure) A.setSecure($('pref-secure').checked);
  });
  Array.prototype.forEach.call(document.querySelectorAll('#tabs [data-tab]'), function (b) {
    b.addEventListener('click', function () { document.querySelector('#menu [data-go="' + b.dataset.tab + '"]').click(); });
  });
  // رأس وتذييل المستخدم على ملفات PDF والصور
  var logoImage = null;
  function loadLogo() {
    var src = prefs().logo;
    logoImage = null;
    $('logo-preview').hidden = $('logo-remove').hidden = !src;
    if (!src) return;
    $('logo-preview').src = src;
    var img = new Image();
    img.onload = function () { logoImage = img; };
    img.src = src;
  }
  function decorate(data) {
    var p = prefs();
    if (!data) return data;
    data.head = p.showData ? [p.head, p.address, p.phone].filter(Boolean).join(' — ') : '';
    data.logo = p.showData ? logoImage : null;
    data.foot = [p.foot, p.showDate ? 'تاريخ الطباعة ' + today() : ''].filter(Boolean).join(' — ');
    if (!p.asc && data.kind === 'statement') data.entries.reverse();
    if (!p.asc && data.kind === 'invoice') data.groups.forEach(function (g) { g.rows.reverse(); });
    if (!p.asc && data.kind === 'project') data.sections.forEach(function (s) { if (s.dated) s.rows.reverse(); });
    return data;
  }
  function defaultApp() { return prefs().biz ? 'wab' : 'wa'; }

  /* ---------- صفحة الإعدادات ---------- */
  var CHECKS = ['showData', 'showDate', 'asc', 'notice', 'biz', 'transfer', 'totals', 'time', 'words'];
  function fillSettings() {
    var p = prefs();
    CHECKS.forEach(function (k) { $('set-' + k).checked = p[k]; });
    $('set-alpha').checked = p.sort === 'name';
    $('pref-address').value = p.address;
    $('pref-phone').value = p.phone;
    $('pref-confirm').value = p.confirm || CONFIRM_DEFAULT;
    loadLogo();
    renderCurrencies();
  }
  function renderCurrencies() {
    var people = L.personBalances(state);
    $('cur-list').replaceChildren.apply($('cur-list'), Object.keys(L.CURRENCIES).map(function (cur) {
      var n = people.filter(function (p) { return L.currenciesOf(p).some(function (x) { return x[0] === cur; }); }).length;
      var row = el('div', 'cur-row');
      row.append(el('span', '', L.CURRENCIES[cur]), el('span', '', String(n)));
      return row;
    }));
  }
  var CONFIRM_DEFAULT = '{الكشف}\nالرجاء المصادقة على صحة الرصيد بالرد على هذه الرسالة.';
  function confirmText(statement) {
    var p = prefs(), values = { 'الكشف': X.statementText(statement), 'الاسم': statement.title.replace('كشف حساب: ', ''),
      'الرصيد': statement.balanceText, 'التاريخ': today(), 'اسمي': p.head, 'تلفوني': p.phone };
    return (p.confirm || CONFIRM_DEFAULT).replace(/\{([^{}]+)\}/g, function (all, k) { return Object.prototype.hasOwnProperty.call(values, k) ? values[k] : all; });
  }
  CHECKS.forEach(function (k) {
    $('set-' + k).addEventListener('change', function () { setPref(k, $('set-' + k).checked); applyPrefs(); render(); });
  });
  $('set-alpha').addEventListener('change', function () { setPref('sort', $('set-alpha').checked ? 'name' : 'amount'); renderPeople(); });
  ['address', 'phone'].forEach(function (k) {
    $('pref-' + k).addEventListener('change', function () { setPref(k, $('pref-' + k).value.trim()); });
  });
  $('pref-confirm').addEventListener('change', function () {
    var text = $('pref-confirm').value.trim();
    setPref('confirm', text === CONFIRM_DEFAULT ? '' : text);
    render();
  });
  $('confirm-reset').addEventListener('click', function () { setPref('confirm', ''); $('pref-confirm').value = CONFIRM_DEFAULT; render(); });
  // الشعار يُصغَّر ويُحفظ على هذا الجهاز فقط
  $('logo-file').addEventListener('change', function () {
    var file = $('logo-file').files[0];
    $('logo-file').value = '';
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 240 / Math.max(img.width, img.height));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        setPref('logo', canvas.toDataURL('image/png'));
        loadLogo();
      };
      img.onerror = function () { $('logo-msg').textContent = 'الملف ليس صورة مقروءة.'; };
      $('logo-msg').textContent = '';
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  $('logo-remove').addEventListener('click', function () { setPref('logo', ''); loadLogo(); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-jump]'), function (b) {
    b.addEventListener('click', function () { document.querySelector('#menu [data-go="' + b.dataset.jump + '"]').click(); });
  });

  [['acc-gave', 'out'], ['acc-took', 'in']].forEach(function (x) {
    $(x[0]).addEventListener('click', function () { var p = selectedPerson(); if (p) openQuick(p.person, x[1]); });
  });
  [['h-gave', 'out'], ['h-took', 'in']].forEach(function (x) {
    $(x[0]).addEventListener('click', function () { openQuick('', x[1]); });
  });
  [['h-owed', 'owed'], ['h-iowe', 'iowe']].forEach(function (x) {
    $(x[0]).addEventListener('click', function () { go('people'); document.querySelector('#people-filter [data-f="' + x[1] + '"]').click(); });
  });
  $('set-hide').addEventListener('change', function () { $('eye').click(); });
  $('acc-wa').addEventListener('click', function () { if (selected) openWa(selected); });
  $('acc-close').addEventListener('click', function () { settleAccount(false); });
  $('acc-transfer').addEventListener('click', function () { settleAccount(true); });
  $('q-save').addEventListener('click', function () {
    var on = document.querySelector('#q-flow [aria-pressed="true"]');
    if (on) quickAdd(on.id === 'q-in' ? 'in' : 'out');
    else $('mv-error').textContent = 'اختر أولاً: أعطيت أم أخذت؟';
  });
  ['q-out', 'q-in'].forEach(function (id) {
    $(id).addEventListener('click', function () {
      ['q-out', 'q-in'].forEach(function (other) { $(other).setAttribute('aria-pressed', String(other === id)); });
      $('mv-error').textContent = '';
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('#people-filter [data-f]'), function (b) {
    b.addEventListener('click', function () {
      peopleFilter = b.dataset.f;
      Array.prototype.forEach.call(document.querySelectorAll('#people-filter [data-f]'), function (x) {
        x.setAttribute('aria-pressed', String(x === b));
      });
      filterAccounts();
    });
  });
  $('w-people-all').addEventListener('click', function () { go('people'); });
  $('due-all').addEventListener('click', function () { go('recurring'); });
  $('rep-export').addEventListener('click', function () { go('export'); });

  /* ---------- الراتب ---------- */
  function saveSalary() {
    var shownMonth = month;
    refreshToday();
    if (month !== shownMonth) return;
    sync();
    var onwards = $('salary-default').checked;
    var raw = amountOf($('salary-input'));
    var res = L.setSalary(state, raw, month, onwards);
    if (res.ok && !confirmThousands(raw)) return;
    var err = res.ok ? save(res.state) : res.error;
    var msg = $('salary-msg');
    var own = Object.keys(state.salaries).filter(function (m) { return m > month; }).sort();
    if (!err) resetSalaryForm();
    var later = Object.keys(state.salaryFrom).filter(function (m) { return m > month; }).sort()[0];
    msg.textContent = err || (onwards ? 'تم حفظ الراتب من شهر ' + month + (later ? ' حتى قبل ' + later + ' (له راتب مسجل).' : ' وطالع.') + (onwards && own.length ? ' (ما عدا ' + own.join('، ') + ': لها راتب خاص.)' : '') : 'تم حفظ راتب شهر ' + month + ' فقط.');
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
    seal(L.serialize(state)).then(function (text) {
      exportFile('debts-backup-' + today() + '.json', text, 'application/json', true);
    }, function () { backupMsg('تعذّر تشفير النسخة على هذا المتصفح.', true); });
  });
  $('alert-download').addEventListener('click', function () {
    exportFile('debts-damaged-' + today() + '.txt', badRaw, 'text/plain');
    $('alert-fresh').hidden = !blocked || !corrupt; // بعد تنزيلها يمكن البدء من جديد
  });
  $('damaged-download').addEventListener('click', function () {
    var key = damagedCopies().pop();
    if (key) exportFile('debts-damaged-' + today() + '.txt', localStorage.getItem(key), 'text/plain');
  });
  $('alert-fresh').addEventListener('click', function () {
    var copied = damagedCopies().some(function (k) { return localStorage.getItem(k) === badRaw; });
    if (!confirm('البدء بسجل فارغ؟ ' + (copied ? 'النسخة التالفة تبقى محفوظة.' : 'النسخة التالفة ستُمسح من الجهاز، تأكد أنك نزّلتها.'))) return;
    blocked = false;
    corrupt = false;
    forgetBase();
    holdAuto();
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
    // المشفّر أكبر بالثلث
    if (file.size > MAX_IMPORT * 1.4) { backupMsg('الملف كبير جداً.', true); return; }
    var reader = new FileReader();
    reader.onerror = function () { backupMsg('تعذّرت قراءة الملف.', true); };
    reader.onload = function () {
      var text = String(reader.result), box = sealedBox(text);
      if (box) askPassword(box);
      else restoreText(text);
    };
    reader.readAsText(file);
  });

  function restoreText(text) {
    var res = L.deserialize(text);
    if (!res.ok) { backupMsg(res.error, true); return; }
    if (!syncConfig() || blocked) { confirmImport(res, true); return; }
    // نزامن أولاً حتى يشمل الاستبدال حركات الهواتف الأخرى
    backupMsg('جارٍ المزامنة قبل الاسترجاع…');
    runSync().then(function (ok) { backupMsg(''); confirmImport(res, ok); });
  }

  /* ---------- كلمة سر ملف النسخة ---------- */
  // نحفظ المفتاح المشتق لا كلمة السر، ليعمل النسخ التلقائي دون سؤال
  var ITERATIONS = 250000;
  var autoSeq = 0;
  function backupKey() {
    try {
      var c = JSON.parse(localStorage.getItem(BACKUP_KEY));
      return c && c.salt && c.key ? c : null;
    } catch (e) { return null; }
  }
  function fromBase64(s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); }
  function derive(password, salt, iterations) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']).then(function (k) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations: iterations }, k, 256);
    }).then(function (bits) { return toBase64(new Uint8Array(bits)); });
  }
  function aes(key, use) { return crypto.subtle.importKey('raw', fromBase64(key), 'AES-GCM', false, [use]); }
  function seal(text) {
    var c = backupKey();
    if (!c) return Promise.resolve(text);
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return aes(c.key, 'encrypt').then(function (k) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(text));
    }).then(function (data) {
      return JSON.stringify({ format: 'debts-encrypted', v: 1, iter: c.iter, salt: c.salt, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) });
    });
  }
  function sealedBox(text) {
    try {
      var d = JSON.parse(text.replace(/^\uFEFF/, ''));
      return d && d.format === 'debts-encrypted' && d.v === 1 && d.iter >= 1000 && d.iter <= 2000000 &&
        typeof d.salt === 'string' && typeof d.iv === 'string' && typeof d.data === 'string' ? d : null;
    } catch (e) { return null; }
  }
  function unseal(box, password) {
    return derive(password, box.salt, box.iter).then(function (key) { return aes(key, 'decrypt'); }).then(function (k) {
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(box.iv) }, k, fromBase64(box.data));
    }).then(function (data) { return new TextDecoder().decode(data); });
  }
  var sealed = null;
  function askPassword(box) {
    sealed = box;
    $('pass-input').value = $('pass-error').textContent = '';
    $('pass-dialog').showModal();
  }
  $('pass-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var box = sealed;
    if (!box) return;
    $('pass-error').textContent = 'جارٍ الفتح…';
    unseal(box, $('pass-input').value).then(function (text) {
      if (!$('pass-dialog').open) return;
      $('pass-dialog').close();
      restoreText(text);
    }, function () { $('pass-error').textContent = 'كلمة السر غير صحيحة أو الملف تالف.'; });
  });
  $('pass-cancel').addEventListener('click', function () { $('pass-dialog').close(); });
  $('pass-dialog').addEventListener('close', function () { sealed = null; $('pass-input').value = ''; });

  function renderBackupKey() {
    var on = !!backupKey();
    $('key-state').textContent = on ? '🔐 ملفات النسخ مشفّرة بكلمة سر.' : 'ملفات النسخ غير مشفّرة.';
    $('key-set').textContent = on ? 'تغيير كلمة السر' : 'تعيين كلمة سر';
    $('key-off').hidden = !on;
  }
  $('key-set').addEventListener('click', function () {
    var first = $('key-new').value, say = function (t, bad) { backupMsg(t, bad); };
    if (first.length < 6) { say('كلمة السر 6 خانات على الأقل.', true); return; }
    if (first !== $('key-again').value) { say('كلمتا السر غير متطابقتين.', true); return; }
    if (!confirm('إذا نسيت كلمة السر فلن تستطيع فتح ملفات النسخ أبداً. متابعة؟')) return;
    var salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
    derive(first, salt, ITERATIONS).then(function (key) {
      localStorage.setItem(BACKUP_KEY, JSON.stringify({ salt: salt, key: key, iter: ITERATIONS }));
      $('key-new').value = $('key-again').value = '';
      renderBackupKey();
      autoBackup();
      say('تم. النسخ الجديدة مشفّرة، والقديمة تبقى كما هي.');
    }).catch(function () { say('تعذّر تعيين كلمة السر.', true); });
  });
  $('key-off').addEventListener('click', function () {
    if (!confirm('إلغاء تشفير النسخ الجديدة؟')) return;
    try { localStorage.removeItem(BACKUP_KEY); } catch (e) { /* لا تخزين */ }
    renderBackupKey();
    autoBackup();
    backupMsg('أُلغيت كلمة السر.');
  });

  /* ---------- العناصر المتكررة ---------- */
  function freqText(f) { return f === 'week' ? 'أسبوعياً' : 'شهرياً'; }
  function recurringRow(r, buttons) {
    var row = el('div', 'entry');
    var top = el('div', 'top'), sum = el('span', 'sum ' + (r.type === 'in' ? 'owe-t' : 'owed-t'));
    sum.append(num(r.amount), r.cur ? ' ' + L.CURRENCIES[r.cur] + ' ' : ' ', r.type === 'in' ? '▲ له' : '▼ عليه');
    top.append(el('bdi', 'name', r.person), sum);
    var date = el('bdi', '', r.next);
    date.dir = 'ltr';
    var meta = el('div', 'meta');
    meta.append(freqText(r.freq) + ' · الموعد ', date);
    row.append(top, meta);
    if (r.note) row.append(el('div', 'note', r.note));
    var acts = el('div', 'acts');
    buttons.forEach(function (b) {
      var button = el('button', b[1], b[0]);
      button.type = 'button';
      button.setAttribute('aria-label', b[0] + ' ' + r.person + ' ' + r.next);
      button.addEventListener('click', b[2]);
      acts.append(button);
    });
    if (buttons.length) row.append(acts);
    return row;
  }
  function changeRecurring(make, done) {
    sync();
    var res = make();
    var err = res.ok ? save(res.state) : res.error;
    render();
    $('rec-msg').textContent = $('due-msg').textContent = err || done;
    $('rec-msg').classList.toggle('error', !!err);
    $('due-msg').classList.toggle('error', !!err);
  }
  // المستحقة ثم القادمة خلال شهر
  function upcoming() {
    var until = today(30);
    return (state.recurring || []).filter(function (r) { return r.next <= until; })
      .sort(function (a, b) { return a.next < b.next ? -1 : a.next > b.next ? 1 : 0; });
  }
  function renderRecurring() {
    var now = today(), list = upcoming();
    var due = list.filter(function (r) { return r.next <= now; });
    var later = list.filter(function (r) { return r.next > now; }).slice(0, 3);
    $('due-box').hidden = view !== 'home' || !list.length;
    $('due-list').replaceChildren.apply($('due-list'), due.concat(later).map(function (r) {
      var advance = function (record) {
        return function () { changeRecurring(function () { return L.advanceRecurring(state, r.id, record); }, record ? 'تم تسجيلها.' : 'تم تخطّيها.'); };
      };
      return recurringRow(r, r.next <= now ? [['سجّل', 'edit', advance(true)], ['تخطّى', 'del', advance(false)]] : []);
    }));
    var all = state.recurring || [];
    var box = $('rec-list');
    box.replaceChildren();
    if (!all.length) box.append(el('p', 'empty', 'لا توجد عناصر متكررة. أضف الإيجار أو القسط أو الاشتراك.'));
    all.forEach(function (r) {
      box.append(recurringRow(r, [['حذف', 'del', function () {
        if (!confirm('حذف العنصر المتكرر «' + r.person + '»؟ الحركات المسجّلة سابقاً تبقى.')) return;
        changeRecurring(function () { return { ok: true, state: L.removeRecurring(state, r.id) }; }, 'تم الحذف.');
      }]]));
    });
  }
  $('rec-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    sync();
    var msg = $('rec-msg');
    msg.textContent = '';
    var fields = { type: $('r-type').value, person: $('r-person').value, amount: $('r-amount').value,
      cur: $('r-cur').value, freq: $('r-freq').value, start: $('r-start').value, note: $('r-note').value };
    var res = L.addRecurring(state, fields);
    msg.classList.toggle('error', !res.ok);
    if (!res.ok) { msg.textContent = res.error; return; }
    if (!confirmThousands(fields.amount, fields.cur) || !confirmPerson(fields.person, 'rec-msg')) return;
    var err = save(res.state);
    if (err) { msg.textContent = err; msg.classList.add('error'); return; }
    $('r-person').value = $('r-amount').value = $('r-note').value = '';
    render();
    msg.textContent = 'تمت الإضافة.';
  });

  function confirmImport(res, synced) {
    if (window.Lock && window.Lock.locked()) { setTimeout(function () { confirmImport(res, synced); }, 500); return; }
      sync();
      var kept = numbersOf(res.state);
      var lost = Object.keys(numbersOf(state)).filter(function (k) {
        return !Object.prototype.hasOwnProperty.call(kept, k);
      }).length;
      var phones = phoneChanges(res.state, 'وبالملف');
      if (!confirm((corrupt ? 'سيتم استبدال البيانات التالفة (لا نعرف عدد حركاتها'
        : 'سيتم استبدال كل البيانات الحالية (' + state.entries.length + ' حركة') + ') ببيانات الملف (' + res.state.entries.length + ' حركة). ' +
        (lost ? 'تنبيه: ' + lost + ' من أرقام واتساب المربوطة غير موجودة في الملف وستُحذف. ' : '') +
        (res.state.entries.length ? '' : 'تنبيه: الملف لا يحتوي أي حركة! ') +
        (state.recurring && !res.state.recurring ? 'تنبيه: العناصر المتكررة غير موجودة في الملف وستُحذف. ' : '') +
        (state.moves && !res.state.moves ? 'تنبيه: المصاريف والدخل (' + state.moves.length + ') غير موجودة في الملف وستُحذف. ' : '') +
        (state.cats && !res.state.cats ? 'تنبيه: الفئات غير موجودة في الملف وستُحذف. ' : '') +
        ([['sections', 'أقسام المشاريع'], ['members', 'أعضاء المشاريع'], ['dues', 'مستحقات المشاريع']].filter(function (k) {
          return state[k[0]] && !res.state[k[0]];
        }).map(function (k) { return 'تنبيه: ' + k[1] + ' (' + state[k[0]].length + ') غير موجودة في الملف وستُحذف. '; }).join('')) +
        ([['accounts', 'إعدادات الحسابات (الدفاتر والسقوف)'], ['groups', 'قائمة الدفاتر'], ['salaries', 'رواتب الشهور'], ['salaryFrom', 'الراتب الثابت']].filter(function (k) {
          var gone = res.state[k[0]] || {};
          return Object.keys(state[k[0]] || {}).some(function (x) { return !Object.prototype.hasOwnProperty.call(gone, x); });
        }).map(function (k) { return 'تنبيه: بعض ' + k[1] + ' غير موجودة في الملف وستُحذف. '; }).join('')) +
        (phones.length ? '\nتنبيه: أرقام واتساب ستتغير، تأكد منها:\n' + phones.join('\n') + '\n' : '') +
        (!syncConfig() ? '' : corrupt ? 'المزامنة مفعّلة: الحركات الموجودة بالسحابة سترجع وتندمج مع الملف. '
          : 'المزامنة مفعّلة، فالاستبدال سينتقل لكل أجهزتك. ') +
        (synced ? '' : 'تنبيه: تعذّرت المزامنة الآن، فقد تبقى حركات أضيفت مؤخراً على هواتفك الأخرى. ') + 'متابعة؟')) return;
      sync();
      // نحتفظ بالحالي قبل الاستبدال، وإذا كان تالفاً فنسخته محفوظة أصلاً
      var err = '';
      var wasCorrupt = corrupt;
      var noUndo = false;
      try {
        if (wasCorrupt) keepCopy(badRaw);
        else {
          localStorage.removeItem(BEFORE_IMPORT);
          localStorage.setItem(BEFORE_IMPORT, L.serialize(state));
        }
      } catch (e) {
        if (!wasCorrupt && confirm('لا توجد مساحة لحفظ نسخة للتراجع. نزّل نسخة احتياطية أولاً إن لم تفعل. متابعة بدون تراجع؟')) noUndo = true;
        else err = 'لا توجد مساحة لحفظ نسخة من البيانات الحالية، فلم نسترجع شيئاً.';
      }
      if (!err) {
        if (wasCorrupt) blocked = false;
        holdAuto();
        err = save(res.state);
        if (err && wasCorrupt) blocked = true;
      }
      if (err) { backupMsg(err, true); return; }
      // بعد بيانات تالفة لا نعتبر ما ليس في الملف محذوفاً
      if (!syncConfig() || wasCorrupt) forgetBase();
      corrupt = false;
      $('alert').hidden = true;
      $('undo-import').hidden = wasCorrupt || noUndo;
      $('filter').value = '';
      selected = null;
      resetForm();
      resetSalaryForm();
      render();
      backupMsg('تم استرجاع النسخة.');
  }

  /* ---------- تصدير التقارير ---------- */
  var exporting = {};
  function exportReport(ext, type, build) {
    if (exporting[ext]) return; // ضغطة مزدوجة
    exporting[ext] = true;
    try { localStorage.removeItem(PENDING_BACKUP); } catch (e) { /* لا تخزين */ }
    $('export-msg').classList.remove('error');
    $('export-msg').textContent = 'جارٍ التجهيز…';
    setTimeout(function () {
      try { makeReport(ext, type, build); } finally { setTimeout(function () { exporting[ext] = false; }, 600); }
    }, 30);
  }
  function makeReport(ext, type, build) {
    sync();
    var msg = $('export-msg');
    msg.classList.remove('error');
    var scope = $('export-scope').value === 'month' ? month : null;
    var data = corrupt ? null : build(decorate(X.report(state, scope)));
    if (!data) {
      msg.textContent = corrupt ? 'البيانات الحالية تالفة، لا يمكن تصديرها.' : 'التقرير أطول من أن يكون صورة. اختر PDF أو إكسل.';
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
    var phone = L.inputPhone(raw);
    if (!phone) {
      out.textContent = 'رقم غير مكتمل أو غير صحيح (أردني: 07XXXXXXXX، غيره: + ثم رمز الدولة).';
      out.classList.add('owe-t');
      return;
    }
    out.append('سيُربط الرقم ', ltr('+' + phone));
    if (name) out.append(' باسم «', el('bdi', '', name), '»');
  }

  // اسم يطابق شخصاً موجوداً بكتابة مختلفة (منى/مني)، أو رقم محفوظ لاسم بلا حوالات: نسأل قبل الدمج
  function confirmPerson(person, errorId) {
    var error = $(errorId || 'form-error');
    var name = L.normalizeName(person), key = L.nameKey(name);
    var same = state.entries.filter(function (e) { return (errorId || e.id !== editingId) && L.nameKey(e.person) === key; });
    if (same.length) {
      if (same.some(function (e) { return e.person === name; })) return true;
      if (confirm('«' + name + '» سيُحسب على حساب «' + same[0].person + '» الموجود. هل هما نفس الشخص؟')) return true;
      error.textContent = 'اكتب اسماً يميّزه عن «' + same[0].person + '»، مثل اسم العائلة.';
      return false;
    }
    var old = L.contactFor(state, name);
    if (!old || (!errorId && editingId) || (!errorId && $('f-phone').value.trim())) return true;
    if (confirm('«' + name + '» محفوظ له من قبل رقم واتساب +' + old.phone + '. هل هو نفس الشخص؟')) return true;
    // «إلغاء» (أو إغلاق النافذة) لا يغيّر شيئاً؛ الحذف بموافقة صريحة
    if (confirm('شخص آخر؟ «موافق» يحذف الرقم القديم +' + old.phone + ' من «' + name + '».')) {
      var err = save(L.removeContact(state, name));
      error.textContent = err || 'حذفنا الرقم القديم. اضغط «إضافة» مرة ثانية.';
    } else error.textContent = 'لم يتغير شيء. اكتب اسماً يميّزه عن صاحب الرقم +' + old.phone + '.';
    return false;
  }

  // يربط الرقم المكتوب في النموذج مع الحوالة. حقل فارغ = لا تغيير.
  function linkFromForm(next, person) {
    var raw = $('f-phone').value.trim();
    if (!raw) return { state: next };
    var old = L.contactFor(next, person);
    var res = L.setContact(next, person, raw, old ? old.app : defaultApp());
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
    var other = Object.keys(state.contacts || {}).filter(function (k) {
      return k !== L.nameKey(name) && state.contacts[k].phone === phone;
    })[0];
    if (other && (!old || old.phone !== phone) &&
        !confirm('الرقم +' + phone + ' مربوط أصلاً بـ«' + state.contacts[other].name + '». تربطه بـ«' + name + '» أيضاً؟')) return false;
    return !old || old.phone === phone || confirm('«' + name + '» مربوط بالرقم +' + old.phone + '. تغييره إلى +' + phone + '؟');
  }

  // تعديل اسم آخر حوالة لشخص: نعرض نقل رقمه. لا ننقله بصمت حتى لا يصل كشف لغير صاحبه.
  function moveContact(next, from, to) {
    var key = L.nameKey(from), c = L.contactFor(next, from);
    if (!c || key === L.nameKey(to) || L.contactFor(next, to) ||
        next.entries.filter(function (e) { return L.nameKey(e.person) === L.nameKey(to); }).length > 1 ||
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
    if (target === 'debt') {
      var digits = L.normalizePhone(phone || '');
      // اسم مقفل (دخلنا من حساب شخص): يبقى، ويُربط به الرقم
      if (name && !$('q-person').readOnly) $('q-person').value = L.cut(L.normalizeName(name), 100);
      debtPicked = digits ? { name: name, phone: digits } : null;
      $('mv-error').textContent = digits ? '' : 'جهة الاتصال بدون رقم صالح لواتساب.';
      $('q-person').dispatchEvent(new Event('input'));
    } else if (target === 'invoice') {
      var number = L.normalizePhone(phone || '');
      invPicked = number ? { name: name, phone: number } : null;
      if (phone) usePhone('inv-phone', phone);
      else $('inv-phone').value = '';
      waMsg('inv-msg', number ? '' : 'جهة الاتصال بدون رقم صالح لواتساب.', !number);
    } else if (target === 'remind') {
      linkAndRemind(name, phone);
    } else if (target === 'form') {
      if (name) $('f-person').value = L.cut(name, 100);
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
    var box = $(target === 'form' ? 'form-error' : target === 'invoice' ? 'inv-msg' : target === 'debt' ? 'mv-error' : target === 'remind' ? 'acc-msg' : 'wa-msg');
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
        if (window.Lock && window.Lock.locked()) return;
        choose(target, [{ name: L.cut(L.normalizeName(name), 100), phones: [L.normalizeName(phone)].filter(Boolean) }]);
      };
      A.pickContact();
      return;
    }
    navigator.contacts.select(['name', 'tel'], { multiple: false }).then(function (list) {
      if (!list.length) return;
      choose(target, [{
        name: L.cut(L.normalizeName((list[0].name || [])[0] || ''), 100),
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
    $('wa-app').value = c ? c.app : defaultApp();
    $('wa-notes').checked = false;
    waMsg('wa-msg', '');
    waMsg('wa-send-msg', '');
    renderWaPreview();
    renderWa();
    $('wa-dialog').showModal();
    guard();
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

  /* ---------- «ذكّره»: واتساب مباشرة ---------- */
  var reminding = null;
  function reminderText(key) {
    return X.statementText(X.statement(state, key, { asOf: today(), notes: false }));
  }
  function sendReminder(key, c) {
    A.openChat(c.phone, c.app, reminderText(key));
  }
  function remind(key) {
    // المتصفح: النافذة كما هي (رابط واتساب وإرفاق الملفات)
    if (!A || !A.openChat) { openWa(key); return; }
    sync();
    var p = L.personBalances(state).filter(function (x) { return x.key === key; })[0];
    if (!p) { render(); return; }
    var c = L.contactFor(state, p.person);
    if (c) { sendReminder(key, c); return; }
    // بلا رقم: نختار جهة الاتصال ثم نرسل
    if (!A.pickContact) { openWa(key); return; }
    reminding = key;
    fromPhone('remind');
  }
  function linkAndRemind(name, phone) {
    sync();
    var p = L.personBalances(state).filter(function (x) { return x.key === reminding; })[0];
    var digits = L.normalizePhone(phone || '');
    reminding = null;
    if (!p) return;
    var say = function (text) { $('acc-msg').textContent = text; $('acc-msg').classList.add('error'); };
    if (!digits) { openWa(p.key); waMsg('wa-msg', 'جهة الاتصال بدون رقم صالح لواتساب. اكتب الرقم.', true); return; }
    if (!confirmLink(p.person, digits, null, { name: name, phone: digits })) return;
    var res = L.setContact(state, p.person, '+' + digits, defaultApp());
    var err = res.ok ? save(res.state) : res.error;
    if (err) { say(err); return; }
    render();
    sendReminder(p.key, L.contactFor(state, p.person));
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
    var data = build(decorate(waStatement()));
    if (!data) { waMsg('wa-send-msg', 'الكشف أطول من أن يكون صورة. اختر PDF.', true); return; }
    var c = L.contactFor(state, p.person);
    var linked = $('wa-chat').hasAttribute('href');
    deliver(statementName(p.person, ext), type, data, c ? c.phone : '', c ? c.app : 'wa', p.person,
      function (text, isError) { waMsg('wa-send-msg', text, isError); },
      linked ? function () { $('wa-chat').click(); } : null);
  }

  // openChat: زر محادثته على الصفحة، إن وُجد
  function deliver(name, type, data, phone, app, person, say, openChat) {
    if (A) {
      A.sendToWhatsApp(name, type, toBase64(data), phone, app);
      say(phone ? 'افتح واتساب وتأكد أن المحادثة لـ«' + person + '» قبل الإرسال.'
        : 'اختر واتساب ثم محادثة «' + person + '» نفسه.');
      return;
    }
    var file;
    try { file = new File([data], name, { type: type }); } catch (e) { file = null; }
    var fallback = function (open) {
      download(name, data, type);
      if (open && openChat) openChat();
      say('المشاركة المباشرة غير متاحة لهذا الملف هنا، فنزّلناه باسم ' + name + '. ' +
        (openChat ? 'افتح محادثته وأرفقه من 📎.' : 'أرفقه من داخل المحادثة من 📎.'));
    };
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      say('في قائمة المشاركة اختر واتساب ثم محادثة «' + person + '» نفسه.');
      navigator.share({ files: [file] }).catch(function (e) {
        // انتهت «ضغطة المستخدم» هنا، فلا نفتح نافذة من تلقاء أنفسنا
        if (e.name !== 'AbortError') fallback(false);
      });
      return;
    }
    fallback(true);
  }

  /* ---------- الفاتورة ---------- */
  // لشخص الصفحة المفتوحة: حسابه العام وكل مشاريعه معاً، أو عضو المشروع وحده
  var invFor = null, invPicked = null, invShown = '';
  // projectId: من قائمة المشاريع دون فتح المشروع
  function openInvoice(projectId) {
    sync();
    var id = typeof projectId === 'string' ? projectId : view === 'cat' && book.parent() === 'projects' && book.current();
    var project = id && catOf(id);
    var member = !project && view === 'member' && lists.currentMember();
    var p = !member && !project && selectedPerson();
    if (project) invFor = { name: project.name, project: project.id };
    else if (member) invFor = { name: member.name, key: L.nameKey(member.name), proj: member.proj || '' };
    else if (p) invFor = { name: p.person, key: p.key };
    else return;
    invPicked = null;
    var c = invoiceContact();
    $('inv-kind').hidden = $('inv-kind-hint').hidden = $('inv-save').hidden = !project;
    $('inv-form').querySelector('input[name=kind][value=client]').checked = true;
    $('inv-title').replaceChildren('فاتورة — ', el('bdi', '', invFor.name));
    $('inv-number').hidden = !!c;
    invoiceTo(c);
    $('inv-phone').value = '';
    $('inv-app').value = c ? c.app : defaultApp();
    $('inv-notes').checked = false;
    invoiceKind();
    waMsg('inv-msg', '');
    $('inv-dialog').showModal();
    guard();
  }
  function catOf(id) { return (state.cats || []).filter(function (x) { return x.id === id; })[0]; }
  // رقم المشروع محفوظ مع المشروع، ورقم الشخص في جهات الاتصال
  function invoiceContact() {
    if (!invFor.project) return L.contactFor(state, invFor.name);
    var x = catOf(invFor.project);
    return x && x.phone ? { phone: x.phone, app: x.app } : null;
  }
  function fullInvoice() { return !!invFor.project && $('inv-form').querySelector('input[name=kind]:checked').value === 'full'; }
  function invoiceKind() {
    var full = fullInvoice();
    $('inv-notes-row').hidden = !!invFor.project && !full;
    $('inv-kind-hint').textContent = full ? 'فيها أسماء الأعضاء وأتعابهم ومصاريف المشروع. لا ترسلها للزبون.'
      : 'الدفعات المقبوضة من الزبون ومجموعها فقط: بلا أسماء ولا تكاليف.';
  }
  function invoiceTo(c) {
    $('inv-change').hidden = !invFor.project || !$('inv-number').hidden;
    invShown = c ? c.phone : '';
    $('inv-to').hidden = !c;
    $('inv-to').querySelector('bdi').textContent = c ? '+' + c.phone : '';
  }
  // يحفظ الرقم أولاً إن لم يكن محفوظاً؛ false = لا ترسل
  function linkForInvoice(name) {
    var raw = $('inv-phone').value.trim(), digits = L.inputPhone(raw);
    if (!raw) { waMsg('inv-msg', 'اكتب الرقم أو اختره من جهات الاتصال.', true); return false; }
    var res;
    if (invFor.project) {
      // رقم يخص شخصاً (عاملاً مثلاً): نتأكد قبل أن يصير رقم المشروع
      var owner = digits && L.checkPerson(state, '', raw).owner;
      if (owner && !confirm('الرقم \u2066+' + digits + '\u2069 مربوط بـ«' + owner + '». تجعله رقم المشروع؟')) { waMsg('inv-msg', 'لم يُحفظ الرقم.', true); return false; }
      res = L.setProjectNumber(state, invFor.project, raw, $('inv-app').value);
    } else {
      if (digits && !confirmLink(name, digits, null, invPicked)) { waMsg('inv-msg', 'لم يُحفظ الرقم.', true); return false; }
      res = L.setContact(state, name, raw, $('inv-app').value);
    }
    var err = res.ok ? save(res.state) : res.error;
    if (err) { waMsg('inv-msg', err, true); return false; }
    render();
    $('inv-number').hidden = true;
    invoiceTo(invoiceContact());
    return true;
  }
  function sendInvoice(fmt) {
    sync();
    if (!invFor || corrupt) { render(); return; }
    var now = invoiceContact();
    if ($('inv-number').hidden && now && now.phone !== invShown) {
      invoiceTo(now);
      $('inv-app').value = now.app;
      waMsg('inv-msg', 'تغيّر الرقم المحفوظ. تأكد منه ثم أرسل من جديد.', true);
      return;
    }
    if ((!$('inv-number').hidden || !now) && !linkForInvoice(invFor.name)) return;
    var full = fullInvoice(), notes = $('inv-notes').checked;
    var data = invFor.project ? X.projectInvoice(state, invFor.project, { asOf: today(), full: full, notes: full && notes })
      : X.invoice(state, invFor.key, { asOf: today(), notes: notes, proj: invFor.proj, general: !invFor.proj });
    if (!data) {
      waMsg('inv-msg', !invFor.project ? 'لا توجد حركات لهذا الشخص.' : full ? 'لا توجد حركات في هذا المشروع.' : 'لا توجد دفعات مقبوضة من الزبون بعد.', true);
      return;
    }
    var to = invoiceContact();
    if (full && !confirm('الفاتورة الكاملة فيها أتعاب الأعضاء ومصاريفك. إرسالها إلى \u2066+' + to.phone + '\u2069؟')) return;
    var bytes = (fmt === 'png' ? X.png : X.reportPdf)(decorate(data));
    if (!bytes) { waMsg('inv-msg', 'الفاتورة أطول من أن تكون صورة. اختر PDF.', true); return; }
    var c = invoiceContact();
    deliver(statementName(invFor.name, fmt).replace(/^kashf/, 'fatura'), fmt === 'png' ? 'image/png' : 'application/pdf',
      bytes, c.phone, c.app, invFor.name, function (text, isError) { waMsg('inv-msg', text, isError); },
      function () {
        var link = el('a');
        link.href = C.chatUrl(c.phone, c.app, '', android);
        link.target = android ? '_self' : '_blank';
        link.rel = 'noopener';
        document.body.append(link);
        link.click();
        link.remove();
      });
  }
  $('inv-btn').addEventListener('click', openInvoice);
  $('inv-kind').addEventListener('change', function () { waMsg('inv-msg', ''); invoiceKind(); });
  $('inv-change').addEventListener('click', function () {
    var c = invoiceContact();
    $('inv-number').hidden = false;
    $('inv-phone').value = c ? '+' + c.phone : '';
    $('inv-change').hidden = true;
  });
  $('inv-save').addEventListener('click', function () {
    sync();
    if (!invFor || !invFor.project || corrupt) return;
    // خانة فارغة ورقم محفوظ: حذف
    if (!$('inv-phone').value.trim() && invoiceContact()) {
      if (!confirm('حذف رقم المشروع؟')) return;
      var res = L.setProjectNumber(state, invFor.project, '');
      var err = res.ok ? save(res.state) : res.error;
      if (!err) { render(); invoiceTo(null); }
      waMsg('inv-msg', err || 'حُذف الرقم.', !!err);
      return;
    }
    if (linkForInvoice(invFor.name)) waMsg('inv-msg', 'حُفظ الرقم.');
  });
  $('inv-pick').hidden = !picker;
  $('inv-pick').addEventListener('click', function () { waMsg('inv-msg', ''); fromPhone('invoice'); });
  $('inv-close').addEventListener('click', function () { $('inv-dialog').close(); });
  $('inv-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (e.submitter) sendInvoice(e.submitter.value);
  });

  $('f-pick').hidden = $('wa-pick').hidden = $('q-pick').hidden = !picker;
  $('q-pick').addEventListener('click', function () { $('mv-error').textContent = ''; fromPhone('debt'); });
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
    var drive = !!cfg && cfg.url === 'drive', canDrive = !!(A && A.drivePick);
    $('drive-on').hidden = !drive;
    $('drive-off').hidden = !canDrive || !!cfg;
    $('drive-email').textContent = drive ? cfg.email : '';
    $('sync-on').hidden = !cfg || drive;
    // على أندرويد الطريقة الوحيدة للربط هي حساب جوجل
    $('sync-off').hidden = !!cfg || canDrive;
    // المزامنة أزيلت من الواجهة؛ تبقى ظاهرة فقط لجهاز مربوط أصلاً حتى يقدر يفك الربط
    document.querySelector('#menu [data-go="sync"]').hidden = document.querySelector('[data-jump="sync"]').hidden = !cfg && !canDrive;
    $('sync-code').value = cfg && !drive ? cfg.url + '#' + cfg.secret : '';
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
        return S.tag(text).then(function (h) { cloud.hash = h; return cloud; });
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
      // serialize يعيد رقم الصيغة الصحيح؛ بدونه يُرفض أساس فيه مصاريف أو فئات أو متكررة
      var res = L.deserialize(L.serialize(o.state));
      return res.ok ? { rev: o.rev || 0, store: o.store || '', tag: o.tag, state: res.state } : null;
    } catch (e) { return null; }
  }
  function writeBase(tag, rev, store, base) {
    localStorage.setItem(SYNC_BASE, JSON.stringify({ tag: tag, rev: rev, store: store, state: base }));
  }

  // نتأكد قبل الرفع أن النسخة المشتركة ستتسع، وإلا رجعت الحركات المحذوفة لاحقاً
  function checkRoom(text) {
    var need = text.length - (localStorage.getItem(SYNC_BASE) || '').length + 500;
    if (need <= 0) return;
    try { localStorage.setItem(SYNC_BASE + '-probe', new Array(need + 1).join('x')); }
    catch (e) { fail('السجل أكبر من مساحة المزامنة على هذا الجهاز. بياناتك محفوظة هنا فقط؛ احفظ نسخة احتياطية.'); }
    localStorage.removeItem(SYNC_BASE + '-probe');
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
      // رفعنا ولم يصل الرد: السحابة هي نفسها ما أرسلناه، فهي النسخة المشتركة
      if (remote && localStorage.getItem(SYNC_SENT) === tag + ' ' + cloud.hash) {
        saved = { rev: cloud.rev, store: cloud.store, state: remote };
      }
      // السحابة رجعت لنسخة أقدم أو تبدل ملفها: لا نعتبر أي شيء محذوفاً
      var replaced = !!saved && saved.rev > 0 &&
        (cloud.rev < saved.rev || !!(saved.store && cloud.store && saved.store !== cloud.store));
      // بدون نسخة محلية أو سحابية لا نعتبر أي شيء محذوفاً
      var base = saved && !replaced && remote && localRaw !== null ? saved.state : null;
      var merged = remote ? L.mergeStates(base, state, remote) : state;
      if (remote && !L.deserialize(L.serialize(merged)).ok) throw new Error('تعذّر دمج النسختين، فلم يتغير شيء. احفظ نسخة احتياطية.');
      var push = !remote || !L.sameData(merged, remote)
        ? S.tag(L.serialize(merged)).then(function (h) {
          checkRoom(L.serialize(merged));
          localStorage.setItem(SYNC_SENT, tag + ' ' + h);
          return S.encrypt(cfg.secret, L.serialize(merged));
        }).then(function (data) {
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
        localStorage.removeItem(SYNC_SENT);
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
    return L.cut(L.normalizeName(String(name).replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')), 40);
  }
  function phoneText(phone) { return '\u2066+' + phone + '\u2069'; }
  // أرقام المصدر المختلفة عن الجهاز؛ المبدّلة أولاً حتى لا يخفيها الاختصار
  function numbersOf(s) {
    var all = Object.assign({}, s.contacts);
    (s.cats || []).forEach(function (c) { if (c.phone) all['\u0000' + c.id] = { name: 'مشروع ' + c.name, phone: c.phone }; });
    return all;
  }
  function phoneChanges(other, where) {
    var mine = numbersOf(state), theirs = numbersOf(other);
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
      if (!cloud.state) {
        if (pasted && !confirm('هذا رمز جاهز لكن لا بيانات عليه بعد. سيُرفع سجلك (' +
          state.entries.length + ' حركة) وكل ما تضيفه لاحقاً، ويستطيع كل من معه الرمز قراءته. لا تتابع إذا وصلك من شخص آخر. متابعة؟')) return cancelled();
        forgetBase();
        return link();
      }
      return askLink(cloud.state).then(function (choice) {
        if (choice !== 'cloud' && choice !== 'merge') return cancelled();
        sync();
        if (lastRaw !== null) {
          try { localStorage.setItem(BEFORE_SYNC, L.serialize(state)); }
          catch (e) { fail('لا توجد مساحة لحفظ نسخة من بياناتك، فلم نربط شيئاً.'); }
        }
        forgetBase();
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
  /* ---------- حساب جوجل (أندرويد) ---------- */
  var tokenWaits = {}, tokenSeq = 0;
  S.setTokens(function (email, refresh) {
    return new Promise(function (resolve, reject) {
      if (!A || !A.driveToken) return reject({ shown: 'مزامنة Drive تعمل من تطبيق أندرويد فقط.' });
      var id = ++tokenSeq;
      tokenWaits[id] = { resolve: resolve, reject: reject };
      A.driveToken(id, email, refresh);
    });
  });
  window.onDriveToken = function (id, token, error) {
    var wait = tokenWaits[id];
    if (!wait) return;
    delete tokenWaits[id];
    if (token) return wait.resolve(token);
    wait.reject({ shown: /UNREGISTERED|INVALID_(CLIENT|AUDIENCE)|invalid_client|DEVELOPER/i.test(error)
      ? 'التطبيق لسا مش مسجّل عند جوجل (Google Cloud)، فجوجل رفض الربط.'
      : 'ما قدرنا ناخذ إذن Drive من الحساب' + (error ? ' (' + String(error).slice(0, 80) + ')' : '') + '.' });
  };
  window.onDriveAccount = function (email) {
    email = String(email || '').trim();
    if (!email || blocked) return;
    var old = syncConfig();
    if (old && old.url === 'drive' && old.secret === S.driveCfg(email).secret) return;
    syncStatus('جارٍ المزامنة…');
    connect(S.driveCfg(email), false).catch(function (e) {
      syncStatus(e && e.shown || 'تعذّر الربط. يلزم إنترنت. لم يتغير شيء.', true);
    });
  };
  $('drive-pick').addEventListener('click', function () { A.drivePick(); });
  $('drive-change').addEventListener('click', function () { A.drivePick(); });
  $('drive-now').addEventListener('click', runSync);
  $('drive-disconnect').addEventListener('click', function () { $('sync-disconnect').click(); });

  $('sync-precopy').addEventListener('click', function () {
    seal(localStorage.getItem(BEFORE_SYNC)).then(function (text) {
      exportFile('debts-before-sync-' + today() + '.json', text, 'application/json');
    });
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
    var cfg = syncConfig();
    if (!confirm('فصل المزامنة عن هذا الجهاز؟ بياناتك تبقى هنا وعلى Drive.' + (cfg.url === 'drive' ? '' : ' احفظ الرمز أولاً إذا بدك ترجع.'))) return;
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
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { refreshToday(); runSync(); autoCheckUpdate(); } });
  window.addEventListener('focus', refreshToday);
  // التطبيق المفتوح عبر منتصف الليل، وإعادة محاولة المزامنة الفاشلة
  setInterval(function () {
    refreshToday();
    if (!$('sync-flag').hidden && !document.hidden) runSync();
  }, 60000);
  $('salary-input').addEventListener('input', function () { salaryDirty = true; });
  $('f-date').addEventListener('input', function () { dateTouched = true; dateWarning(); });

  /* ---------- القائمة ---------- */
  // جهة القائمة حسب لغة الجهاز: العربية وأخواتها يمين، وغيرها يسار
  document.documentElement.dataset.side = /^(ar|he|iw|fa|ur|ps)\b/i.test(navigator.language || 'ar') ? 'right' : 'left';
  var views = Array.prototype.slice.call(document.querySelectorAll('[data-view]'));
  var navItems = Array.prototype.slice.call(document.querySelectorAll('#menu [data-go]'));
  var view = 'home';

  function setMenu(open) {
    $('menu').hidden = $('menu-shade').hidden = !open;
    $('menu-btn').setAttribute('aria-expanded', String(open));
    document.querySelector('main').inert = open;
    document.body.style.overflow = open ? 'hidden' : '';
    if (open) { guard(); (document.querySelector('#menu [aria-current]') || navItems[0]).focus(); }
  }
  // في المتصفح: زر الرجوع يعمل داخل التطبيق (أندرويد يستدعي appBack مباشرة)
  var guarded = false;
  function guard() {
    if (A || guarded) return;
    history.pushState(1, '');
    guarded = true;
  }
  window.addEventListener('popstate', function () {
    if (!guarded) return;
    guarded = false;
    if (window.appBack()) guard();
    else history.back();
  });
  // أي تبويب يضيء لكل شاشة
  var TAB_OF = { home: 'home', people: 'people', library: 'people', entries: 'entries', money: 'entries', settings: 'settings', custom: 'settings', projects: 'projects', section: 'projects', member: 'projects' };
  function markTab(name) {
    // حساب شخص معيّن يتبع «الأشخاص» لا «المعاملات»
    var tab = name === 'entries' && selected ? 'people' : name === 'cat' ? book.parent() : TAB_OF[name];
    Array.prototype.forEach.call(document.querySelectorAll('#tabs [data-tab]'), function (b) {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }
  function go(name) {
    if (name !== view) {
      // مغادرة شاشة التعديل تلغيه، والرسائل القديمة لا ترافقنا
      if (editingId && name !== 'form') { resetForm(); refreshToday(); renderEntries(); }
      ['form-error', 'form-ok', 'salary-msg', 'export-msg', 'backup-msg'].forEach(function (id) { $(id).textContent = ''; });
    }
    view = name;
    if (name === 'custom') custom.open();
    if (name === 'settings') fillSettings();
    if (name !== 'people') guard();
    views.forEach(function (s) { s.hidden = s.dataset.view.split(' ').indexOf(name) === -1; });
    if (name === 'home' && state) $('due-box').hidden = !upcoming().length;
    navItems.forEach(function (b) {
      if (b.dataset.go === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    document.body.dataset.screen = name;
    markTab(name);
    setMenu(false);
    updateHead();
    window.scrollTo(0, 0);
  }
  /* ---------- الشريط العلوي: رئيسي أو محادثة أو صفحة فرعية ---------- */
  function updateHead() {
    var name = '', sub = [], face = null, items = [];
    var text = function (id) { return $(id).textContent; };
    var copy = function (id) { return Array.prototype.map.call($(id).childNodes, function (n) { return n.cloneNode(true); }); };
    var reveal = function (id) { var n = $(id); if (n.tagName === 'DETAILS') n.open = true; n.scrollIntoView(); };
    var p = view === 'entries' && selectedPerson();
    if (p) {
      name = p.person;
      sub = [totalBalances(p)];
      items.push(['خيارات الحساب', function () { reveal('acc-more'); }]);
    } else if (view === 'member') {
      name = text('mb-title');
      sub = copy('mb-balance');
      items.push(['خيارات العضو', function () { if ($('mb-other-box').hidden) $('mb-more').click(); reveal('mb-other-box'); }]);
    } else if (view === 'section') {
      name = text('sec-title');
      sub = [text('sec-back-text')];
      face = 'group';
    } else if (view === 'cat' && book.parent() === 'projects') {
      name = text('cat-title').trim();
      sub = [text('grp-names')];
      face = 'group';
      items.push(['تعديل المجموعة', function () { reveal('cat-edit-box'); }]);
    }
    if (name && view === 'member') items.push(['إرسال كشف', function () { $('mb-send').click(); }]);
    var mode = name ? 'chat' : view === 'people' || view === 'projects' || view === 'home' ? 'main' : 'sub';
    document.body.dataset.head = mode;
    var item = document.querySelector('#menu [data-go="' + view + '"] .mt');
    $('page-title').textContent = mode !== 'sub' ? '' : view === 'cat' ? 'الفئة' : view === 'custom' ? 'الأيقونة والاسم' : item ? item.firstChild.textContent : '';
    $('chat-name').textContent = name;
    $('chat-sub').replaceChildren.apply($('chat-sub'), sub);
    var node = $('chat-face');
    node.className = 'face ' + (face ? 'av0' : name ? avatarClass(name) : '');
    if (face) node.replaceChildren(icon('users'));
    else node.textContent = name ? Array.from(name)[0] : '';
    $('menu-chat').replaceChildren.apply($('menu-chat'), items.map(function (x) {
      var b = el('button', '', x[0]);
      b.type = 'button';
      b.addEventListener('click', function () { setMenu(false); x[1](); });
      return b;
    }));
  }
  $('chat-back').addEventListener('click', function () { window.appBack(); });
  $('menu-eye').addEventListener('click', function () { setMenu(false); $('eye').click(); });
  $('search-btn').addEventListener('click', function () { $('acc-search').hidden = false; $('acc-search').focus(); });
  $('menu-btn').addEventListener('click', function () { setMenu($('menu').hidden); });
  $('menu-shade').addEventListener('click', function () { setMenu(false); $('menu-btn').focus(); });
  navItems.forEach(function (b) {
    b.addEventListener('click', function () {
      // «الحركات» من القائمة تعرض الكل لا آخر حساب
      if (b.dataset.go === 'entries' && selected) { selected = null; renderEntries(); }
      go(b.dataset.go);
    });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || $('menu').hidden) return;
    setMenu(false);
    $('menu-btn').focus();
  });
  // زر الرجوع في أندرويد: true إذا استهلكناه
  window.appBack = function () {
    if (window.Lock && window.Lock.locked()) return false; // لا شيء يُغلق والتطبيق مقفل
    // نافذة اختيار جهة الاتصال تفتح فوق نافذة واتساب، فتُغلق أولاً
    var dialog = document.querySelector('#pick-dialog[open], #contacts-dialog[open]') || document.querySelector('dialog[open]');
    if (dialog) dialog.close();
    else if (!$('menu').hidden) setMenu(false);
    else if (view === 'cat') go(book.parent());
    else if (view === 'section' || view === 'member') lists.back();
    else if (view === 'custom') go('settings');
    else if (editingId) { resetForm(); refreshToday(); render(); go('entries'); }
    else if (view === 'entries' && selected) { selected = null; renderEntries(); go('people'); }
    else if (view !== 'people') go('people');
    else return false;
    return true;
  };
  renderAuto();

  var custom = window.Custom({ A: A, $: $, go: go });

  var lists = window.Lists({
    L: L, X: X, A: A, C: C, $: $, el: el, num: num, ltr: ltr, today: today,
    state: function () { return state; },
    view: function () { return view; },
    sync: sync, save: save, render: render, go: go, masked: masked, guard: guard,
    fillAmount: fillAmount, isKept: isKept, amountOf: amountOf, refill: refill, confirmThousands: confirmThousands,
    decorate: decorate, statementName: statementName, ask: ask,
    sendFile: function (name, type, data, phone, app, person, say) { deliver(name, type, data, phone, app, person, say, null); },
    add: function (k, o) { book.add(k, o); guard(); },
    openList: function (id) { book.openCat(id); },
    currentList: function () { return book.current(); },
    setAvatar: setAvatar, avatarClass: avatarClass, dayLabel: dayLabel,
    moveRow: function (m, id) { return book.listRow(m, id); }
  });
  var book = window.Book({
    invoice: function (id) { openInvoice(id); },
    words: function (fils, cur) { return prefs().words && !prefs().hide ? L.amountWords(fils, cur) : ''; },
    debtReset: function () { debtPicked = null; groupTyped = false; fillGroups(); $('q-group').value = ''; $('mv-error').textContent = ''; showDebtLink(); },
    debtLink: showDebtLink,
    renderList: function (id) { lists.renderList(id); },
    L: L, X: X, A: A, $: $, el: el, num: num, today: today,
    state: function () { return state; },
    month: function () { return month; },
    view: function () { return view; },
    sync: sync, save: save, render: render, go: go, prefs: prefs, setPref: setPref,
    exportFile: exportFile, confirmThousands: confirmThousands,
    openAccount: openAccount, masked: masked, balanceText: balanceText,
    fillAmount: fillAmount, isKept: isKept, amountOf: amountOf, refill: refill, monthName: monthName,
    showMonth: function (m) { month = m; $('month').value = m; resetSalaryForm(); }, openQuick: function () { openQuick(); },
    icon: icon, ltr: ltr, guard: guard, avatarClass: avatarClass
  });
  // الزر العائم: محادثة جديدة أو مجموعة جديدة أو حركة جديدة حسب الشاشة
  $('tab-add').addEventListener('click', function () {
    if (view === 'people') { openQuick(); return; }
    if (view === 'projects') { $('proj-new').open = true; $('proj-new').scrollIntoView(); $('p-name').focus(); return; }
    sync();
    // من صفحة قائمة تُفتح الإضافة على القائمة نفسها
    book.add('expense', view === 'cat' ? { cat: book.current() } : {});
    guard();
  });
  go('people');
  // ما يتغيّر في الصفحة (اسم أو رصيد) ينعكس على الشريط
  new MutationObserver(updateHead).observe(document.querySelector('main'), { subtree: true, childList: true, characterData: true });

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
  migrateColor();
  applyPrefs();
  book.start();
  autoCheckUpdate();
  $('r-start').value = today();
  $('month').value = month;
  resetForm();
  resetSalaryForm();
  render();
  renderSync();
  syncHealth(false);
  runSync();
  autoBackup();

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
