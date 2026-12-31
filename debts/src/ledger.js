/* Pure ledger logic (no DOM). All money is an integer number of fils. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Ledger = factory();
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var MAX_FILS = 1e12; // 1,000,000,000 dinar
  var MAX_PERSON = 100;
  var MAX_NOTE = 500;
  var MAX_ENTRIES = 50000;
  var MAX_TEXT = 20000000;
  var MAX_CONTACTS = 5000;
  var APPS = ['wa', 'wab']; // واتساب، واتساب الأعمال
  var FORMATS = ['pdf', 'png', 'txt']; // صيغة الكشف المفضلة
  var MAX_SECTIONS = 500, MAX_MEMBERS = 3000, MAX_DUES = 50000;
  // الدمج يجمع قائمتين، فالقراءة تقبل أكثر من حد الإضافة حتى لا تُرفض نسخة مدمجة
  var LOAD = 10;
  // الدينار لا يُخزَّن في الحركة (غيابه = دينار)، فتبقى البيانات القديمة كما هي
  var CURRENCIES = { JOD: 'دينار', USD: 'دولار', SAR: 'ريال' };
  var OTHER = ['USD', 'SAR'];
  var PHONE_RE = /^[1-9]\d{7,14}$/;
  var INVISIBLE = /[\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
  var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  var MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  var has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  // Returns fils (zero allowed) or null.
  function parseMoney(str) {
    if (typeof str !== 'string') return null;
    var s = str.trim()
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); })
      .replace(/\u066B/g, '.')
      .replace(/\u066C/g, ',')
      .replace(INVISIBLE, '')
      .trim()
      // فاصلة وحيدة بعدها خانة أو خانتان هي فاصلة كسور (25,5 = 25.500)
      .replace(/^(\d+)[,\u060C](\d{1,2})$/, '$1.$2');
    var m = /^(\d+|[1-9]\d{0,2}(?:,\d{3})+)?(?:\.(\d{0,3}))?$/.exec(s);
    if (!m || !/\d/.test(s)) return null;
    var fils = Number((m[1] || '0').replace(/,/g, '')) * 1000 + Number(((m[2] || '') + '000').slice(0, 3));
    return fils <= MAX_FILS ? fils : null;
  }

  function parseAmount(str) {
    var f = parseMoney(str);
    return f > 0 ? f : null;
  }

  function formatAmount(fils) {
    var n = Math.abs(fils);
    var whole = String(Math.floor(n / 1000)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (fils < 0 ? '-' : '') + whole + '.' + String(1000 + (n % 1000)).slice(1);
  }

  function normalizeName(s) {
    return typeof s === 'string' ? s.normalize('NFC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim() : '';
  }

  // قص لا يشطر رمز إيموجي نصفين
  function cut(s, n) {
    var t = s.slice(0, n);
    return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t;
  }

  // مفتاح المقارنة فقط: يوحّد أ/ا و ة/ه و ى/ي والحركات والتطويل و«عبد الله»
  function nameKey(s) {
    return normalizeName(s).normalize('NFKD')
      .replace(/[\p{M}\u0640]/gu, '')
      .replace(/\u0671/g, '\u0627')
      .replace(/[\u0649\u06CC]/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u06A9/g, '\u0643')
      .toLowerCase()
      .replace(/(^| )\u0639\u0628\u062F /g, '$1\u0639\u0628\u062F')
      .trim();
  }

  function emptyState() {
    return { version: 1, salaryFrom: {}, salaries: {}, entries: [] };
  }

  function isMonth(m) { return typeof m === 'string' && MONTH_RE.test(m); }

  function isDate(d) {
    var m = typeof d === 'string' && DATE_RE.exec(d);
    if (!m) return false;
    var y = +m[1], mo = +m[2], day = +m[3];
    if (y < 1 || mo < 1 || mo > 12 || day < 1) return false;
    var leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  }

  // Validates raw form fields (everything except amount, which is already fils).
  function checkEntry(e) {
    if (e.type !== 'in' && e.type !== 'out') return 'اختر نوع الحوالة';
    if (!nameKey(e.person)) return 'اسم الشخص مطلوب';
    if (e.person.length > MAX_PERSON) return 'اسم الشخص طويل جداً';
    if (!Number.isInteger(e.amount) || e.amount <= 0 || e.amount > MAX_FILS) return 'المبلغ غير صحيح';
    if (!isDate(e.date)) return 'التاريخ غير صحيح';
    if (typeof e.note !== 'string') return 'الملاحظة غير صحيحة';
    if (e.note.length > MAX_NOTE) return 'الملاحظة طويلة جداً';
    if (e.cur !== undefined && OTHER.indexOf(e.cur) === -1) return 'العملة غير صحيحة';
    return null;
  }

  function buildEntry(id, type, person, amount, date, note, cur) {
    var e = {
      id: id,
      type: type,
      person: normalizeName(person),
      amount: amount,
      date: date,
      note: typeof note === 'string' ? note.trim() : note
    };
    if (cur && cur !== 'JOD') e.cur = cur;
    return e;
  }

  function fail(state, error) { return { ok: false, state: state, error: error }; }
  function success(state) { return { ok: true, state: state, error: null }; }
  function withEntries(state, entries) { return Object.assign({}, state, { entries: entries }); }

  function newId(entries) {
    var used = new Set(entries.map(function (e) { return e.id; }));
    var id;
    do {
      id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    } while (used.has(id));
    return id;
  }

  function addEntry(state, input) {
    var f = input || {};
    if (state.entries.length >= MAX_ENTRIES) return fail(state, 'وصلت للحد الأقصى من الحركات');
    var note = f.note === undefined || f.note === null ? '' : f.note;
    var e = buildEntry(newId(state.entries), f.type, f.person, parseAmount(f.amount), f.date, note, f.cur);
    var err = checkEntry(e);
    return err ? fail(state, err) : success(withEntries(state, state.entries.concat([e])));
  }

  function updateEntry(state, id, fields) {
    var old = state.entries.find(function (e) { return e.id === id; });
    if (!old) return fail(state, 'الحركة غير موجودة');
    var f = fields || {};
    var pick = function (k) { return f[k] === undefined ? old[k] : f[k]; };
    var amount = f.amount === undefined ? old.amount : parseAmount(f.amount);
    var next = buildEntry(old.id, pick('type'), pick('person'), amount, pick('date'), pick('note'), pick('cur'));
    var err = checkEntry(next);
    if (err) return fail(state, err);
    return success(withEntries(state, state.entries.map(function (e) { return e === old ? next : e; })));
  }

  function deleteEntry(state, id) {
    return withEntries(state, state.entries.filter(function (e) { return e.id !== id; }));
  }

  // onwards: الراتب يسري من هذا الشهر وطالع؛ وإلا لهذا الشهر وحده. الأشهر السابقة لا تتغير أبداً.
  function setSalary(state, amountString, month, onwards) {
    var fils = parseMoney(amountString);
    if (fils === null) return fail(state, 'قيمة الراتب غير صحيحة');
    if (!isMonth(month)) return fail(state, 'الشهر غير صحيح');
    var salaries = Object.assign({}, state.salaries);
    var salaryFrom = Object.assign({}, state.salaryFrom);
    if (onwards) {
      salaryFrom[month] = fils;
      delete salaries[month];
    } else {
      salaries[month] = fils;
    }
    return success(Object.assign({}, state, { salaries: salaries, salaryFrom: salaryFrom }));
  }

  function salaryFor(state, month) {
    if (has(state.salaries, month)) return state.salaries[month];
    var from = Object.keys(state.salaryFrom).filter(function (m) { return m <= month; }).sort().pop();
    return from ? state.salaryFrom[from] : 0;
  }

  // Largest absolute balance first, then by name. in/out/balance بالدينار، والعملات الأخرى في cur.
  function personBalances(state) {
    var map = new Map();
    state.entries.forEach(function (e) {
      var key = nameKey(e.person);
      var p = map.get(key);
      if (!p) map.set(key, p = { key: key, person: normalizeName(e.person), in: 0, out: 0, balance: 0, count: 0, cur: {} });
      var t = e.cur ? p.cur[e.cur] || (p.cur[e.cur] = { in: 0, out: 0, balance: 0 }) : p;
      t[e.type] += e.amount;
      t.balance = t.in - t.out;
      p.count++;
    });
    return Array.from(map.values()).sort(function (a, b) {
      return Math.abs(b.balance) - Math.abs(a.balance) || a.person.localeCompare(b.person, 'ar');
    });
  }

  // أيام مرّت على دين «إلي» بلا دفعة: من بدايته أو من آخر دفعة منه. 0 = لا دين عليه
  function overdueDays(state, key, today) {
    var run = {}, since = {};
    state.entries.filter(function (e) { return nameKey(e.person) === key; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      .forEach(function (e) {
        var c = e.cur || 'JOD';
        run[c] = (run[c] || 0) + (e.type === 'in' ? e.amount : -e.amount);
        if (run[c] >= 0) delete since[c];
        else if (!since[c] || e.type === 'in') since[c] = e.date;
      });
    var day = function (d) { return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000; };
    return Object.keys(since).reduce(function (max, c) { return Math.max(max, day(today) - day(since[c])); }, 0);
  }

  // [العملة، {in,out,balance}] لكل عملة استُعملت مع الشخص؛ الدينار أولاً
  function currenciesOf(p) {
    var list = OTHER.filter(function (c) { return p.cur[c]; }).map(function (c) { return [c, p.cur[c]]; });
    if (p.in || p.out || !list.length) list.unshift(['JOD', { in: p.in, out: p.out, balance: p.balance }]);
    return list;
  }

  function totals(state, currency) {
    return personBalances(state).reduce(function (t, p) {
      var b = !currency || currency === 'JOD' ? p.balance : p.cur[currency] ? p.cur[currency].balance : 0;
      if (b > 0) t.iOwe += b;
      else t.owedToMe -= b;
      return t;
    }, { iOwe: 0, owedToMe: 0 });
  }

  function usedCurrencies(state) {
    return ['JOD'].concat(OTHER.filter(function (c) {
      return state.entries.some(function (e) { return e.cur === c; });
    }));
  }

  // الأحدث أولاً: [{month, cur, in, out}]
  function monthlyTotals(state) {
    var map = new Map();
    state.entries.forEach(function (e) {
      var month = e.date.slice(0, 7), cur = e.cur || 'JOD', k = month + ' ' + cur;
      var row = map.get(k);
      if (!row) map.set(k, row = { month: month, cur: cur, in: 0, out: 0 });
      row[e.type] += e.amount;
    });
    return Array.from(map.values()).sort(function (a, b) {
      return a.month < b.month ? 1 : a.month > b.month ? -1 : a.cur < b.cur ? -1 : 1;
    });
  }

  function hashText(s) {
    var a = 2166136261, b = 5381, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 16777619) >>> 0;
      b = (Math.imul(b, 33) ^ c) >>> 0;
    }
    return a.toString(36) + '-' + b.toString(36);
  }

  // إغلاق الرصيد: حوالة معاكسة لكل عملة عليها رصيد. toPerson: يُنقل الرصيد إلى حسابه بدل تسديده.
  function settle(state, person, date, toPerson) {
    var find = function (name) {
      var key = nameKey(name);
      return personBalances(state).filter(function (x) { return x.key === key; })[0];
    };
    var p = find(person);
    if (!p) return fail(state, 'الحساب غير موجود');
    var to = null;
    if (toPerson !== undefined) {
      if (!nameKey(toPerson)) return fail(state, 'اسم الحساب الآخر مطلوب');
      if (nameKey(toPerson) === p.key) return fail(state, 'اختر حساباً غير هذا الحساب');
      var other = find(toPerson);
      to = other ? other.person : toPerson;
    }
    var next = state, error = null, changed = false;
    currenciesOf(p).forEach(function (pair) {
      var balance = pair[1].balance;
      if (!balance || error) return;
      var seed = p.key + '|' + pair[0] + '|' + state.entries.filter(function (e) {
        return nameKey(e.person) === p.key && (e.cur || 'JOD') === pair[0];
      }).map(function (e) { return e.id; }).sort().join(',');
      var add = function (name, type, note, side) {
        var res = addEntry(next, {
          type: type, person: name, date: date, cur: pair[0], note: note.slice(0, MAX_NOTE),
          amount: formatAmount(Math.abs(balance)).replace(/,/g, '')
        });
        if (!res.ok) error = res.error;
        else {
          var id = 'st-' + hashText(seed) + side;
          if (!next.entries.some(function (e) { return e.id === id; })) res.state.entries[res.state.entries.length - 1].id = id;
        }
        next = res.state;
      };
      // رصيد موجب (عليّ له) يُغلق بحوالة مني
      add(p.person, balance > 0 ? 'out' : 'in', to ? 'تحويل الرصيد إلى حساب ' + to : 'إغلاق الرصيد', 'a');
      if (to) add(to, balance > 0 ? 'in' : 'out', 'تحويل الرصيد من حساب ' + p.person, 'b');
      changed = true;
    });
    if (error) return fail(state, error);
    return changed ? success(next) : fail(state, 'الحساب مسدد، لا يوجد رصيد');
  }

  // حاسبة المبلغ: + − × ÷ بأولوية الضرب والقسمة. تُرجع نص المبلغ أو null.
  function calculate(expr) {
    var s = String(expr).replace(/[\s\u200B-\u200F\u2066-\u2069]/g, '')
      .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
    var parts = s.split(/([+\-*\/])/);
    var sum = 0, term = null, sign = 1;
    for (var i = 0; i < parts.length; i += 2) {
      var v = parseMoney(parts[i]);
      if (v === null) return null;
      var op = parts[i - 1];
      if (op === '*') term = term * (v / 1000);
      else if (op === '/') { if (!v) return null; term = term / (v / 1000); }
      else {
        if (term !== null) sum += sign * Math.round(term);
        sign = op === '-' ? -1 : 1;
        term = v;
      }
    }
    sum += sign * Math.round(term);
    return sum > 0 && sum <= MAX_FILS ? formatAmount(sum).replace(/,/g, '') : null;
  }

  function monthSummary(state, month) {
    var sum = { in: 0, out: 0 };
    state.entries.forEach(function (e) {
      if (!e.cur && e.date.slice(0, 7) === month) sum[e.type] += e.amount;
    });
    var salary = salaryFor(state, month);
    var t = moveTotals(movesList(state, month));
    return { salary: salary, in: sum.in, out: sum.out, income: t.income, expense: t.expense,
      remaining: salary + sum.in - sum.out + t.income - t.expense };
  }

  /* ---------- جهات الاتصال ---------- */
  // أرقام دولية بلا + (كما يريدها واتساب). الأردني المحلي 07[789]xxxxxxx، وغيره يحتاج + أو 00.
  function normalizePhone(str) {
    if (typeof str !== 'string' || str.length > 40) return null;
    var s = str
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); })
      .replace(/\uFF0B/g, '+')
      .replace(INVISIBLE, '')
      .replace(/\(0\)/, '')
      .replace(/[\s().\/\-\u2010-\u2015\u2212]/g, '');
    if (!/^\+?\d+$/.test(s)) return null;
    var international = s[0] === '+' || s.slice(0, 2) === '00';
    var d = s.replace(/^(\+|00)/, '');
    if (!international) {
      if (/^07[789]\d{7}$/.test(d)) return '962' + d.slice(1);
      if (d.slice(0, 3) !== '962') return null;
    }
    if (d.slice(0, 4) === '9620') d = '962' + d.slice(4);
    if (d.slice(0, 3) === '962') return /^962(7[789]\d{7}|[2356]\d{7})$/.test(d) ? d : null;
    return PHONE_RE.test(d) ? d : null;
  }

  // لما يكتبه المستخدم فقط (لا للبيانات المحفوظة): صفر الخط الداخلي بعد رمز الدولة خطأ
  function inputPhone(str) {
    var d = normalizePhone(str);
    return d && !/^(20|44|49|90|9[67]\d)0/.test(d) ? d : null;
  }

  // المفاتيح من أسماء المستخدم (قد تكون __proto__)، لذلك نبني الكائن بـ fromEntries دائماً
  function withContacts(state, map) {
    var next = Object.assign({}, state);
    if (map.size) next.contacts = Object.fromEntries(map);
    else delete next.contacts;
    return next;
  }

  function toMap(o) { return new Map(Object.entries(o || {})); }

  function contactFor(state, person) {
    var key = nameKey(person);
    return state.contacts && has(state.contacts, key) ? state.contacts[key] : null;
  }

  // تفضيلات الإرسال (sms, fmt) تبقى مع تغيير الرقم
  function setContact(state, person, phone, app) {
    var name = normalizeName(person), key = nameKey(name);
    if (!key || name.length > MAX_PERSON) return fail(state, 'اسم الشخص مطلوب');
    var digits = inputPhone(phone);
    if (!digits) return fail(state, 'رقم الهاتف غير صحيح. مثال: 0791234567 أو +962791234567');
    if (APPS.indexOf(app) === -1) return fail(state, 'اختر واتساب أو واتساب الأعمال');
    var map = toMap(state.contacts);
    var old = map.get(key) || {};
    map.set(key, contactRecord({ name: name, phone: digits, app: app, sms: old.sms, fmt: old.fmt }));
    if (map.size > MAX_CONTACTS) return fail(state, 'وصلت للحد الأقصى من جهات الاتصال');
    return success(withContacts(state, map));
  }

  function contactRecord(o) {
    var c = { name: o.name, phone: o.phone, app: o.app };
    if (o.sms) c.sms = true;
    if (o.fmt) c.fmt = o.fmt;
    return c;
  }

  // القناة المفضلة (wa | wab | sms) وصيغة الكشف، لمن له رقم
  function setSending(state, person, channel, fmt) {
    var c = contactFor(state, person);
    if (!c) return fail(state, 'اربط رقم الجوال أولاً');
    if (channel !== 'sms' && APPS.indexOf(channel) === -1) return fail(state, 'قناة الإرسال غير صحيحة');
    if (FORMATS.indexOf(fmt) === -1) return fail(state, 'صيغة الكشف غير صحيحة');
    var map = toMap(state.contacts);
    map.set(nameKey(person), contactRecord({ name: c.name, phone: c.phone, app: channel === 'sms' ? c.app : channel,
      sms: channel === 'sms', fmt: fmt }));
    return success(withContacts(state, map));
  }
  // الرسالة النصية لا تحمل ملفاً
  function sendingFor(state, person) {
    var c = contactFor(state, person);
    if (!c) return null;
    return { phone: c.phone, channel: c.sms ? 'sms' : c.app, fmt: c.sms ? 'txt' : c.fmt || 'pdf' };
  }

  function removeContact(state, person) {
    var map = toMap(state.contacts);
    map.delete(nameKey(person));
    return withContacts(state, map);
  }

  function isContacts(o) {
    return isObject(o) && Object.keys(o).length <= MAX_CONTACTS * LOAD && Object.keys(o).every(function (k) {
      var c = o[k];
      var keys = ['name', 'phone', 'app'];
      ['sms', 'fmt'].forEach(function (k) { if (isObject(c) && has(c, k)) keys.push(k); });
      return hasExactKeys(c, keys) && (!has(c, 'sms') || c.sms === true) && (!has(c, 'fmt') || FORMATS.indexOf(c.fmt) !== -1) && typeof c.name === 'string' && c.name.length <= MAX_PERSON &&
        k !== '' && nameKey(c.name) === k && typeof c.phone === 'string' && PHONE_RE.test(c.phone) &&
        normalizePhone('+' + c.phone) === c.phone && APPS.indexOf(c.app) !== -1;
    });
  }

  // ترتيب مفاتيح ثابت حتى تصح المقارنة عند الدمج
  function contactsMap(state) {
    return new Map(Object.entries((state && state.contacts) || {}).map(function (kv) {
      return [kv[0], contactRecord(kv[1])];
    }));
  }

  /* ---------- إعدادات الحساب: المجموعة والسقف ---------- */
  // accounts: {مفتاح الاسم: {name, group?, capIn?, capOut?}}. ‏capIn أقصى ما يكون له عليّ، ‏capOut أقصى ما يكون لي عليه (بالفلس، دينار)
  var MAX_BOOK = 40, MAX_GROUPS = 100;
  function accountRecord(o) {
    var a = { name: o.name };
    if (o.group) a.group = o.group;
    if (o.capIn) a.capIn = o.capIn;
    if (o.capOut) a.capOut = o.capOut;
    return a;
  }
  function accountsMap(state) {
    return new Map(Object.entries((state && state.accounts) || {}).map(function (kv) { return [kv[0], accountRecord(kv[1])]; }));
  }
  function withAccounts(state, map) {
    var next = Object.assign({}, state);
    if (map.size) next.accounts = Object.fromEntries(map);
    else delete next.accounts;
    return next;
  }
  function accountFor(state, person) {
    var key = nameKey(person);
    return state.accounts && has(state.accounts, key) ? state.accounts[key] : null;
  }
  function groupName(text) { return cut(normalizeName(String(text || '')), MAX_BOOK).trim(); }
  // change: {group, capIn, capOut}؛ الغائب يبقى، والفارغ أو الصفر يحذف
  function setAccount(state, person, change) {
    var name = normalizeName(person), key = nameKey(name);
    if (!key || name.length > MAX_PERSON) return fail(state, 'اسم الشخص مطلوب');
    var map = accountsMap(state), next = Object.assign({}, map.get(key), { name: name });
    if (change.group !== undefined) next.group = groupName(change.group);
    var bad = false;
    ['capIn', 'capOut'].forEach(function (k) {
      if (change[k] === undefined) return;
      var text = String(change[k]).trim();
      var fils = !text || /^[0٠.,٫]+$/.test(text) ? 0 : parseAmount(text);
      if (fils === null) bad = true;
      else next[k] = fils;
    });
    if (bad) return fail(state, 'سقف غير صحيح');
    var record = accountRecord(next);
    if (Object.keys(record).length > 1) map.set(key, record);
    else map.delete(key);
    if (map.size > MAX_CONTACTS) return fail(state, 'وصلت للحد الأقصى من الحسابات');
    return success(withAccounts(state, map));
  }
  function groupsMap(state) { return new Map(Object.entries((state && state.groups) || {})); }
  function withGroups(state, map) {
    var next = Object.assign({}, state);
    if (map.size) next.groups = Object.fromEntries(map);
    else delete next.groups;
    return next;
  }
  function addGroup(state, text) {
    var name = groupName(text), map = groupsMap(state);
    if (!name) return fail(state, 'اسم الدفتر مطلوب');
    map.set(nameKey(name), name);
    if (map.size > MAX_GROUPS) return fail(state, 'وصلت للحد الأقصى من الدفاتر');
    return success(withGroups(state, map));
  }
  function isGroups(o) {
    return isObject(o) && Object.keys(o).length > 0 && Object.keys(o).length <= MAX_GROUPS * LOAD && Object.keys(o).every(function (k) {
      return typeof o[k] === 'string' && !!o[k] && groupName(o[k]) === o[k] && nameKey(o[k]) === k;
    });
  }
  function groupNames(state) {
    var names = new Map(groupsMap(state));
    Object.values(state.accounts || {}).forEach(function (a) { if (a.group) names.set(nameKey(a.group), a.group); });
    return Array.from(names.values()).sort(function (a, b) { return a.localeCompare(b, 'ar'); });
  }
  // to فارغ: تُحل المجموعة ويبقى أشخاصها وسقوفهم
  function renameGroup(state, from, to) {
    var key = nameKey(from), name = groupName(to), map = accountsMap(state);
    Array.from(map).forEach(function (kv) {
      if (!kv[1].group || nameKey(kv[1].group) !== key) return;
      var record = accountRecord(Object.assign({}, kv[1], { group: name }));
      if (Object.keys(record).length > 1) map.set(kv[0], record);
      else map.delete(kv[0]);
    });
    var groups = groupsMap(state);
    if (groups.delete(key) && name) groups.set(nameKey(name), name);
    return success(withGroups(withAccounts(state, map), groups));
  }
  // هل تتجاوز حركة جديدة (أو معدلة) سقف الحساب؟ بالدينار فقط
  function overCap(state, person, type, amount) {
    var a = accountFor(state, person);
    if (!a || !amount) return null;
    var p = personBalances(state).filter(function (x) { return x.key === nameKey(person); })[0];
    var jod = p && currenciesOf(p).filter(function (x) { return x[0] === 'JOD'; })[0];
    var balance = (jod ? jod[1].balance : 0) + (type === 'in' ? amount : -amount);
    var cap = type === 'in' ? a.capIn : a.capOut;
    return cap && Math.abs(balance) > cap && (balance > 0) === (type === 'in') ? { cap: cap, balance: balance } : null;
  }
  function isAccounts(o) {
    return isObject(o) && Object.keys(o).length > 0 && Object.keys(o).length <= MAX_CONTACTS * LOAD && Object.keys(o).every(function (k) {
      var a = o[k], keys = ['name'];
      ['group', 'capIn', 'capOut'].forEach(function (f) { if (isObject(a) && has(a, f)) keys.push(f); });
      return keys.length > 1 && hasExactKeys(a, keys) && typeof a.name === 'string' && a.name.length <= MAX_PERSON && k !== '' && nameKey(a.name) === k &&
        (!has(a, 'group') || (typeof a.group === 'string' && !!a.group && groupName(a.group) === a.group)) &&
        ['capIn', 'capOut'].every(function (f) { return !has(a, f) || (Number.isInteger(a[f]) && a[f] > 0 && a[f] <= MAX_FILS); });
    });
  }

  /* ---------- المبلغ كتابةً ---------- */
  var ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
  var TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  var HUNDREDS = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];
  function under1000(n) {
    var parts = [], h = Math.floor(n / 100), r = n % 100;
    if (h) parts.push(HUNDREDS[h]);
    if (r >= 20) parts.push((r % 10 ? ONES[r % 10] + ' و' : '') + TENS[Math.floor(r / 10)]);
    else if (r) parts.push(ONES[r]);
    return parts.join(' و');
  }
  // [مفرد، مثنى، جمع (3-10)، تمييز منصوب (11-99)]
  function counted(n, forms) {
    var r = n % 100;
    if (n === 1) return forms[0];
    if (n === 2) return forms[1];
    var word = r >= 3 && r <= 10 ? forms[2] : r >= 11 ? forms[3] : forms[0];
    return under1000(n) + ' ' + word;
  }
  var MONEY_WORDS = { JOD: ['دينار', 'ديناران', 'دنانير', 'ديناراً'], USD: ['دولار', 'دولاران', 'دولارات', 'دولاراً'], SAR: ['ريال', 'ريالان', 'ريالات', 'ريالاً'] };
  function amountWords(fils, cur) {
    if (!Number.isInteger(fils) || fils <= 0) return '';
    var whole = Math.floor(fils / 1000), part = fils % 1000, forms = MONEY_WORDS[cur || 'JOD'], out = [];
    var millions = Math.floor(whole / 1e6), thousands = Math.floor(whole / 1000) % 1000, rest = whole % 1000;
    if (millions >= 1000) return '';
    if (millions) out.push(counted(millions, ['مليون', 'مليونان', 'ملايين', 'مليوناً']));
    if (thousands) out.push(counted(thousands, ['ألف', 'ألفان', 'آلاف', 'ألفاً']));
    if (rest) out.push(counted(rest, forms));
    var text = out.join(' و');
    if (whole && !rest) text += ' ' + forms[0];
    var cents = (cur || 'JOD') === 'JOD' ? part + ' فلس' : part / 1000 + ' ' + forms[0];
    return [text, part ? cents : ''].filter(Boolean).join(' و');
  }

  /* ---------- دمج جهازين ---------- */
  // base: آخر نسخة اتفق عليها هذا الجهاز مع السحابة (null في أول مزامنة).
  // ما لم يتغير هنا نأخذه من السحابة، والعكس. عند التعارض: التعديل يغلب الحذف، وإلا يبقى ما على هذا الجهاز.
  function mergeMaps(base, local, remote) {
    var out = new Map();
    var keys = new Set(Array.from(local.keys()).concat(Array.from(remote.keys())));
    keys.forEach(function (k) {
      var b = base.get(k), l = local.get(k), r = remote.get(k);
      var same = function (x, y) { return JSON.stringify(x) === JSON.stringify(y); };
      var v = same(l, b) ? r : same(r, b) ? l : l === undefined ? r : l;
      if (v !== undefined) out.set(k, v);
    });
    return out;
  }

  function byId(state) {
    return new Map((state ? state.entries : []).map(function (e) {
      // ترتيب مفاتيح ثابت حتى تصح المقارنة
      var o = { id: e.id, type: e.type, person: e.person, amount: e.amount, date: e.date, note: e.note };
      if (e.cur) o.cur = e.cur;
      return [e.id, o];
    }));
  }

  function mergeStates(base, local, remote) {
    var salary = function (k) {
      return Object.fromEntries(mergeMaps(toMap(base && base[k]), toMap(local[k]), toMap(remote[k])));
    };
    var merged = withRecurring(withContacts({
      version: 1,
      salaryFrom: salary('salaryFrom'),
      salaries: salary('salaries'),
      entries: Array.from(mergeMaps(byId(base), byId(local), byId(remote)).values())
    }, mergeMaps(contactsMap(base), contactsMap(local), contactsMap(remote))),
    Array.from(mergeMaps(recurringMap(base), recurringMap(local), recurringMap(remote)).values()));
    merged = withAccounts(merged, mergeMaps(accountsMap(base), accountsMap(local), accountsMap(remote)));
    merged = withGroups(merged, mergeMaps(groupsMap(base), groupsMap(local), groupsMap(remote)));
    [['cats', buildCat], ['moves', buildMove]].forEach(function (p) {
      merged = withList(merged, p[0], Array.from(mergeMaps(listMap(base, p[0], p[1]), listMap(local, p[0], p[1]), listMap(remote, p[0], p[1])).values()));
    });
    [['sections', buildSection], ['members', buildMember], ['dues', buildDue]].forEach(function (p) {
      merged = withList(merged, p[0], Array.from(mergeMaps(listMap(base, p[0], p[1]), listMap(local, p[0], p[1]), listMap(remote, p[0], p[1])).values()));
    });
    // مشروع حُذف على جهاز وأُضيفت له حركة على آخر: تبقى الحركة بلا مشروع
    var ids = new Set((merged.cats || []).map(function (c) { return c.id; }));
    if (merged.moves) merged.moves = merged.moves.map(function (m) {
      if (!m.proj || ids.has(m.proj)) return m;
      var copy = buildMove(m);
      delete copy.proj;
      return copy;
    });
    return repair(merged, [local, remote, base]);
  }

  function canonical(state) {
    var sorted = function (o) { return Object.keys(o).sort().map(function (k) { return [k, o[k]]; }); };
    var entries = Array.from(byId(state).values()).sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    var contacts = Array.from(contactsMap(state)).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    var recurring = Array.from(recurringMap(state)).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    var accounts = Array.from(accountsMap(state)).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    var groups = Array.from(groupsMap(state)).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    var byKey = function (key, build) { return Array.from(listMap(state, key, build)).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; }); };
    return JSON.stringify([sorted(state.salaryFrom), sorted(state.salaries), entries, contacts, accounts, groups, recurring, byKey('cats', buildCat), byKey('moves', buildMove),
      byKey('sections', buildSection), byKey('members', buildMember), byKey('dues', buildDue)]);
  }

  function sameData(a, b) { return canonical(a) === canonical(b); }

  // الإصدار 2 فقط عند وجود عملة غير الدينار، حتى ترفضه النسخ القديمة بـ«حدّث» بدل أن تقرأه خطأ
  function serialize(state) {
    // والإصدار 3 عند وجود عناصر متكررة، للسبب نفسه
    // الصيغة 5 عند وجود نوع فئة كتبه المستخدم أو قيمة عقد أو اتجاه أو لون لفئة أو حركة مربوطة بمشروع
    var v = hasClients(state) ? 8 : hasProjectNumber(state) ? 7 : hasDeals(state) ? 6 : needsFive(state) ? 5 : state.cats || state.moves ? 4 : state.recurring ? 3 : state.entries.some(function (e) { return e.cur; }) ? 2 : 1;
    return JSON.stringify(Object.assign({}, state, { version: v }));
  }

  function hasDeals(state) { return Array.isArray(state.dues) && state.dues.some(function (d) { return !!(d && d.deal); }); }

  function hasClients(state) { return Array.isArray(state.members) && state.members.some(function (m) { return !!(m && m.client); }); }

  function needsFive(state) {
    return (state.cats || []).some(function (c) { return !has(GROUPS, c.group) || !!c.contract || !!c.flow || !!c.color; }) ||
      (state.moves || []).some(function (m) { return !!(m.proj || m.mem || m.sec); }) ||
      !!(state.sections || state.members || state.dues || state.accounts || state.groups) ||
      Object.keys(state.contacts || {}).some(function (k) { return !!(state.contacts[k].sms || state.contacts[k].fmt); });
  }

  function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  function hasExactKeys(o, keys) {
    return isObject(o) && Object.keys(o).length === keys.length &&
      keys.every(function (k) { return has(o, k); });
  }

  function isSalary(v) { return Number.isInteger(v) && v >= 0 && v <= MAX_FILS; }

  function isStoredEntry(e) {
    var keys = ['id', 'type', 'person', 'amount', 'date', 'note'];
    if (isObject(e) && has(e, 'cur')) keys.push('cur');
    return hasExactKeys(e, keys) && (!has(e, 'cur') || OTHER.indexOf(e.cur) !== -1) &&
      typeof e.id === 'string' && ID_RE.test(e.id) &&
      typeof e.person === 'string' && checkEntry(e) === null;
  }

  function isSalaryMap(o) {
    return isObject(o) && Object.keys(o).every(function (m) { return isMonth(m) && isSalary(o[m]); });
  }

  function deserialize(text) {
    var bad = function (msg) { return fail(null, msg); };
    if (typeof text !== 'string') return bad('الملف غير صالح');
    if (text.length > MAX_TEXT) return bad('الملف كبير جداً');
    var d;
    try {
      d = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (err) {
      return bad('الملف ليس بصيغة JSON صحيحة');
    }
    if (isObject(d) && d.version > 8) {
      return Object.assign(bad('البيانات من إصدار أحدث من التطبيق. حدّث الصفحة.'), { newer: true });
    }
    var keys = ['version', 'salaryFrom', 'salaries', 'entries'];
    // contacts اختياري: البيانات القديمة لا تحتويه
    if (isObject(d) && has(d, 'contacts')) keys.push('contacts');
    if (isObject(d) && has(d, 'recurring')) keys.push('recurring');
    if (isObject(d) && has(d, 'cats')) keys.push('cats');
    if (isObject(d) && has(d, 'moves')) keys.push('moves');
    ['sections', 'members', 'dues', 'accounts', 'groups'].forEach(function (k) { if (isObject(d) && has(d, k)) keys.push(k); });
    if (!hasExactKeys(d, keys)) return bad('بنية الملف غير صحيحة');
    if ([1, 2, 3, 4, 5, 6, 7, 8].indexOf(d.version) === -1) return bad('إصدار الملف غير مدعوم');
    if (has(d, 'cats') && !isCats(d.cats)) return bad('بيانات الفئات غير صحيحة');
    if (has(d, 'moves') && !isMoves(d.moves)) return bad('بيانات المصاريف غير صحيحة');
    if (has(d, 'sections') && !isRecords(d.sections, MAX_SECTIONS * LOAD, buildSection, checkSection)) return bad('بيانات الأقسام غير صحيحة');
    if (has(d, 'members') && !isRecords(d.members, MAX_MEMBERS * LOAD, buildMember, checkMember)) return bad('بيانات أشخاص القوائم غير صحيحة');
    if (has(d, 'dues') && !isRecords(d.dues, MAX_DUES * LOAD, buildDue, checkDue)) return bad('بيانات المستحقات غير صحيحة');
    if (has(d, 'contacts') && !isContacts(d.contacts)) return bad('بيانات جهات الاتصال غير صحيحة');
    if (has(d, 'accounts') && !isAccounts(d.accounts)) return bad('بيانات الحسابات غير صحيحة');
    if (has(d, 'groups') && !isGroups(d.groups)) return bad('بيانات الدفاتر غير صحيحة');
    // رقم الصيغة تحدده البيانات نفسها
    var more = has(d, 'cats') || has(d, 'moves');
    if (hasClients(d) ? d.version !== 8 : hasProjectNumber(d) ? d.version !== 7 : hasDeals(d) ? d.version !== 6 : needsFive(d) ? d.version !== 5 : d.version !== (more ? 4 : has(d, 'recurring') ? 3 : d.version === 2 ? 2 : 1)) return bad('بنية الملف غير صحيحة');
    d.version = 1;
    if (!isSalaryMap(d.salaryFrom) || !isSalaryMap(d.salaries)) return bad('بيانات الراتب غير صحيحة');
    if (!Array.isArray(d.entries) || d.entries.length > MAX_ENTRIES) return bad('قائمة الحركات غير صحيحة');
    var ids = new Set();
    for (var i = 0; i < d.entries.length; i++) {
      var e = d.entries[i];
      if (!isStoredEntry(e) || ids.has(e.id)) return bad('حركة غير صالحة رقم ' + (i + 1));
      e.person = normalizeName(e.person);
      ids.add(e.id);
    }
    if (has(d, 'recurring') && !isRecurring(d.recurring)) return bad('بيانات العناصر المتكررة غير صحيحة');
    return success(d);
  }

  /* ---------- العناصر المتكررة ---------- */
  var MAX_RECURRING = 200;
  var FREQS = ['month', 'week'];

  // الشهري يحافظ على يوم البداية: 31 كانون الثاني ← 28 شباط ← 31 آذار
  function nextDate(start, current, freq) {
    var y = +current.slice(0, 4), m = +current.slice(5, 7), d = +current.slice(8, 10);
    if (freq === 'week') return new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
    if (++m > 12) { m = 1; y++; }
    var day = Math.min(+start.slice(8, 10), new Date(Date.UTC(y, m, 0)).getUTCDate());
    return y + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }

  function buildRecurring(o) {
    var r = {
      id: o.id, type: o.type, person: normalizeName(o.person), amount: o.amount, freq: o.freq,
      start: o.start, next: o.next, note: typeof o.note === 'string' ? o.note.trim() : ''
    };
    if (o.cur && o.cur !== 'JOD') r.cur = o.cur;
    return r;
  }

  function checkRecurring(r) {
    var e = { type: r.type, person: r.person, amount: r.amount, date: r.start, note: r.note };
    if (r.cur !== undefined) e.cur = r.cur;
    if (FREQS.indexOf(r.freq) === -1) return 'اختر التكرار';
    if (!isDate(r.next)) return 'التاريخ غير صحيح';
    return checkEntry(e);
  }

  function withRecurring(state, list) {
    var next = Object.assign({}, state);
    if (list.length) next.recurring = list;
    else delete next.recurring;
    return next;
  }

  function addRecurring(state, input) {
    var f = input || {}, list = state.recurring || [];
    if (list.length >= MAX_RECURRING) return fail(state, 'وصلت للحد الأقصى من العناصر المتكررة');
    var r = buildRecurring({ id: newId(list), type: f.type, person: f.person, amount: parseAmount(f.amount),
      freq: f.freq, start: f.start, next: f.start, note: f.note, cur: f.cur });
    var err = checkRecurring(r);
    return err ? fail(state, err) : success(withRecurring(state, list.concat([r])));
  }

  function removeRecurring(state, id) {
    return withRecurring(state, (state.recurring || []).filter(function (r) { return r.id !== id; }));
  }

  function dueRecurring(state, today) {
    return (state.recurring || []).filter(function (r) { return r.next <= today; })
      .sort(function (a, b) { return a.next < b.next ? -1 : a.next > b.next ? 1 : 0; });
  }

  // record: يسجّل حركة الموعد المستحق ثم ينتقل للموعد التالي. معرّفها ثابت فلا تتكرر بين جهازين
  function advanceRecurring(state, id, record) {
    var r = (state.recurring || []).filter(function (x) { return x.id === id; })[0];
    if (!r) return fail(state, 'العنصر غير موجود');
    var entries = state.entries, entryId = 'rc-' + r.id + '-' + r.next;
    if (record && !entries.some(function (e) { return e.id === entryId; })) {
      if (entries.length >= MAX_ENTRIES) return fail(state, 'وصلت للحد الأقصى من الحركات');
      entries = entries.concat([buildEntry(entryId, r.type, r.person, r.amount, r.next, r.note, r.cur)]);
    }
    var moved = buildRecurring(Object.assign({}, r, { next: nextDate(r.start, r.next, r.freq) }));
    return success(withRecurring(withEntries(state, entries), state.recurring.map(function (x) { return x === r ? moved : x; })));
  }

  function isRecurring(list) {
    var ids = new Set();
    return Array.isArray(list) && list.length > 0 && list.length <= MAX_RECURRING * LOAD && list.every(function (r) {
      var keys = ['id', 'type', 'person', 'amount', 'freq', 'start', 'next', 'note'];
      if (isObject(r) && has(r, 'cur')) keys.push('cur');
      if (!hasExactKeys(r, keys) || (has(r, 'cur') && OTHER.indexOf(r.cur) === -1) || typeof r.id !== 'string' ||
          !/^[A-Za-z0-9_-]{1,40}$/.test(r.id) || ids.has(r.id) || typeof r.person !== 'string' || checkRecurring(r) !== null) return false;
      ids.add(r.id);
      return true;
    });
  }

  function recurringMap(state) {
    return new Map(((state && state.recurring) || []).map(function (r) { return [r.id, buildRecurring(r)]; }));
  }

  /* ---------- الفئات والمصاريف والدخل ---------- */
  var MAX_CATS = 300, MAX_MOVES = 50000;
  // القيم المحجوزة. أي نص آخر هو نوع كتبه المستخدم
  var GROUPS = { project: 'القوائم', merchant: 'التجار', general: 'مصاريف ودخل عام' };
  var MAX_GROUP = 40;
  var GROUP_WORDS = { project: ['قائمة', 'قوائم', 'القوائم', 'مشروع', 'مشاريع', 'المشاريع'], merchant: ['تاجر', 'تجار', 'التجار'], general: ['عام', 'مصاريف ودخل عام'] };
  function groupLabel(g) { return has(GROUPS, g) ? GROUPS[g] : g; }
  // ما يكتبه المستخدم ← قيمة محفوظة: «تاجر» = merchant، وغير المعروف يبقى نصه
  function groupValue(text) {
    var key = nameKey(text);
    if (!key) return 'general';
    var found = Object.keys(GROUP_WORDS).filter(function (g) {
      return g === key || GROUP_WORDS[g].some(function (w) { return nameKey(w) === key; });
    })[0];
    return found || normalizeName(text);
  }
  var KINDS = { expense: 'مصروف', income: 'دخل' };
  // ألوان الفئات: يُحفظ المفتاح فقط. بلا لون محفوظ يُشتق من المعرّف فيبقى ثابتاً
  var CAT_COLORS = ['indigo', 'emerald', 'amber', 'red', 'violet', 'cyan', 'pink', 'lime', 'orange', 'teal', 'blue', 'purple'];
  function catColor(c) {
    if (c.color) return c.color;
    var h = 0, id = String(c.id);
    for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return CAT_COLORS[h % CAT_COLORS.length];
  }

  function buildCat(o) {
    var c = { id: o.id, name: normalizeName(o.name), group: o.group };
    if (o.budget) c.budget = o.budget;
    if (o.contract) c.contract = o.contract;
    // flow: مصروف أو دخل؛ بلا قيمة = الاثنان
    if (o.flow) c.flow = o.flow;
    if (o.color) c.color = o.color;
    // رقم واتساب المشروع (زبونه) يعيش مع المشروع نفسه: لا يختلط باسم شخص ولا يضيع بتغيير الاسم
    if (o.phone) { c.phone = o.phone; c.app = o.app; }
    return c;
  }
  function checkCat(c) {
    if (!nameKey(c.name)) return 'اسم الفئة مطلوب';
    if (c.name.length > MAX_PERSON) return 'الاسم طويل جداً';
    if (!has(GROUPS, c.group) && (!nameKey(c.group) || normalizeName(c.group) !== c.group || c.group.length > MAX_GROUP)) return 'نوع الفئة غير صحيح';
    if (c.budget !== undefined && !(Number.isInteger(c.budget) && c.budget > 0 && c.budget <= MAX_FILS)) return 'الميزانية غير صحيحة';
    if (c.contract !== undefined && !(Number.isInteger(c.contract) && c.contract > 0 && c.contract <= MAX_FILS)) return 'المبلغ المتوقع غير صحيح';
    if (c.flow !== undefined && !has(KINDS, c.flow)) return 'اختر مصروف أو دخل';
    if (c.color !== undefined && CAT_COLORS.indexOf(c.color) === -1) return 'اللون غير صحيح';
    if ((c.phone !== undefined || c.app !== undefined) && !(typeof c.phone === 'string' && PHONE_RE.test(c.phone) &&
        normalizePhone('+' + c.phone) === c.phone && APPS.indexOf(c.app) !== -1)) return 'رقم واتساب المشروع غير صحيح';
    return null;
  }
  function buildMove(o) {
    var m = { id: o.id, kind: o.kind, amount: o.amount, date: o.date, note: typeof o.note === 'string' ? o.note.trim() : '', cat: o.cat || '' };
    if (o.cur && o.cur !== 'JOD') m.cur = o.cur;
    if (o.proj) m.proj = o.proj;
    // عضوية الشخص في القائمة، أو القسم لمصروف بلا شخص
    if (o.mem) m.mem = o.mem;
    else if (o.sec) m.sec = o.sec;
    return m;
  }
  function checkMove(m) {
    if (!has(KINDS, m.kind)) return 'اختر مصروف أو دخل';
    if (!Number.isInteger(m.amount) || m.amount <= 0 || m.amount > MAX_FILS) return 'المبلغ غير صحيح';
    if (!isDate(m.date)) return 'التاريخ غير صحيح';
    if (m.note.length > MAX_NOTE) return 'الملاحظة طويلة جداً';
    if (m.cur !== undefined && OTHER.indexOf(m.cur) === -1) return 'العملة غير صحيحة';
    if (typeof m.cat !== 'string' || (m.cat && !ID_RE.test(m.cat))) return 'الفئة غير صحيحة';
    if (m.proj !== undefined && (typeof m.proj !== 'string' || !ID_RE.test(m.proj))) return 'القائمة غير صحيحة';
    if (m.mem !== undefined && (typeof m.mem !== 'string' || !ID_RE.test(m.mem))) return 'الشخص غير صحيح';
    if (m.sec !== undefined && (typeof m.sec !== 'string' || !ID_RE.test(m.sec))) return 'القسم غير صحيح';
    return null;
  }
  function withList(state, key, list) {
    var next = Object.assign({}, state);
    if (list.length) next[key] = list;
    else delete next[key];
    return next;
  }

  // input.id موجود = تعديل
  function saveCat(state, input) {
    var f = input || {}, list = state.cats || [];
    var old = list.filter(function (c) { return c.id === f.id; })[0];
    if (!old && list.length >= MAX_CATS) return fail(state, 'وصلت للحد الأقصى من الفئات');
    var money = {}, labels = { budget: 'الميزانية غير صحيحة', contract: 'المبلغ المتوقع غير صحيح' };
    for (var k in labels) {
      // حقل غير مرسل = يبقى كما هو؛ فارغ أو صفر = بدون
      if (f[k] === undefined) money[k] = old && old[k];
      else if (String(f[k]).trim() !== '') {
        money[k] = parseMoney(String(f[k]));
        if (money[k] === null) return fail(state, labels[k]);
      }
    }
    var keep = function (k) { return f[k] === undefined && old ? old[k] : f[k]; };
    var group = groupValue(keep('group'));
    // المشروع يقبض ويصرف، فلا اتجاه له
    var c = buildCat({ id: old ? old.id : newId(list), name: f.name, group: group,
      budget: money.budget, contract: money.contract, flow: group === 'project' ? '' : keep('flow'), color: keep('color'),
      phone: old && old.phone, app: old && old.app });
    var err = checkCat(c);
    if (!err && (!old || nameKey(old.name) !== nameKey(c.name)) && list.some(function (x) { return x !== old && nameKey(x.name) === nameKey(c.name); })) err = 'يوجد فئة بنفس الاسم';
    if (err) return fail(state, err);
    var res = success(withList(state, 'cats', old ? list.map(function (x) { return x === old ? c : x; }) : list.concat([c])));
    res.id = c.id;
    return res;
  }
  // phone فارغ = حذف الرقم
  function setProjectNumber(state, id, phone, app) {
    var list = state.cats || [];
    var old = list.filter(function (c) { return c.id === id && c.group === 'project'; })[0];
    if (!old) return fail(state, 'المشروع غير موجود');
    var digits = String(phone || '').trim() ? inputPhone(phone) : '';
    if (digits === null) return fail(state, 'رقم الهاتف غير صحيح. مثال: 0791234567 أو +962791234567');
    if (digits && APPS.indexOf(app) === -1) return fail(state, 'اختر واتساب أو واتساب الأعمال');
    var c = buildCat(Object.assign({}, old, { phone: digits, app: app }));
    return success(withList(state, 'cats', list.map(function (x) { return x === old ? c : x; })));
  }
  function hasProjectNumber(state) { return Array.isArray(state.cats) && state.cats.some(function (c) { return !!(c && c.phone); }); }

  // اقتراحات يضيفها المستخدم إن أراد. معرّف ثابت: من أضافها على جهازين تُدمج واحدة
  // بلا «راتب» و«ديون»: لهما مكانهما، وفئة لهما تعدّ المبلغ مرتين
  var SUGGESTED = [
    ['grocery', 'بقالة'], ['restaurants', 'مطاعم'], ['coffee', 'قهوة'], ['transport', 'مواصلات'], ['fuel', 'بنزين'], ['housing', 'سكن'],
    ['bills', 'فواتير الخدمات'], ['subscriptions', 'اشتراكات'], ['health', 'صحة'], ['shopping', 'تسوّق'], ['fun', 'ترفيه'],
    ['education', 'تعليم'], ['gifts', 'هدايا'], ['clothes', 'ملابس'], ['maintenance', 'صيانة'], ['other-expense', 'مصروفات أخرى'],
    ['freelance', 'عمل حر', 'income'], ['sales', 'مبيعات', 'income'], ['gifts-bonus', 'هدايا ومكافآت', 'income'], ['other-income', 'دخل آخر', 'income']
  ].map(function (s, i) { return { key: s[0], name: s[1], flow: s[2] || 'expense', color: CAT_COLORS[i % CAT_COLORS.length] }; });

  // الاسم الموجود يُتخطّى
  function addSuggested(state, keys) {
    var list = (state.cats || []).slice(), added = 0;
    var names = new Set(list.map(function (c) { return nameKey(c.name); }));
    var ids = new Set(list.map(function (c) { return c.id; }));
    SUGGESTED.forEach(function (s) {
      if (keys.indexOf(s.key) === -1 || names.has(nameKey(s.name))) return;
      // المعرّف مشغول بفئة أعاد المستخدم تسميتها: نأخذ التالي
      var id = 'sg-' + s.key;
      for (var n = 2; ids.has(id); n++) id = 'sg-' + s.key + '-' + n;
      list.push(buildCat({ id: id, name: s.name, group: 'general', flow: s.flow, color: s.color }));
      names.add(nameKey(s.name));
      ids.add(id);
      added++;
    });
    if (list.length > MAX_CATS) return fail(state, 'وصلت للحد الأقصى من الفئات');
    return success(added ? withList(state, 'cats', list) : state);
  }
  // الحركات تبقى وتظهر «بدون فئة»، ويُفك ربطها بالمشروع المحذوف
  // وأشخاص القائمة المحذوفة يبقون بسجلهم خارج أي قائمة، ومن لا سجل له يزول
  function removeCat(state, id) {
    var next = withList(state, 'cats', (state.cats || []).filter(function (c) { return c.id !== id; }));
    var gone = new Set((state.sections || []).filter(function (x) { return x.proj === id; }).map(function (x) { return x.id; }));
    next = withList(next, 'sections', (state.sections || []).filter(function (x) { return x.proj !== id; }));
    next = withList(next, 'members', (state.members || []).filter(function (x) {
      return x.proj !== id || memberCount(state, x.id) > 0;
    }).map(function (x) { return x.proj === id ? buildMember({ id: x.id, name: x.name }) : x; }));
    return withList(next, 'moves', (state.moves || []).map(function (m) {
      if (m.cat !== id && m.proj !== id && !gone.has(m.sec)) return m;
      return buildMove(Object.assign({}, m, { cat: m.cat === id ? '' : m.cat, proj: m.proj === id ? '' : m.proj, sec: gone.has(m.sec) ? '' : m.sec }));
    }));
  }

  function isProject(state, id) {
    return (state.cats || []).some(function (c) { return c.id === id && c.group === 'project'; });
  }
  // حركات المشروع: المربوطة به، والقديمة التي فئتها المشروع نفسه
  function projectMoves(state, id) {
    return movesList(state).filter(function (m) { return moveList(state, m) === id; });
  }
  // الدينار فقط. الربح المتوقع = العقد − الأكبر من (الميزانية، المصروف)
  function projectStats(state, id) {
    var cats = new Map((state.cats || []).map(function (c) { return [c.id, c]; }));
    var project = cats.get(id) || {};
    var list = projectMoves(state, id), t = moveTotals(list), types = new Map();
    list.forEach(function (m) {
      if (m.kind !== 'expense' || m.cur) return;
      var c = m.cat !== id && cats.get(m.cat);
      var g = c ? c.group : '';
      types.set(g, (types.get(g) || 0) + m.amount);
    });
    var roll = listRoll(state, id);
    return {
      received: t.income, spent: t.expense, cash: t.income - t.expense,
      // الكلفة: المدفوع أو المستحق، أيهما أكبر لكل شخص
      cost: roll.cost, owe: roll.owe, claim: roll.claim, foreign: roll.foreign, foreignCost: roll.foreignCost,
      budget: project.budget || 0, contract: project.contract || 0,
      expected: project.contract ? project.contract - Math.max(project.budget || 0, roll.cost) : null,
      types: Array.from(types).sort(function (a, b) { return b[1] - a[1]; }),
      moves: list
    };
  }

  // المتكررة التي سأدفعها (دينار) من الآن حتى آخر الشهر، مع المتأخرة. 0 لشهر مضى
  function reserved(state, month, today) {
    var now = today.slice(0, 7);
    if (month < now) return 0;
    var end = month + '-31', sum = 0;
    (state.recurring || []).forEach(function (r) {
      if (r.type !== 'out' || r.cur) return;
      var date = r.next;
      // الحد يحمي من موعد قديم جداً
      for (var i = 0; i < 600 && date <= end; i++, date = nextDate(r.start, date, r.freq)) {
        if (month === now || date >= month + '-01') sum += r.amount;
      }
    });
    return sum;
  }

  // input.id: تعديل حركة موجودة، أو معرّف ثابت لحركة جديدة (رسائل البنك) حتى لا تتكرر
  function saveMove(state, input) {
    var f = input || {}, moves = state.moves || [];
    var old = moves.filter(function (m) { return m.id === f.id; })[0];
    if (!old && moves.length >= MAX_MOVES) return fail(state, 'وصلت للحد الأقصى من المصاريف');
    var m = buildMove({ id: old ? old.id : f.id || newId(moves), kind: f.kind, amount: parseAmount(f.amount),
      date: f.date, note: f.note, cat: f.cat, cur: f.cur,
      // المشروع يُحفظ فقط إذا كان مشروعاً قائماً وغير الفئة نفسها، فلا ترتفع صيغة البيانات بلا حاجة
      proj: f.proj === undefined && old ? old.proj : f.proj,
      mem: f.mem === undefined && old ? old.mem : f.mem,
      sec: f.sec === undefined && old ? old.sec : f.sec });
    // ربط سابق لم يتغير يبقى ما دامت فئته موجودة، ولو صار نوعها غير «مشروع»
    var kept = !!old && old.proj === m.proj && (state.cats || []).some(function (c) { return c.id === m.proj; });
    if (m.proj && (m.proj === m.cat || !(kept || isProject(state, m.proj)))) delete m.proj;
    // الشخص أو القسم يبقى فقط إن كان من قائمة الحركة (أو لم يتغير شيء)
    var list = moveList(state, m);
    var same = function (k) { return !!old && old[k] === m[k] && moveList(state, old) === list; };
    if (m.mem && !same('mem') && !(state.members || []).some(function (x) { return x.id === m.mem && (x.proj || '') === list; })) delete m.mem;
    if (m.sec && !same('sec') && !(state.sections || []).some(function (x) { return x.id === m.sec && x.proj === list; })) delete m.sec;
    var err = checkMove(m);
    if (err) return fail(state, err);
    return success(withList(state, 'moves', old ? moves.map(function (x) { return x === old ? m : x; }) : moves.concat([m])));
  }
  function removeMove(state, id) {
    return withList(state, 'moves', (state.moves || []).filter(function (m) { return m.id !== id; }));
  }

  // الأحدث أولاً. month و cat اختياريان
  function movesList(state, month, cat) {
    return (state.moves || []).filter(function (m) {
      return (!month || m.date.slice(0, 7) === month) && (cat === undefined || m.cat === cat);
    }).reverse().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  }
  function moveTotals(list) {
    return list.reduce(function (t, m) {
      if (!m.cur) t[m.kind] += m.amount;
      return t;
    }, { income: 0, expense: 0 });
  }
  // مصاريف الشهر بالدينار حسب الفئة، الأكبر أولاً
  function spendByCat(state, month) {
    var map = new Map();
    movesList(state, month).forEach(function (m) {
      if (m.kind === 'expense' && !m.cur) map.set(m.cat, (map.get(m.cat) || 0) + m.amount);
    });
    return Array.from(map).sort(function (a, b) { return b[1] - a[1]; });
  }

  /* ---------- القوائم: الأقسام والأشخاص وسجلاتهم (docs/design-lists.md) ---------- */
  // قائمة الحركة: المربوطة بها، أو فئتها إن كانت هي القائمة
  function moveList(state, m) { return m.proj || (isProject(state, m.cat) ? m.cat : ''); }

  function buildSection(o) { return { id: o.id, proj: o.proj, name: normalizeName(o.name) }; }
  function checkSection(x) {
    if (!nameKey(x.name)) return 'اسم القسم مطلوب';
    if (x.name.length > MAX_PERSON) return 'الاسم طويل جداً';
    return typeof x.proj === 'string' && ID_RE.test(x.proj) ? null : 'القائمة غير صحيحة';
  }
  // proj غائب: قائمته حُذفت وبقي سجله
  function buildMember(o) {
    var x = { id: o.id, name: normalizeName(o.name) };
    if (o.proj) x.proj = o.proj;
    if (o.proj && o.sec) x.sec = o.sec;
    if (o.proj && o.client) x.client = true;
    return x;
  }
  function checkMember(x) {
    if (!nameKey(x.name)) return 'اسم الشخص مطلوب';
    if (x.name.length > MAX_PERSON) return 'اسم الشخص طويل جداً';
    if (x.client !== undefined && x.client !== true) return 'بيانات الزبون غير صحيحة';
    if (x.proj !== undefined && (typeof x.proj !== 'string' || !ID_RE.test(x.proj))) return 'القائمة غير صحيحة';
    return x.sec === undefined || (typeof x.sec === 'string' && ID_RE.test(x.sec)) ? null : 'القسم غير صحيح';
  }
  // مستحق بلا نقد. kind: expense = «له عليّ»، income = «لي عليه»
  function buildDue(o) {
    var d = { id: o.id, mem: o.mem, kind: o.kind, amount: o.amount, date: o.date, note: typeof o.note === 'string' ? o.note.trim() : '' };
    if (o.cur && o.cur !== 'JOD') d.cur = o.cur;
    if (o.deal) d.deal = buildDeal(o.deal);
    return d;
  }
  // اتفاق مع عضو: «له عليّ» بتفاصيل اختيارية. qty بالأجزاء من ألف، price سعر الوحدة بالفلس
  var MAX_UNIT = 30;
  function buildDeal(o) {
    var x = { item: typeof o.item === 'string' ? o.item.trim() : '' };
    if (o.qty !== undefined) x.qty = o.qty;
    if (typeof o.unit === 'string' && o.unit.trim()) x.unit = o.unit.trim();
    if (o.price !== undefined) x.price = o.price;
    return x;
  }
  // الكمية × سعر الوحدة، بأقرب فلس (النصف للأعلى). null إن خرج عن الحد
  function dealTotal(qty, price) {
    var v = qty * price;
    if (!(v <= Number.MAX_SAFE_INTEGER)) return null;
    var total = Math.floor(v / 1000) + (v % 1000 >= 500 ? 1 : 0);
    return total <= MAX_FILS ? total : null;
  }
  // نص التفاصيل للكشف والفاتورة والإكسل
  function dealText(deal, amount) {
    var parts = [];
    if (deal.item) parts.push(deal.item);
    if (deal.qty) parts.push('الكمية: ' + deal.qty / 1000 + (deal.unit ? ' ' + deal.unit : ''));
    if (deal.price) parts.push('سعر الوحدة: ' + formatAmount(deal.price));
    parts.push((deal.price ? 'الإجمالي: ' : 'مبلغ مقطوع: ') + formatAmount(amount));
    return parts.join('، ');
  }
  function checkDeal(d) {
    var x = d.deal;
    if (x === undefined) return null;
    if (d.kind !== 'expense' || !isObject(x) || !hasExactKeys(x, Object.keys(buildDeal(x))) || typeof x.item !== 'string') return 'الاتفاق غير صحيح';
    if (x.item.length > MAX_NOTE || (x.unit !== undefined && (typeof x.unit !== 'string' || x.unit.length > MAX_UNIT))) return 'وصف الاتفاق طويل جداً';
    var positive = function (v) { return v === undefined || (Number.isInteger(v) && v > 0 && v <= MAX_FILS); };
    if (!positive(x.qty)) return 'الكمية غير صحيحة';
    if (!positive(x.price)) return 'سعر الوحدة غير صحيح';
    if (x.price !== undefined && x.qty === undefined) return 'اكتب الكمية مع سعر الوحدة';
    if (x.price !== undefined && dealTotal(x.qty, x.price) !== d.amount) return 'الإجمالي لا يطابق الكمية وسعر الوحدة';
    return null;
  }
  function checkDue(d) {
    if (typeof d.mem !== 'string' || !ID_RE.test(d.mem)) return 'الشخص غير صحيح';
    return checkMove({ kind: d.kind, amount: d.amount, date: d.date, note: d.note, cat: '', cur: d.cur }) || checkDeal(d);
  }
  // مفاتيح السجل هي نفسها التي يبنيها build، فلا حقول زائدة ولا فارغة
  function isRecords(list, max, build, check) {
    var ids = new Set();
    return Array.isArray(list) && list.length > 0 && list.length <= max && list.every(function (x) {
      if (!isObject(x) || typeof x.id !== 'string' || !ID_RE.test(x.id) || ids.has(x.id)) return false;
      if (x.name !== undefined && typeof x.name !== 'string') return false;
      if (x.note !== undefined && typeof x.note !== 'string') return false;
      var keys = Object.keys(build(x));
      if (!hasExactKeys(x, keys) || keys.some(function (k) { return x[k] === undefined; }) || check(x) !== null) return false;
      ids.add(x.id);
      return true;
    });
  }

  // معرّف من المحتوى: نفس الإضافة على جهازين تُدمج واحدة
  function stableId(prefix, seed, list) {
    var used = new Set(list.map(function (x) { return x.id; }));
    var id = prefix + hashText(seed);
    for (var n = 2; used.has(id); n++) id = prefix + hashText(seed) + '-' + n;
    return id;
  }
  function withId(res, id) { res.id = id; return res; }

  function saveSection(state, input) {
    var f = input || {}, list = state.sections || [];
    var old = list.filter(function (x) { return x.id === f.id; })[0];
    var proj = old ? old.proj : f.proj;
    if (!isProject(state, proj)) return fail(state, 'القائمة غير موجودة');
    if (!old && list.length >= MAX_SECTIONS) return fail(state, 'وصلت للحد الأقصى من الأقسام');
    var x = buildSection({ id: old ? old.id : stableId('sc-', proj + '|' + nameKey(f.name), list), proj: proj, name: f.name });
    var err = checkSection(x);
    if (!err && list.some(function (y) { return y !== old && y.proj === proj && nameKey(y.name) === nameKey(x.name); })) err = 'يوجد قسم بنفس الاسم';
    if (err) return fail(state, err);
    return withId(success(withList(state, 'sections', old ? list.map(function (y) { return y === old ? x : y; }) : list.concat([x]))), x.id);
  }
  // شخص واحد لكل اسم في المكان نفسه (قد يجمعه تغيير اسم أو حذف قسم أو دمج): وإلا حُسبت كلفته مرتين.
  // يبقى أصغر معرّف، فتتفق الأجهزة، وتنتقل إليه المستحقات والدفعات
  function collapse(state) {
    var keep = new Map(), into = new Map();
    (state.members || []).slice().sort(function (a, b) { return a.id < b.id ? -1 : 1; }).forEach(function (x) {
      if (!x.proj) return;
      var spot = JSON.stringify([x.proj, x.sec || '', nameKey(x.name)]);
      if (keep.has(spot)) into.set(x.id, keep.get(spot));
      else keep.set(spot, x.id);
    });
    if (!into.size) return state;
    var next = withList(state, 'members', state.members.filter(function (x) { return !into.has(x.id); }));
    var repoint = function (build) {
      return function (r) { return into.has(r.mem) ? build(Object.assign({}, r, { mem: into.get(r.mem) })) : r; };
    };
    next = withList(next, 'dues', (state.dues || []).map(repoint(buildDue)));
    return state.moves ? withList(next, 'moves', state.moves.map(repoint(buildMove))) : next;
  }

  // أشخاص القسم ومصاريفه تبقى في القائمة بلا قسم
  function removeSection(state, id) {
    var next = withList(state, 'sections', (state.sections || []).filter(function (x) { return x.id !== id; }));
    next = withList(next, 'members', (state.members || []).map(function (x) {
      return x.sec === id ? buildMember({ id: x.id, name: x.name, proj: x.proj, client: x.client }) : x;
    }));
    return collapse(withList(next, 'moves', (state.moves || []).map(function (m) {
      if (m.sec !== id) return m;
      var copy = buildMove(m);
      delete copy.sec;
      return copy;
    })));
  }

  function sameSpot(x, proj, sec, key) { return (x.proj || '') === proj && (x.sec || '') === sec && nameKey(x.name) === key; }

  // الاسم الموجود في المكان نفسه لا يتكرر: يعيد عضويته
  function addMember(state, input) {
    var f = input || {}, list = state.members || [], proj = f.proj || '', sec = f.sec || '';
    if (!isProject(state, proj)) return fail(state, 'القائمة غير موجودة');
    if (sec && !(state.sections || []).some(function (x) { return x.id === sec && x.proj === proj; })) return fail(state, 'القسم غير موجود');
    var key = nameKey(f.name);
    var same = list.filter(function (x) { return sameSpot(x, proj, sec, key); })[0];
    if (same) return withId(success(state), same.id);
    if (list.length >= MAX_MEMBERS) return fail(state, 'وصلت للحد الأقصى من الأشخاص');
    // الاسم المعروف يُكتب كما هو محفوظ
    var known = people(state).filter(function (p) { return p.key === key; })[0];
    var x = buildMember({ id: stableId('mb-', proj + '|' + sec + '|' + key, list), name: known ? known.person : f.name, proj: proj, sec: sec });
    var err = checkMember(x);
    return err ? fail(state, err) : withId(success(withList(state, 'members', list.concat([x]))), x.id);
  }
  // نقل بين أقسام القائمة نفسها
  function saveMember(state, id, sec) {
    var list = state.members || [], old = list.filter(function (x) { return x.id === id; })[0];
    if (!old || !old.proj) return fail(state, 'الشخص غير موجود');
    if (sec && !(state.sections || []).some(function (x) { return x.id === sec && x.proj === old.proj; })) return fail(state, 'القسم غير موجود');
    if (list.some(function (x) { return x !== old && sameSpot(x, old.proj, sec || '', nameKey(old.name)); })) return fail(state, 'هذا الشخص موجود في ذلك القسم');
    var x = buildMember({ id: id, name: old.name, proj: old.proj, sec: sec, client: old.client });
    return success(withList(state, 'members', list.map(function (y) { return y === old ? x : y; })));
  }
  // الزبون: ما قبضناه منه ليس ديناً علينا
  function setClient(state, id, on) {
    var list = state.members || [], old = list.filter(function (x) { return x.id === id; })[0];
    if (!old || !old.proj) return fail(state, 'الشخص غير موجود');
    var x = buildMember({ id: id, name: old.name, proj: old.proj, sec: old.sec, client: !!on });
    return success(withList(state, 'members', list.map(function (y) { return y === old ? x : y; })));
  }
  // يحذف العضوية ومستحقاتها؛ الدفعات مال خرج أو دخل فعلاً، فتبقى بلا شخص. التأكيد على الواجهة
  function removeMember(state, id) {
    var old = (state.members || []).filter(function (x) { return x.id === id; })[0];
    var next = withList(state, 'members', (state.members || []).filter(function (x) { return x.id !== id; }));
    next = withList(next, 'dues', (state.dues || []).filter(function (d) { return d.mem !== id; }));
    return withList(next, 'moves', (state.moves || []).map(function (m) {
      if (m.mem !== id) return m;
      return buildMove(Object.assign({}, m, { mem: '', sec: old && old.sec }));
    }));
  }

  // الاسم يتغير في كل مكان: الديون العامة والمتكررة وجهة الاتصال والقوائم
  function renamePerson(state, from, to) {
    var key = nameKey(from), name = normalizeName(to), target = nameKey(to);
    if (!target || name.length > MAX_PERSON) return fail(state, 'اسم الشخص مطلوب');
    var rename = function (x, field) {
      if (nameKey(x[field]) !== key) return x;
      var copy = Object.assign({}, x);
      copy[field] = name;
      return copy;
    };
    var next = withEntries(state, state.entries.map(function (e) { return rename(e, 'person'); }));
    if (state.recurring) next = withRecurring(next, state.recurring.map(function (r) { return rename(r, 'person'); }));
    if (state.members) next = withList(next, 'members', state.members.map(function (x) { return rename(x, 'name'); }));
    var map = toMap(state.contacts), c = map.get(key);
    if (c) {
      map.delete(key);
      // رقم الاسم الهدف يبقى إن كان له رقم
      if (!map.has(target)) map.set(target, contactRecord({ name: name, phone: c.phone, app: c.app, sms: c.sms, fmt: c.fmt }));
      next = withContacts(next, map);
    }
    var accounts = accountsMap(next), account = accounts.get(key);
    if (account) {
      accounts.delete(key);
      // إعدادات الاسم الهدف تبقى إن وُجدت
      if (!accounts.has(target)) accounts.set(target, accountRecord(Object.assign({}, account, { name: name })));
      next = withAccounts(next, accounts);
    }
    return success(collapse(next));
  }

  function memberCount(state, id) {
    var count = function (list) { return (list || []).filter(function (x) { return x.mem === id; }).length; };
    return count(state.dues) + count(state.moves);
  }

  function saveDue(state, input) {
    var f = input || {}, list = state.dues || [];
    var old = list.filter(function (d) { return d.id === f.id; })[0];
    if (!old && list.length >= MAX_DUES) return fail(state, 'وصلت للحد الأقصى من السجلات');
    var mem = old ? old.mem : f.mem;
    if (!old && !(state.members || []).some(function (x) { return x.id === mem; })) return fail(state, 'الشخص غير موجود');
    var amount = parseAmount(f.amount), deal = old && old.deal;
    if (f.deal) {
      // الحقول تصل نصوصاً كما كتبها المستخدم
      deal = { item: f.deal.item, unit: f.deal.unit };
      var fields = ['qty', 'price'];
      for (var i = 0; i < fields.length; i++) {
        var raw = String(f.deal[fields[i]] || '').trim();
        if (!raw) continue;
        deal[fields[i]] = parseAmount(raw);
        if (deal[fields[i]] === null) return fail(state, i ? 'سعر الوحدة غير صحيح' : 'الكمية غير صحيحة');
      }
      if (deal.qty && deal.price) amount = dealTotal(deal.qty, deal.price);
    }
    var d = buildDue({ id: old ? old.id : newId(list), mem: mem, kind: f.kind, amount: amount, date: f.date, note: f.note, cur: f.cur, deal: deal });
    var err = checkDue(d);
    if (err) return fail(state, err);
    return withId(success(withList(state, 'dues', old ? list.map(function (x) { return x === old ? d : x; }) : list.concat([d]))), d.id);
  }
  function removeDue(state, id) {
    return withList(state, 'dues', (state.dues || []).filter(function (d) { return d.id !== id; }));
  }

  // كل ما في سجل العضوية، الأقدم أولاً. type: theirs «له»، paid «دفعت»، mine «لي»، got «قبضت»
  var TYPE_OF = { due: { expense: 'theirs', income: 'mine' }, move: { expense: 'paid', income: 'got' } };
  // أثر النوع على الرصيد: الموجب «باقي له»
  var SIGN = { theirs: 1, paid: -1, mine: -1, got: 1 };
  function memberRecords(state, id) {
    var rows = [];
    [['due', state.dues], ['move', state.moves]].forEach(function (p) {
      (p[1] || []).forEach(function (x) {
        if (x.mem !== id) return;
        var row = { source: p[0], item: x, type: TYPE_OF[p[0]][x.kind], date: x.date, amount: x.amount, cur: x.cur || 'JOD', note: x.note };
        if (x.deal) row.deal = x.deal;
        rows.push(row);
      });
    });
    return rows.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }
  function sums() { return { theirs: 0, paid: 0, mine: 0, got: 0, balance: 0 }; }
  function addSum(t, type, amount) {
    t[type] += amount;
    t.balance += SIGN[type] * amount;
  }
  // { cur: {العملة: المجاميع}, cost, income } — الكلفة والدخل بالدينار
  function statsOf(rows, client) {
    var cur = {};
    rows.forEach(function (r) { addSum(cur[r.cur] || (cur[r.cur] = sums()), r.type, r.amount); });
    // الزيادة المقبوضة من الزبون ليست «له عليّ»، إلا ما سُجّل له صراحة
    if (client) Object.keys(cur).forEach(function (c) {
      var t = cur[c];
      t.free = Math.max(0, t.balance - t.theirs);
      t.balance -= t.free;
    });
    var j = cur.JOD || sums();
    return { cur: cur, cost: Math.max(j.theirs, j.paid), income: Math.max(j.mine, j.got), count: rows.length };
  }
  function memberStats(state, id) {
    var m = (state.members || []).filter(function (x) { return x.id === id; })[0];
    return statsOf(memberRecords(state, id), !!(m && m.client));
  }

  // مجموع أعضاء ومصاريف بلا شخص. owe: الباقي للناس، claim: الباقي لي عندهم (دينار)
  function roll(state, members, loose) {
    var out = { cost: 0, income: 0, owe: 0, claim: 0, people: members.length, foreign: {}, foreignCost: {} };
    var costIn = function (cur, v) { if (v) out.foreignCost[cur] = (out.foreignCost[cur] || 0) + v; };
    var records = new Map(members.map(function (x) { return [x.id, []]; }));
    [['due', state.dues], ['move', state.moves]].forEach(function (p) {
      (p[1] || []).forEach(function (x) {
        var list = records.get(x.mem);
        if (list) list.push({ type: TYPE_OF[p[0]][x.kind], amount: x.amount, cur: x.cur || 'JOD' });
      });
    });
    var clients = new Set(members.filter(function (x) { return x.client; }).map(function (x) { return x.id; }));
    records.forEach(function (rows, id) {
      var s = statsOf(rows, clients.has(id));
      out.cost += s.cost;
      out.income += s.income;
      Object.keys(s.cur).forEach(function (c) {
        var b = s.cur[c].balance;
        if (c !== 'JOD') costIn(c, Math.max(s.cur[c].theirs, s.cur[c].paid));
        var t = c === 'JOD' ? out : out.foreign[c] || (out.foreign[c] = { owe: 0, claim: 0 });
        if (b > 0) t.owe += b;
        else t.claim -= b;
      });
    });
    loose.forEach(function (m) {
      if (m.cur) {
        if (m.kind === 'expense') costIn(m.cur, m.amount);
        return;
      }
      if (m.kind === 'expense') out.cost += m.amount;
      else out.income += m.amount;
    });
    return out;
  }
  function listRoll(state, id) {
    var members = (state.members || []).filter(function (x) { return x.proj === id; });
    var ids = new Set(members.map(function (x) { return x.id; }));
    return roll(state, members, projectMoves(state, id).filter(function (m) { return !ids.has(m.mem); }));
  }
  function sectionRoll(state, id) {
    var members = (state.members || []).filter(function (x) { return x.sec === id; });
    return roll(state, members, (state.moves || []).filter(function (m) { return !m.mem && m.sec === id; }));
  }

  // كل الأشخاص: ديون عامة وقوائم. الرصيد الموجب = «له» في الاثنين، فالصافي جمعهما
  function people(state) {
    var map = new Map();
    var get = function (name) {
      var key = nameKey(name);
      var p = map.get(key);
      if (!p) map.set(key, p = { key: key, person: normalizeName(name), general: null, members: [], lists: {}, net: {}, records: 0 });
      return p;
    };
    var add = function (t, cur, v) { t[cur] = (t[cur] || 0) + v; };
    personBalances(state).forEach(function (b) {
      var p = get(b.person);
      p.general = b;
      currenciesOf(b).forEach(function (pair) { add(p.net, pair[0], pair[1].balance); });
    });
    var byId = new Map();
    (state.members || []).forEach(function (x) {
      var p = get(x.name);
      p.members.push(x);
      byId.set(x.id, p);
    });
    [['due', state.dues], ['move', state.moves]].forEach(function (s) {
      (s[1] || []).forEach(function (x) {
        var p = byId.get(x.mem);
        if (!p) return;
        var v = SIGN[TYPE_OF[s[0]][x.kind]] * x.amount;
        add(p.lists, x.cur || 'JOD', v);
        add(p.net, x.cur || 'JOD', v);
        p.records++;
      });
    });
    (state.members || []).forEach(function (x) {
      if (!x.client) return;
      var p = byId.get(x.id), cur = memberStats(state, x.id).cur;
      Object.keys(cur).forEach(function (c) {
        if (!cur[c].free) return;
        add(p.lists, c, -cur[c].free);
        add(p.net, c, -cur[c].free);
      });
    });
    return Array.from(map.values());
  }

  // مجموع أرصدة القوائم بعملة، كل شخص بصافي سجلاته: {iOwe, owedToMe}
  function listTotals(state, cur) {
    return people(state).reduce(function (t, p) {
      var b = p.lists[cur || 'JOD'] || 0;
      if (b > 0) t.iOwe += b;
      else t.owedToMe -= b;
      return t;
    }, { iOwe: 0, owedToMe: 0 });
  }

  function allTotals(state, cur) {
    var a = totals(state, cur), b = listTotals(state, cur);
    return { iOwe: a.iOwe + b.iOwe, owedToMe: a.owedToMe + b.owedToMe };
  }

  // صفوف كشف الشخص من القوائم، الأقدم أولاً. proj: قائمة واحدة؛ general: مع الديون العامة
  function personRows(state, key, opts) {
    var o = opts || {}, rows = [];
    var name = function (list, id) { return ((list || []).filter(function (x) { return x.id === id; })[0] || {}).name || ''; };
    (state.members || []).forEach(function (x) {
      // own: حساب الشخص العام وحده، بلا القوائم
      if (o.own || nameKey(x.name) !== key || (o.proj && x.proj !== o.proj)) return;
      memberRecords(state, x.id).forEach(function (r) {
        var row = { date: r.date, type: r.type, amount: r.amount, cur: r.cur, note: r.note,
          list: name(state.cats, x.proj), section: name(state.sections, x.sec), sign: SIGN[r.type] };
        if (r.deal) row.deal = r.deal;
        rows.push(row);
      });
      if (!x.client) return;
      var cur = memberStats(state, x.id).cur, records = memberRecords(state, x.id);
      Object.keys(cur).forEach(function (c) {
        if (!cur[c].free) return;
        var last = records.filter(function (r) { return r.cur === c; }).pop();
        rows.push({ date: last.date, type: 'free', amount: cur[c].free, cur: c, note: '',
          list: name(state.cats, x.proj), section: name(state.sections, x.sec), sign: -1 });
      });
    });
    if (o.general && !o.proj) state.entries.forEach(function (e) {
      if (nameKey(e.person) !== key) return;
      rows.push({ date: e.date, type: e.type, amount: e.amount, cur: e.cur || 'JOD', note: e.note, list: '', section: '', sign: e.type === 'in' ? 1 : -1 });
    });
    rows.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var running = {};
    rows.forEach(function (r) { running[r.cur] = r.after = (running[r.cur] || 0) + r.sign * r.amount; });
    return rows;
  }

  // قبل إضافة شخص برقم: هل الرقم لغيره؟ وهل للاسم رقم آخر؟
  function checkPerson(state, name, phone) {
    var key = nameKey(name), digits = phone ? normalizePhone(phone) : null;
    var owner = null;
    if (digits) Object.keys(state.contacts || {}).forEach(function (k) {
      if (k !== key && state.contacts[k].phone === digits && !owner) owner = state.contacts[k].name;
    });
    var own = contactFor(state, name);
    return { phone: digits, owner: owner, other: digits && own && own.phone !== digits ? own.phone : null,
      exists: people(state).some(function (p) { return p.key === key; }) };
  }

  // بعد الدمج: عضوية أو قسم استُعمل هنا وحُذف هناك يعود، وما أشار لقائمة محذوفة يُفك
  function repair(state, sources) {
    var find = function (key, id) {
      for (var i = 0; i < sources.length; i++) {
        var hit = ((sources[i] && sources[i][key]) || []).filter(function (x) { return x.id === id; })[0];
        if (hit) return hit;
      }
      return null;
    };
    var members = (state.members || []).slice(), sections = (state.sections || []).slice();
    var has_ = function (list, id) { return list.some(function (x) { return x.id === id; }); };
    (state.dues || []).concat(state.moves || []).forEach(function (r) {
      var back = r.mem && !has_(members, r.mem) && find('members', r.mem);
      if (back) members.push(buildMember(back));
    });
    var lists = new Set((state.cats || []).map(function (c) { return c.id; }));
    var wanted = members.concat((state.moves || []).filter(function (m) { return m.sec; }));
    wanted.forEach(function (x) {
      var back = x.sec && !has_(sections, x.sec) && find('sections', x.sec);
      if (back && lists.has(back.proj)) sections.push(buildSection(back));
    });
    // ما أُزيل مع الشخص أو القسم على جهاز ثم عاد لأن الآخر استعمله: يعود معه
    // [الأساس، هذا الجهاز، الآخر]: الحاذف من لا يملكه، والمحتفظ من يملكه
    var local = sources[0], remote = sources[1], base = sources[2];
    var byIdIn = function (source, key) { return new Map(((source && source[key]) || []).map(function (x) { return [x.id, x]; })); };
    var overridden = function (key, list) {
      var before = byIdIn(base, key), a = byIdIn(local, key), b = byIdIn(remote, key);
      return list.filter(function (x) { return before.has(x.id) && a.has(x.id) !== b.has(x.id); })
        .map(function (x) { return { id: x.id, keeper: a.has(x.id) ? local : remote }; });
    };
    var dues = byIdIn(state, 'dues'), moves = byIdIn(state, 'moves');
    var order = []; // ترتيب الجهاز المحتفظ، ليتطابق ترتيب المستحقات العائدة على الجهازين
    var inList = function (m, proj) { return moveList(state, m) === (proj || ''); };
    overridden('members', members).forEach(function (r) {
      var member = members.filter(function (x) { return x.id === r.id; })[0];
      (r.keeper.dues || []).forEach(function (d) {
        if (d.mem === r.id && !dues.has(d.id)) {
          dues.set(d.id, buildDue(d));
          order = r.keeper.dues;
        }
      });
      (r.keeper.moves || []).forEach(function (m) {
        var now = moves.get(m.id);
        if (m.mem !== r.id || !now || now.mem || !inList(now, member.proj)) return;
        var copy = buildMove(now);
        delete copy.sec;
        copy.mem = r.id;
        moves.set(m.id, buildMove(copy));
      });
    });
    overridden('sections', sections).forEach(function (r) {
      var section = sections.filter(function (x) { return x.id === r.id; })[0];
      var had = byIdIn(r.keeper, 'members'), used = byIdIn(r.keeper, 'moves');
      members = members.map(function (x) {
        var old = had.get(x.id);
        return old && old.sec === r.id && !x.sec && x.proj === section.proj
          ? buildMember({ id: x.id, name: x.name, proj: x.proj, sec: r.id, client: x.client }) : x;
      });
      moves.forEach(function (m, id) {
        var old = used.get(id);
        if (old && old.sec === r.id && !m.sec && !m.mem && inList(m, section.proj)) moves.set(id, buildMove(Object.assign({}, m, { sec: r.id })));
      });
    });
    var at = new Map(order.map(function (d, i) { return [d.id, i]; }));
    var place = function (d) { return at.has(d.id) ? at.get(d.id) : order.length; };
    state = withList(state, 'dues', Array.from(dues.values()).sort(function (a, b) { return place(a) - place(b); }));
    if (state.moves) state = withList(state, 'moves', Array.from(moves.values()));
    sections = sections.filter(function (x) { return lists.has(x.proj); });
    members = members.map(function (x) {
      var proj = lists.has(x.proj) ? x.proj : '';
      var sec = sections.some(function (y) { return y.id === x.sec && y.proj === proj; }) ? x.sec : '';
      return buildMember({ id: x.id, name: x.name, proj: proj, sec: sec, client: x.client });
    });
    var next = withList(withList(state, 'sections', sections), 'members', members);
    if (!state.moves) return collapse(next);
    return collapse(withList(next, 'moves', state.moves.map(function (m) {
      if (!m.sec || has_(sections, m.sec)) return m;
      var copy = buildMove(m);
      delete copy.sec;
      return copy;
    })));
  }

  /* ---------- رسائل البنك ---------- */
  // كل الأنماط العربية تُطابَق بعد توحيد الهمزات (ا) وحذف الحركات: انظر smsFold
  // عملة غير مدعومة (يورو، درهم...) تُلتقط أيضاً حتى لا يؤخذ الرصيد مكان المبلغ
  var SMS_CUR = /(JOD|JDS?(?![a-z])|د\.\s?ا\.?|دا(?![\u0621-\u064A])|دينار(?:ا|ين)?(?:\s?اردني(?:ا)?)?|دنانير(?:\s?اردنية)?|فلس(?:ا)?(?![\u0621-\u064A])|USD|US\$|\$|دولار(?:ا)?(?:\s?امريكي)?|SAR|ر\.\s?س\.?|ريال(?:ا)?(?:\s?سعودي)?|EUR|GBP|AED|KWD|EGP|TRY(?=\s?\d)|QAR|€|£|يورو|درهم|جنيه)/gi;
  var SMS_NUM = /\d{1,3}(?:,\d{3})+(?:\.\d{1,3})?|\d+(?:\.\d{1,3})?/g;
  var SMS_SKIP = new RegExp([
    // رموز التحقق
    '\\bOTP\\b', 'رمز (?:ال)?(?:تحقق|دخول|تاكيد|تفعيل|امان|سري)', 'الرمز (?:السري|هو)', 'كلمة (?:المرور|السر)',
    'verification code', 'one.?time', 'password', 'passcode', '(?:لا تشارك|عدم مشاركة) (?:هذا )?الرمز', 'do not share (?:it|this code)',
    // عمليات لم تتم
    'رفض', 'مرفوض', 'لم (?:تتم|يتم|تنجح|تكتمل)', 'فشل', 'تعذر', 'غير كاف', 'عدم كفاية', 'declined', 'rejected', 'failed', 'unsuccessful', 'insufficient', 'not (?:been )?completed',
    // لم تحدث بعد، أو طلب
    '(?:سيتم|سوف يتم) (?:خصم|سحب|اقتطاع|ايداع|تحويل|اضافة|قيد)', 'will be (?:debited|deducted|charged|credited|transferred)', 'طلب (?:دفع|اموال|تحويل)', 'request to pay', 'requested\\b'
  ].join('|'), 'i');
  // كلمات الإعلانات قد ترد في اسم محل أو تذييل البنك، فلا تُسقط رسالة تصف حركة تمت
  var SMS_AD = /اربح|لربح|لا تفوت|فرصة|عرض خاص|سحب على|احصل|استمتع|\bwin\b|\benjoy\b|get up to|apply now/i;
  var SMS_DONE = /(?:^| )تم(?:ت)? |\bdebited\b|\bcredited\b|you(?: have)? received|^(?:pos )?purchase\b|^شراء بقيمة/i;
  // تنبيه أمني يُلحق بحركة حقيقية
  var SMS_WARNING = /(?:لا تشارك|لا تفصح عن|never share|do not share) (?:your |ال)?(?:كلمة المرور|كلمة السر|رمز التحقق|الرقم السري|password|pin|otp)[^.\n]*/gi;
  var SMS_UNDO = /refund|revers(?:al|ed)|cash.?back|استرجاع|استرداد|كاش باك|(?:عكس|الغاء) (?:ال)?(?:حركة|عملية|قيد)|اعادة (?:ال)?مبلغ/i;
  // أفعال صريحة، ثم جهة الحساب، ثم كلمات أضعف
  var SMS_STRONG_OUT = /\bdebited\b|\bdeducted\b|outgoing|(?:تم|تمت) (?:خصم|سحب|اقتطاع|دفع|تسديد|سداد|ارسال)|خصم (?:مبلغ|عمولة|رسوم|قسط)|صادرة|you(?: have)? sent|استلام دفعت|استلمنا|received your payment/i;
  var SMS_STRONG_IN = /\bcredited\b|incoming|deposit|you(?: have)? received|(?:تم|تمت) (?:ايداع|اضافة)|واردة|استلمت|لقد استلمت/i;
  var SMS_TO_ME = /(?:الى |ل|في )(?:حسابك|محفظتك)|(?:الى|على) محفظتك|(?:to|into) your (?:account|wallet)/i;
  var SMS_FROM_ME = /من (?:حسابك|محفظتك|بطاقتك)|على (?:حسابك|بطاقتك)|from your (?:account|wallet|card)/i;
  var SMS_OUT = /خصم|اقتطاع|سحب|شراء|مشتريات|دفع|تسديد|سداد|شحن|مدين|ارسال|ارسلت|debit(?!\s?card)|purchase|withdr|paid|payment|spent|sent|charged|transferred to|top.?up|recharge|\bpos\b|\batm\b/i;
  var SMS_IN = /ايداع|اضافة|اضيف|راتب|واردة|دائن|استلام|deposit|received|salary/i;
  // أقرب كلمة قبل الرقم تحدد دوره
  var SMS_LABELS = [
    ['bal', /(?:رصيد(?:كم|ك)?|balance|\bbal\b|\bavl\b|available|المتاح|سقف|\blimit\b)(?:(?: (?:حسابك|الحساب|المتاح|الحالي|الجديد|اخر))*(?: بعد (?:هذه |اخر )?(?:ال)?(?:خصم|عملية(?: شراء)?|حركة|سحب|شراء|ايداع|دفع)))?(?: after (?:this )?(?:purchase|transaction|payment|withdrawal))?/gi],
    ['fee', /عمولة|العمولة|رسوم|ضريبة|\bfees?\b|commission/gi],
    ['total', /المجموع|الاجمالي|\btotal\b/gi],
    ['amt', /مبلغ|بقيمة|قيمة الحركة|amount|خصم|سحب|شراء|ايداع|حوالة|تحويل|دفع|debited|credited|purchase|withdrawal|payment|transfer/gi]
  ];

  function latinDigits(s) {
    return String(s).replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
      .replace(/\u066B/g, '.').replace(/\u066C/g, ',').replace(INVISIBLE, '');
  }
  // للمطابقة فقط: لا يدخل في المعرّف ولا في الملاحظة
  function smsFold(text) {
    return text.replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); })
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ');
  }
  // معرّف ثابت للرسالة حتى لا تُسجَّل مرتين
  function smsId(body, date) { return 'sms-' + hashText(date + '|' + latinDigits(body).replace(/\s+/g, ' ').trim()); }

  function smsTwo(n) { return (String(n).length < 2 ? '0' : '') + n; }

  // تاريخ المعرّف كما كان دائماً (yyyy فقط)، حتى لا تتكرر الرسائل المسجلة سابقاً
  function smsIdDate(text, fallbackDate) {
    var d = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d\d)\b/.exec(text), iso = /\b(20\d\d-\d\d-\d\d)\b/.exec(text);
    if (iso && isDate(iso[1])) return iso[1];
    if (d && isDate(d[3] + '-' + smsTwo(d[2]) + '-' + smsTwo(d[1]))) return d[3] + '-' + smsTwo(d[2]) + '-' + smsTwo(d[1]);
    return fallbackDate;
  }

  // يوم/شهر/سنة (الأردن). تاريخ بعد وصول الرسالة ليس تاريخ الحركة
  function smsDate(text, fallbackDate) {
    var months = 'janfebmaraprmayjunjulaugsepoctnovdec';
    var re = /\b(?:(20\d\d)([\/\-.])(\d{1,2})\2(\d{1,2})|(\d{1,2})([\/\-.])(\d{1,2}|[a-z]{3})\6(20\d\d|\d\d))(?![\d\/])/gi, m;
    var max = fallbackDate;
    if (isDate(fallbackDate)) max = new Date(Date.parse(fallbackDate) + 86400000).toISOString().slice(0, 10);
    while ((m = re.exec(text))) {
      var mo = m[1] ? m[3] : m[7];
      if (isNaN(mo)) mo = months.indexOf(mo.toLowerCase()) % 3 ? 0 : months.indexOf(mo.toLowerCase()) / 3 + 1;
      var y = m[1] || (m[8].length === 2 ? '20' + m[8] : m[8]);
      var date = y + '-' + smsTwo(mo) + '-' + smsTwo(m[1] ? m[4] : m[5]);
      if (isDate(date) && date <= max) return date;
    }
    return fallbackDate;
  }

  function smsCurrency(token) {
    if (/USD|\$|دولار/i.test(token)) return 'USD';
    if (/SAR|ريال|ر\./i.test(token)) return 'SAR';
    if (/^فلس/.test(token)) return 'fils';
    return /^(J|د\.|دا$|دينار|دنانير)/i.test(token) ? 'JOD' : 'other';
  }

  function smsLabel(before) {
    var best = '', end = -1, start = 0;
    SMS_LABELS.forEach(function (pair) {
      var re = pair[1], m;
      re.lastIndex = 0;
      while ((m = re.exec(before))) {
        // «شحن رصيد» عملية وليست رصيداً
        if (pair[0] === 'bal' && /(شحن|تعبئة) (ال)?$/.test(before.slice(0, m.index))) continue;
        var e = m.index + m[0].length;
        // كلمة داخل عبارة الرصيد («رصيدك بعد الخصم») لا تغلبها
        if (e > end && !(best === 'bal' && m.index >= start && e <= end)) { best = pair[0]; end = e; start = m.index; }
      }
    });
    return best;
  }

  // كل المبالغ المقرونة بعملة، مع دور كل منها
  function smsAmounts(text) {
    var curs = [], nums = [], m;
    SMS_CUR.lastIndex = 0;
    while ((m = SMS_CUR.exec(text))) {
      // «محمد ا» ليست «د.ا»
      if (/^[\u0621-\u064A]/.test(m[0]) && /(^|[^ل])[\u0621-\u064A]$/.test(text.slice(Math.max(0, m.index - 2), m.index)) &&
          !/(^| )[وبل]$/.test(text.slice(Math.max(0, m.index - 2), m.index))) continue;
      curs.push({ at: m.index, end: m.index + m[0].length, code: smsCurrency(m[0]), used: false });
    }
    SMS_NUM.lastIndex = 0;
    while ((m = SMS_NUM.exec(text))) {
      var at = m.index, end = at + m[0].length, before = text.slice(Math.max(0, at - 20), at), after = text.slice(end, end + 3);
      // أجزاء التاريخ والوقت والنسب وأرقام الحسابات والبطاقات
      if (/\d[\/\-:.,]$|[*#]$|x{2}$/i.test(before) || /^(?:[\/\-:]\d|\s?%|[*x]{2})/i.test(after)) continue;
      if (/^0\d+$/.test(m[0])) continue;
      nums.push({ at: at, end: end, raw: m[0], id: /(?:رقم|ref\.?|a\/c|ending|card|account|حساب(?:ك|كم)?|بطاقة)[ :.]*$/i.test(before) });
    }
    var gap = function (from, to) { return to >= from && /^[ :()\-]{0,3}$/.test(text.slice(from, to)); };
    var list = [];
    nums.forEach(function (n, i) {
      var pre = null, post = null;
      curs.forEach(function (c) {
        if (!c.used && gap(c.end, n.at)) pre = c;
        if (!c.used && gap(n.end, c.at)) post = c;
      });
      // عملة بين رقمين: للأول إن كان مبلغاً بكسور، وإلا لما بعدها
      var next = nums[i + 1];
      if (post && next && gap(post.end, next.at) && (n.id || n.raw.indexOf('.') === -1) && !/\./.test(n.raw)) post = null;
      var c = pre || post;
      if (!c) return;
      c.used = true;
      list.push({ weak: n.id && !pre && n.raw.indexOf('.') === -1, raw: n.raw.replace(/,/g, ''), code: c.code, label: smsLabel(text.slice(Math.max(0, n.at - 60), pre ? pre.at : n.at)),
        equal: /(?:يعادل|equivalent|equiv\.?)[^\d]{0,15}$/i.test(text.slice(Math.max(0, n.at - 30), n.at)) });
    });
    return list;
  }

  // تُرجع {kind, amount, cur, date, note, id} أو null. لا تسجّل شيئاً: المستخدم يراجع كل حركة
  function parseSms(body, fallbackDate) {
    var text = latinDigits(body);
    if (text.length > 1000) return null;
    var t = smsFold(text).replace(SMS_WARNING, '');
    if (SMS_SKIP.test(t) || (SMS_AD.test(t) && !SMS_DONE.test(t))) return null;
    // نسبة مئوية أو فاتورة مستحقة بلا «تم»: إعلان أو تذكير
    if (/\d\s?%|مستحق|\bis due\b|due (?:on|date)/i.test(t) && !/تم|debited|credited|\bpaid\b/i.test(t)) return null;

    var undo = SMS_UNDO.test(t), kind = null;
    var first = function (outRe, inRe) {
      var o = t.search(outRe), i = t.search(inRe);
      if (o === -1 && i === -1) return null;
      return o === -1 || (i !== -1 && i < o) ? 'income' : 'expense';
    };
    kind = undo ? 'income' : first(SMS_STRONG_OUT, SMS_STRONG_IN) || first(SMS_FROM_ME, SMS_TO_ME) || first(SMS_OUT, SMS_IN);
    if (!kind) return null;

    var list = smsAmounts(t).filter(function (a) { return a.label !== 'bal'; });
    // رقم بعد «حساب/بطاقة» بلا كسور: يؤخذ فقط إن لم يوجد غيره
    if (list.some(function (a) { return !a.weak; })) list = list.filter(function (a) { return !a.weak; });
    var pick = function (label) { return list.filter(function (a) { return a.label === label; })[0]; };
    // الإجمالي إن ذُكر، وإلا المبلغ لا العمولة، وإلا العمولة وحدها
    var found = pick('total') || list.filter(function (a) { return a.label !== 'fee'; })[0] || list[0];
    if (!found) return null;
    // عملة أجنبية: نأخذ ما يعادلها بالدينار إن ذُكر
    if (found.code === 'other') found = list.filter(function (a) { return a.equal && a.code === 'JOD'; })[0];
    if (!found) return null;
    var cur = found.code, raw = found.raw;
    if (cur === 'fils') {
      if (!/^\d+$/.test(raw)) return null;
      cur = 'JOD';
      raw = (Number(raw) / 1000).toFixed(3);
    }
    var amount = parseAmount(raw);
    if (!amount) return null;
    var note = text.replace(/\s+/g, ' ').trim();
    var r = { kind: kind, amount: amount, date: smsDate(t, fallbackDate), note: cut(note, 200),
      id: 'sms-' + hashText(smsIdDate(text, fallbackDate) + '|' + note) };
    if (cur !== 'JOD') r.cur = cur;
    return r;
  }

  function isCats(list) {
    var ids = new Set();
    return Array.isArray(list) && list.length > 0 && list.length <= MAX_CATS * LOAD && list.every(function (c) {
      var keys = ['id', 'name', 'group'];
      if (isObject(c) && has(c, 'budget')) keys.push('budget');
      if (isObject(c) && has(c, 'contract')) keys.push('contract');
      if (isObject(c) && has(c, 'flow')) keys.push('flow');
      if (isObject(c) && has(c, 'color')) keys.push('color');
      if (isObject(c) && (has(c, 'phone') || has(c, 'app'))) keys.push('phone', 'app');
      if (!hasExactKeys(c, keys) || (has(c, 'budget') && !c.budget) || (has(c, 'contract') && !c.contract) || (has(c, 'phone') && !c.phone) || typeof c.id !== 'string' || !ID_RE.test(c.id) ||
          ids.has(c.id) || typeof c.name !== 'string' || typeof c.group !== 'string' || checkCat(c) !== null) return false;
      ids.add(c.id);
      return true;
    });
  }
  function isMoves(list) {
    var ids = new Set();
    return Array.isArray(list) && list.length > 0 && list.length <= MAX_MOVES && list.every(function (m) {
      var keys = ['id', 'kind', 'amount', 'date', 'note', 'cat'];
      if (isObject(m) && has(m, 'cur')) keys.push('cur');
      ['proj', 'mem', 'sec'].forEach(function (k) { if (isObject(m) && has(m, k)) keys.push(k); });
      if (!hasExactKeys(m, keys) || (has(m, 'proj') && !m.proj) || (has(m, 'mem') && !m.mem) || (has(m, 'sec') && !m.sec) || (has(m, 'mem') && has(m, 'sec')) || (has(m, 'cur') && OTHER.indexOf(m.cur) === -1) || typeof m.id !== 'string' ||
          !ID_RE.test(m.id) || ids.has(m.id) || typeof m.kind !== 'string' || typeof m.note !== 'string' || checkMove(m) !== null) return false;
      ids.add(m.id);
      return true;
    });
  }
  function listMap(state, key, build) {
    return new Map(((state && state[key]) || []).map(function (x) { return [x.id, build(x)]; }));
  }

  // Spreadsheet formula injection: neutralize cells that start (possibly after
  // whitespace or invisible marks) with a formula trigger.
  function csvCell(value) {
    var s = String(value);
    if (/^[\s\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(s) ||
        /^[\t\r\n]/.test(s)) {
      s = "'" + s;
    }
    return '"' + s.replace(/"/g, '""') + '"';
  }

  // Entries only, oldest first. Amounts have no thousands separator so they stay numeric.
  function toCSV(state) {
    var rows = [['التاريخ', 'النوع', 'الشخص', 'المبلغ', 'ملاحظة']];
    state.entries.slice()
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      .forEach(function (e) {
        rows.push([e.date, (e.type === 'in' ? 'استلمت' : 'حوّلت') + (e.cur ? ' (' + CURRENCIES[e.cur] + ')' : ''), e.person,
          formatAmount(e.amount).replace(/,/g, ''), e.note]);
      });
    return '\uFEFF' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }

  return {
    accountFor: accountFor,
    setAccount: setAccount,
    amountWords: amountWords,
    groupNames: groupNames,
    addGroup: addGroup,
    renameGroup: renameGroup,
    overCap: overCap,
    moveList: moveList,
    setSending: setSending,
    sendingFor: sendingFor,
    saveSection: saveSection,
    removeSection: removeSection,
    addMember: addMember,
    saveMember: saveMember,
    removeMember: removeMember,
    renamePerson: renamePerson,
    memberCount: memberCount,
    saveDue: saveDue,
    dealTotal: dealTotal,
    dealText: dealText,
    setProjectNumber: setProjectNumber,
    removeDue: removeDue,
    memberRecords: memberRecords,
    memberStats: memberStats,
    listRoll: listRoll,
    sectionRoll: sectionRoll,
    people: people,
    checkPerson: checkPerson,
    personRows: personRows,
    setClient: setClient,
    listTotals: listTotals,
    allTotals: allTotals,
    cut: cut,
    GROUPS: GROUPS,
    KINDS: KINDS,
    CAT_COLORS: CAT_COLORS,
    catColor: catColor,
    SUGGESTED: SUGGESTED,
    addSuggested: addSuggested,
    groupLabel: groupLabel,
    groupValue: groupValue,
    projectMoves: projectMoves,
    projectStats: projectStats,
    reserved: reserved,
    saveCat: saveCat,
    removeCat: removeCat,
    saveMove: saveMove,
    removeMove: removeMove,
    movesList: movesList,
    moveTotals: moveTotals,
    spendByCat: spendByCat,
    parseSms: parseSms,
    smsId: smsId,
    addRecurring: addRecurring,
    removeRecurring: removeRecurring,
    advanceRecurring: advanceRecurring,
    dueRecurring: dueRecurring,
    overdueDays: overdueDays,
    parseAmount: parseAmount,
    formatAmount: formatAmount,
    normalizeName: normalizeName,
    nameKey: nameKey,
    emptyState: emptyState,
    addEntry: addEntry,
    updateEntry: updateEntry,
    deleteEntry: deleteEntry,
    setSalary: setSalary,
    salaryFor: salaryFor,
    personBalances: personBalances,
    totals: totals,
    monthSummary: monthSummary,
    mergeStates: mergeStates,
    sameData: sameData,
    serialize: serialize,
    deserialize: deserialize,
    toCSV: toCSV,
    normalizePhone: normalizePhone,
    inputPhone: inputPhone,
    contactFor: contactFor,
    setContact: setContact,
    removeContact: removeContact,
    CURRENCIES: CURRENCIES,
    currenciesOf: currenciesOf,
    usedCurrencies: usedCurrencies,
    monthlyTotals: monthlyTotals,
    settle: settle,
    calculate: calculate
  };
});
