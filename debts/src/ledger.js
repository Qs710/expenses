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
    return { salary: salary, in: sum.in, out: sum.out, remaining: salary + sum.in - sum.out };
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

  function setContact(state, person, phone, app) {
    var name = normalizeName(person), key = nameKey(name);
    if (!key || name.length > MAX_PERSON) return fail(state, 'اسم الشخص مطلوب');
    var digits = inputPhone(phone);
    if (!digits) return fail(state, 'رقم الهاتف غير صحيح. مثال: 0791234567 أو +962791234567');
    if (APPS.indexOf(app) === -1) return fail(state, 'اختر واتساب أو واتساب الأعمال');
    var map = toMap(state.contacts);
    map.set(key, { name: name, phone: digits, app: app });
    if (map.size > MAX_CONTACTS) return fail(state, 'وصلت للحد الأقصى من جهات الاتصال');
    return success(withContacts(state, map));
  }

  function removeContact(state, person) {
    var map = toMap(state.contacts);
    map.delete(nameKey(person));
    return withContacts(state, map);
  }

  function isContacts(o) {
    return isObject(o) && Object.keys(o).length <= MAX_CONTACTS && Object.keys(o).every(function (k) {
      var c = o[k];
      return hasExactKeys(c, ['name', 'phone', 'app']) && typeof c.name === 'string' && c.name.length <= MAX_PERSON &&
        k !== '' && nameKey(c.name) === k && typeof c.phone === 'string' && PHONE_RE.test(c.phone) &&
        normalizePhone('+' + c.phone) === c.phone && APPS.indexOf(c.app) !== -1;
    });
  }

  // ترتيب مفاتيح ثابت حتى تصح المقارنة عند الدمج
  function contactsMap(state) {
    return new Map(Object.entries((state && state.contacts) || {}).map(function (kv) {
      return [kv[0], { name: kv[1].name, phone: kv[1].phone, app: kv[1].app }];
    }));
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
    return withRecurring(withContacts({
      version: 1,
      salaryFrom: salary('salaryFrom'),
      salaries: salary('salaries'),
      entries: Array.from(mergeMaps(byId(base), byId(local), byId(remote)).values())
    }, mergeMaps(contactsMap(base), contactsMap(local), contactsMap(remote))),
    Array.from(mergeMaps(recurringMap(base), recurringMap(local), recurringMap(remote)).values()));
  }

  function canonical(state) {
    var sorted = function (o) { return Object.keys(o).sort().map(function (k) { return [k, o[k]]; }); };
    var entries = Array.from(byId(state).values()).sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    var contacts = Array.from(contactsMap(state)).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    var recurring = Array.from(recurringMap(state)).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    return JSON.stringify([sorted(state.salaryFrom), sorted(state.salaries), entries, contacts, recurring]);
  }

  function sameData(a, b) { return canonical(a) === canonical(b); }

  // الإصدار 2 فقط عند وجود عملة غير الدينار، حتى ترفضه النسخ القديمة بـ«حدّث» بدل أن تقرأه خطأ
  function serialize(state) {
    // والإصدار 3 عند وجود عناصر متكررة، للسبب نفسه
    var v = state.recurring ? 3 : state.entries.some(function (e) { return e.cur; }) ? 2 : 1;
    return JSON.stringify(Object.assign({}, state, { version: v }));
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
    if (isObject(d) && d.version > 3) {
      return Object.assign(bad('البيانات من إصدار أحدث من التطبيق. حدّث الصفحة.'), { newer: true });
    }
    var keys = ['version', 'salaryFrom', 'salaries', 'entries'];
    // contacts اختياري: البيانات القديمة لا تحتويه
    if (isObject(d) && has(d, 'contacts')) keys.push('contacts');
    if (isObject(d) && has(d, 'recurring')) keys.push('recurring');
    if (!hasExactKeys(d, keys)) return bad('بنية الملف غير صحيحة');
    if (d.version !== 1 && d.version !== 2 && d.version !== 3) return bad('إصدار الملف غير مدعوم');
    // العناصر المتكررة والإصدار 3 متلازمان
    if ((d.version === 3) !== has(d, 'recurring')) return bad('بنية الملف غير صحيحة');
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
    if (has(d, 'contacts') && !isContacts(d.contacts)) return bad('بيانات جهات الاتصال غير صحيحة');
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
    return Array.isArray(list) && list.length > 0 && list.length <= MAX_RECURRING && list.every(function (r) {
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
    cut: cut,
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
