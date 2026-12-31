/* التصدير: Excel و PDF وصورة، بدون مكتبات. report/xlsx/pdf نقية، draw تحتاج المتصفح. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ledger.js'));
  else root.Export = factory(root.Ledger);
})(typeof window !== 'undefined' ? window : this, function (L) {
  'use strict';

  function curSuffix(cur) { return cur && cur !== 'JOD' ? ' (' + L.CURRENCIES[cur] + ')' : ''; }

  // اسم الفئة، ومعه المشروع إن كانت الحركة مربوطة بمشروع
  function catText(state, m) {
    var name = function (id) {
      var c = (state.cats || []).filter(function (x) { return x.id === id; })[0];
      return c ? c.name : '';
    };
    return [name(m.cat) || 'بدون فئة', m.proj && name(m.proj)].filter(Boolean).join(' · ');
  }

  function listRows(state, month) {
    var rows = [];
    var name = function (key, id) { return ((state[key] || []).filter(function (x) { return x.id === id; })[0] || {}).name || ''; };
    var types = { theirs: 'له عليّ', paid: 'دفعت له', mine: 'لي عليه', got: 'قبضت منه' };
    (state.members || []).forEach(function (m) {
      L.memberRecords(state, m.id).forEach(function (r) {
        if (month && r.date.slice(0, 7) !== month) return;
        rows.push({ list: name('cats', m.proj), section: name('sections', m.sec), person: m.name, date: r.date,
          type: (r.deal ? 'اتفاق' : types[r.type]) + curSuffix(r.cur), amount: r.amount,
          note: [r.deal && L.dealText(r.deal, r.amount), r.note].filter(Boolean).join(' — ') });
      });
    });
    return rows;
  }

  // month = null يعني كل الحركات. الأرصدة دائماً من كل الأشهر.
  function report(state, month) {
    var entries = state.entries.filter(function (e) { return !month || e.date.slice(0, 7) === month; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var totals = L.allTotals(state), summary = [];
    if (month) {
      var m = L.monthSummary(state, month);
      summary = [['الراتب', m.salary], ['استلمت', m.in], ['حوّلت', m.out], ['دخل آخر', m.income], ['مصاريف', m.expense], ['المتبقي', m.remaining]];
    }
    if (!month && state.moves) {
      var t = L.moveTotals(state.moves);
      summary.push(['مجموع الدخل (بدون الراتب)', t.income], ['مجموع المصاريف', t.expense]);
    }
    summary.push(['مجموع اللي عليّ', totals.iOwe], ['مجموع اللي إلي', totals.owedToMe]);
    L.usedCurrencies(state).slice(1).forEach(function (cur) {
      var t = L.allTotals(state, cur);
      summary.push(['اللي عليّ (' + L.CURRENCIES[cur] + ')', t.iOwe], ['اللي إلي (' + L.CURRENCIES[cur] + ')', t.owedToMe]);
    });
    return {
      // سجلات أشخاص القوائم: المستحقات لا تظهر في أي ورقة أخرى
      lists: listRows(state, month),
      title: 'Wallet — ' + (month ? 'شهر \u2066' + month + '\u2069' : 'كل الحركات'),
      summary: summary,
      // رصيد واحد لكل شخص: ديونه العامة ومشاريعه معاً
      people: [].concat.apply([], L.people(state).map(function (p) {
        return Object.keys(L.CURRENCIES).filter(function (cur) { return p.net[cur] !== undefined; }).map(function (cur) {
          var b = p.net[cur];
          return { person: p.person, label: (b > 0 ? 'عليّ له' : b < 0 ? 'إلي عنده' : 'مسدد') + curSuffix(cur), amount: Math.abs(b) };
        });
      })),
      moves: L.movesList(state, month).reverse().map(function (m) {
        return { date: m.date, type: L.KINDS[m.kind] + curSuffix(m.cur), cat: catText(state, m), amount: m.amount, note: m.note };
      }),
      entries: entries.map(function (e) {
        return { date: e.date, type: (e.type === 'in' ? 'استلمت' : 'حوّلت') + curSuffix(e.cur), person: e.person, amount: e.amount, note: e.note };
      })
    };
  }

  /* ---------- كشف شخص واحد يُرسل له ---------- */
  // الصياغة من طرف المستلم («لك» / «عليك»). لا راتب ولا مجاميع ولا أشخاص آخرين ولا أرقام هواتف.
  // الملاحظات قد تذكر غيره، فلا تُرفق إلا بطلب.
  function statement(state, key, opts) {
    var o = opts || {};
    var p = L.personBalances(state).filter(function (x) { return x.key === key; })[0];
    if (!p) return null;
    var entries = state.entries.filter(function (e) { return L.nameKey(e.person) === key; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      .map(function (e) {
        return { date: e.date, type: (e.type === 'in' ? 'حوالة منك لي' : 'حوالة مني لك') + curSuffix(e.cur), amount: e.amount, note: o.notes ? e.note : '' };
      });
    var pairs = L.currenciesOf(p);
    var owing = pairs.filter(function (x) { return x[1].balance; }).map(function (x) {
      return (x[1].balance > 0 ? 'لك عندي ' : 'عليك لي ') + L.formatAmount(Math.abs(x[1].balance)) + ' ' + L.CURRENCIES[x[0]];
    });
    return {
      kind: 'statement',
      title: 'كشف حساب: ' + p.person,
      asOf: o.asOf || '',
      notes: !!o.notes,
      balanceText: owing.join('، و') || 'الحساب مسدد بالكامل',
      summary: [].concat.apply([], pairs.map(function (x) {
        return [['مجموع حوالاتك لي' + curSuffix(x[0]), x[1].in], ['مجموع حوالاتي لك' + curSuffix(x[0]), x[1].out]];
      })),
      entries: entries
    };
  }

  /* ---------- كشف شخص من القوائم (وديونه العامة عند «الكل») ---------- */
  // الصياغة من طرف المستلم. بيانات هذا الشخص وحده: لا ميزانية القائمة ولا غيره
  var LOG_TYPES = { theirs: 'مستحق لك', paid: 'دفعة مني لك', mine: 'مستحق عليك', got: 'دفعة منك لي', free: 'دفعات زبون (ليست ديناً)', 'in': 'حوالة منك لي', out: 'حوالة مني لك' };
  function side(balance, cur) {
    if (!balance) return 'مسدد';
    return (balance > 0 ? 'لك عندي ' : 'عليك لي ') + L.formatAmount(Math.abs(balance)) + ' ' + L.CURRENCIES[cur];
  }
  function personStatement(state, key, opts) {
    var o = opts || {};
    var all = L.personRows(state, key, { proj: o.proj, general: o.general });
    if (!all.length) return null;
    var person = L.people(state).filter(function (p) { return p.key === key; })[0];
    var from = o.from || '';
    var shown = all.filter(function (r) { return r.date >= from; });
    var before = {}, last = {};
    all.forEach(function (r) {
      if (r.date < from) before[r.cur] = r.after;
      last[r.cur] = r.after;
    });
    var owing = Object.keys(last).filter(function (cur) { return last[cur]; }).map(function (cur) { return side(last[cur], cur); });
    var lists = [];
    var where = function (r) { return [r.list, r.section].filter(Boolean).join(' › '); };
    all.forEach(function (r) { var w = where(r); if (w && lists.indexOf(w) === -1) lists.push(w); });
    return {
      kind: 'log',
      title: 'كشف حساب: ' + person.person,
      // اسم القائمة والقسم يظهر مرة واحدة إن كان واحداً
      where: lists.join('، '),
      asOf: o.asOf || '',
      from: from,
      balanceText: owing.join('، و') || 'الحساب مسدد بالكامل',
      opening: Object.keys(before).filter(function (cur) { return before[cur]; }).map(function (cur) { return side(before[cur], cur); }),
      rows: shown.map(function (r) {
        var parts = [LOG_TYPES[r.type]];
        if (r.deal) parts.push(L.dealText(r.deal, r.amount));
        if (lists.length > 1 && where(r)) parts.push(where(r));
        if (o.notes && r.note) parts.push(r.note);
        return { date: r.date, type: parts.join(' — '), amount: r.amount, cur: r.cur, after: r.after };
      })
    };
  }
  /* ---------- فاتورة شخص واحد ---------- */
  // جدول لكل عملة برصيدها الجاري، ثم «المطلوب». بيانات هذا الشخص وحده
  // opts.proj: مشروع واحد؛ opts.general: حسابه العام وكل مشاريعه معاً
  function invoice(state, key, opts) {
    var o = opts || {};
    var all = L.personRows(state, key, { proj: o.proj, general: o.general });
    if (!all.length) return null;
    var person = L.people(state).filter(function (p) { return p.key === key; })[0];
    var where = [], groups = [], general = false;
    all.forEach(function (r) {
      var place = [r.list, r.section].filter(Boolean).join(' › ');
      if (!place) general = true;
      else if (where.indexOf(place) === -1) where.push(place);
    });
    // اسم المشروع يُكتب على السطر متى اختلطت المشاريع ببعضها أو بالحساب العام
    var mixed = where.length + (general ? 1 : 0) > 1;
    Object.keys(L.CURRENCIES).forEach(function (cur) {
      var mine = all.filter(function (r) { return r.cur === cur; });
      if (!mine.length) return;
      var g = { cur: cur, debit: 0, credit: 0, balance: mine[mine.length - 1].after };
      g.rows = mine.map(function (r) {
        var parts = [LOG_TYPES[r.type]];
        if (r.deal) parts.push(L.dealText(r.deal, r.amount));
        var place = [r.list, r.section].filter(Boolean).join(' › ');
        if (mixed) parts.push(place || 'حساب عام');
        if (o.notes && r.note) parts.push(r.note);
        g[r.sign > 0 ? 'credit' : 'debit'] += r.amount;
        return { date: r.date, text: parts.join(' — '), debit: r.sign > 0 ? 0 : r.amount, credit: r.sign > 0 ? r.amount : 0, after: r.after };
      });
      groups.push(g);
    });
    return {
      kind: 'invoice',
      person: person.person,
      title: 'فاتورة — كشف حساب',
      where: where.join('، '),
      asOf: o.asOf || '',
      groups: groups,
      due: groups.map(function (g) {
        var amount = L.formatAmount(Math.abs(g.balance)) + ' ' + L.CURRENCIES[g.cur];
        if (!g.balance) return 'المطلوب: لا شيء — حساب ال' + L.CURRENCIES[g.cur] + ' مسدد';
        return g.balance < 0 ? 'المطلوب منك: ' + amount : 'المطلوب لك (عليّ دفعه): ' + amount;
      })
    };
  }
  function invoiceLines(r, row) {
    var money = function (f) { return L.formatAmount(f); };
    var full = function (text, style) { row([[text, W - M - 16, W - 2 * M - 32]], style); };
    if (r.head) full(r.head, 'head');
    full(r.title, 'band');
    full('السيد/ة: ' + r.person, 'head');
    if (r.asOf) full('التاريخ: \u2066' + r.asOf + '\u2069');
    if (r.where) full('المشروع: ' + r.where);
    // [التاريخ، البيان، عليك، لك، الرصيد]
    var cols = function (e, numbers) {
      return [[e[0], W - M - 12, 156, numbers], [e[1], 1000, 350], [e[2], 630, 170, numbers], [e[3], 440, 170, numbers], [e[4], 250, 180, numbers]];
    };
    var after = function (b) { return !b ? 'مسدد' : (b > 0 ? 'لك ' : 'عليك ') + money(Math.abs(b)); };
    r.groups.forEach(function (g) {
      full('الحركات بال' + L.CURRENCIES[g.cur], 'section');
      var header = row(cols(['التاريخ', 'البيان', 'عليك', 'لك', 'الرصيد']), 'th');
      g.rows.forEach(function (e, i) {
        row(cols([e.date, e.text, e.debit ? money(e.debit) : '—', e.credit ? money(e.credit) : '—', after(e.after)], true),
          i % 2 ? 'zebra' : '').repeat = header;
      });
      row(cols(['', 'المجموع', money(g.debit), money(g.credit), after(g.balance)], true), 'total').repeat = header;
    });
    r.due.forEach(function (text) { full(text, 'due'); });
    if (r.foot) full(r.foot);
  }

  /* ---------- فاتورة مشروع ---------- */
  // opts.full: الكاملة (أعضاء ومصاريف). وإلا «للزبون»: المقبوض منه وحده، بلا أسماء ولا تكاليف ولا ملاحظات
  function projectInvoice(state, id, opts) {
    var o = opts || {};
    var project = (state.cats || []).filter(function (c) { return c.id === id && c.group === 'project'; })[0];
    if (!project) return null;
    var members = (state.members || []).filter(function (m) { return m.proj === id; });
    var records = new Map(members.map(function (m) { return [m.id, L.memberRecords(state, m.id)]; }));
    var moves = (state.moves || []).filter(function (m) { return L.moveList(state, m) === id; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    // العامل: له أجر، أو دفعنا له ما لا يقل عما قبضناه منه. بالاسم في المشروع كله، لا بالعضوية الواحدة
    var people = new Map();
    members.forEach(function (m) {
      var key = L.nameKey(m.name), x = people.get(key) || { wage: false, paid: {}, got: {} };
      records.get(m.id).forEach(function (r) {
        if (r.type === 'theirs') x.wage = true;
        else if (r.type === 'paid' || r.type === 'got') x[r.type][r.cur] = (x[r.type][r.cur] || 0) + r.amount;
      });
      people.set(key, x);
    });
    var nameOf = new Map(members.map(function (m) { return [m.id, L.nameKey(m.name)]; }));
    var flagged = new Set(members.filter(function (m) { return m.client; }).map(function (m) { return L.nameKey(m.name); }));
    var worker = function (mem) {
      if (flagged.has(nameOf.get(mem))) return false;
      var x = people.get(nameOf.get(mem));
      return !!x && (x.wage || Object.keys(x.paid).some(function (c) { return x.paid[c] >= (x.got[c] || 0); }));
    };
    // ما أعدناه للزبون يظهر سطراً بالسالب
    var client = function (mem) { var x = people.get(nameOf.get(mem)); return flagged.has(nameOf.get(mem)) || (!!x && !worker(mem) && Object.keys(x.got).length > 0); };
    if (!o.full) moves = moves.filter(function (m) { return m.kind === 'income' ? !worker(m.mem) : client(m.mem); });
    var money = function (f) { return L.formatAmount(f); };
    var out = { kind: 'project', full: !!o.full, project: project.name, asOf: o.asOf || '',
      title: o.full ? 'فاتورة المشروع الكاملة' : 'فاتورة — دفعات مستلمة', sections: [], due: [] };
    var ofCur = function (cur) { return moves.filter(function (m) { return (m.cur || 'JOD') === cur; }); };
    var total = function (list, kind) { return list.reduce(function (n, m) { return n + (m.kind === kind ? m.amount : 0); }, 0); };
    var used = Object.keys(L.CURRENCIES).filter(function (cur) { return ofCur(cur).length; });
    if (!o.full) {
      used.forEach(function (cur) {
        var list = ofCur(cur), net = total(list, 'income') - total(list, 'expense');
        var sum = (net < 0 ? '\u200E-' : '') + money(Math.abs(net));
        out.sections.push({ title: 'الدفعات بال' + L.CURRENCIES[cur], cols: 'client', dated: true,
          header: ['التاريخ', 'البيان', 'المبلغ'], rows: list.map(function (m) {
            return m.kind === 'income' ? [m.date, 'دفعة مستلمة', money(m.amount)] : [m.date, 'مبلغ أُعيد لك', '\u200E-' + money(m.amount)];
          }),
          total: ['', 'المجموع', sum] });
        out.due.push('مجموع المقبوض منك: ' + sum + ' ' + L.CURRENCIES[cur]);
      });
      return out.sections.length ? out : null;
    }
    used.forEach(function (cur) {
      var got = total(ofCur(cur), 'income'), spent = total(ofCur(cur), 'expense'), unit = ' ' + L.CURRENCIES[cur];
      out.due.push('المقبوض: ' + money(got) + unit, 'المصروف: ' + money(spent) + unit,
        'الصافي النقدي: ' + (got < spent ? '\u200E-' : '') + money(Math.abs(got - spent)) + unit);
    });
    var names = new Map(members.map(function (m) {
      var section = (state.sections || []).filter(function (x) { return x.id === m.sec; })[0];
      return [m.id, m.name + (section ? ' (' + section.name + ')' : '')];
    }));
    var stats = members.map(function (m) { return { id: m.id, name: names.get(m.id), cur: L.memberStats(state, m.id).cur }; });
    Object.keys(L.CURRENCIES).forEach(function (cur) {
      var rows = [], agreed = 0, paid = 0, owe = 0, claim = 0;
      stats.forEach(function (m) {
        var t = m.cur[cur];
        if (!t) return;
        // من سجله قبض فقط (كالزبون): «المتفق» ما لنا عنده و«المدفوع» ما قبضناه
        var income = !t.theirs && (!t.paid || client(m.id));
        // وما قبضناه منه زيادة على المتفق ليس أجراً باقياً له
        var balance = income ? Math.min(t.balance, 0) : t.balance;
        if (!income) { agreed += t.theirs; paid += t.paid; }
        if (balance > 0) owe += balance;
        else claim -= balance;
        var got = t.got - t.paid;
        rows.push([m.name + (income ? ' — قبض' : ''), money(income ? t.mine : t.theirs), (income && got < 0 ? '\u200E-' : '') + money(Math.abs(income ? got : t.paid)),
          !balance ? (income ? '—' : 'مسدد') : (balance > 0 ? 'له ' : 'لنا ') + money(Math.abs(balance))]);
        // ما لنا عليه وما قبضناه منه يدخلان في «الباقي»، فيظهران بسطر
        if (!income && (t.mine || t.got)) rows.push(['↳ لنا عليه / قبضنا منه', money(t.mine), money(t.got), '']);
      });
      if (!rows.length) return;
      out.sections.push({ title: 'الأعضاء بال' + L.CURRENCIES[cur], cols: 'members',
        header: ['الاسم', 'المتفق عليه', 'المدفوع', 'الباقي'], rows: rows, total: ['مجموع أجور الأعضاء', money(agreed), money(paid), ''] });
      if (owe) out.due.push('الباقي للأعضاء: ' + money(owe) + ' ' + L.CURRENCIES[cur]);
      if (claim) out.due.push('الباقي لنا عند الأعضاء: ' + money(claim) + ' ' + L.CURRENCIES[cur]);
    });
    used.forEach(function (cur) {
      var list = ofCur(cur);
      out.sections.push({ title: 'الحركات بال' + L.CURRENCIES[cur], cols: 'moves', dated: true,
        header: ['التاريخ', 'البيان', 'مقبوض', 'مصروف'],
        rows: list.map(function (m) {
          var cat = m.cat !== id && (state.cats || []).filter(function (c) { return c.id === m.cat; })[0];
          var parts = [names.get(m.mem) || (cat && cat.name) || (m.kind === 'income' ? 'دفعة مستلمة' : 'مصروف')];
          if (o.notes && m.note) parts.push(m.note);
          return [m.date, parts.join(' — '), m.kind === 'income' ? money(m.amount) : '—', m.kind === 'expense' ? money(m.amount) : '—'];
        }),
        total: ['', 'المجموع', money(total(list, 'income')), money(total(list, 'expense'))] });
    });
    return out.sections.length ? out : null;
  }
  // [الحافة اليمنى، العرض، رقم؟] لكل عمود
  var PROJECT_COLS = {
    client: [[1168, 220, true], [930, 450], [330, 260, true]],
    moves: [[1168, 170, true], [990, 460], [510, 210, true], [280, 210, true]],
    members: [[1168, 420], [720, 190, true], [510, 190, true], [300, 230, true]]
  };
  function projectLines(r, row) {
    var full = function (text, style) { row([[text, W - M - 16, W - 2 * M - 32]], style); };
    if (r.head) full(r.head, 'head');
    full(r.title, 'band');
    full('المشروع: ' + r.project, 'head');
    if (r.asOf) full('التاريخ: \u2066' + r.asOf + '\u2069');
    r.sections.forEach(function (s) {
      var cells = function (values, numbers) {
        return PROJECT_COLS[s.cols].map(function (c, i) { return [values[i], c[0], c[1], numbers && c[2]]; });
      };
      full(s.title, 'section');
      var header = row(cells(s.header), 'th');
      s.rows.forEach(function (values, i) { row(cells(values, true), i % 2 ? 'zebra' : '').repeat = header; });
      row(cells(s.total, true), 'total').repeat = header;
    });
    r.due.forEach(function (text) { full(text, 'due'); });
    if (r.foot) full(r.foot);
  }

  // نص للواتساب أو الرسالة: العنوان والرصيد دائماً، ثم أحدث الحركات ما دام الطول يسمح
  function logText(s, max) {
    var period = s.from ? 'من تاريخ \u2066' + s.from + '\u2069' + (s.opening.length ? '، رصيد سابق: ' + s.opening.join('، و') : '') : '';
    var head = [s.title, s.where, asOfText(s), period, 'الرصيد: ' + s.balanceText].filter(Boolean);
    // أسماء القوائم الطويلة لا تقصّ الرصيد
    if (s.where && head.join('\n').length > max) head.splice(1, 1);
    var rows = s.rows.map(function (r) {
      return '\u2066' + r.date + '\u2069 ' + r.type + ': ' + L.formatAmount(r.amount) + (r.cur === 'JOD' ? '' : ' ' + L.CURRENCIES[r.cur]);
    });
    var shown = [], length = head.join('\n').length + 30;
    for (var i = rows.length - 1; i >= 0 && length + rows[i].length + 1 <= max; i--) {
      shown.unshift(rows[i]);
      length += rows[i].length + 1;
    }
    var left = rows.length - shown.length;
    if (left) shown.unshift('(وحركات أقدم: ' + left + ')');
    return L.cut(head.concat(shown).join('\n'), max);
  }

  function asOfText(s) { return s.asOf ? 'حتى تاريخ \u2066' + s.asOf + '\u2069' : ''; }

  function statementText(s) {
    return [s.title, asOfText(s), 'الرصيد: ' + s.balanceText].filter(Boolean).join('\n');
  }

  /* ---------- أدوات ---------- */
  function utf8(s) { return new TextEncoder().encode(s); }
  function concat(parts) {
    var out = new Uint8Array(parts.reduce(function (n, p) { return n + p.length; }, 0)), at = 0;
    parts.forEach(function (p) { out.set(p, at); at += p.length; });
    return out;
  }

  /* ---------- ZIP بدون ضغط ---------- */
  var CRC = [];
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    CRC.push(c >>> 0);
  }
  function crc32(b) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function record(fields) {
    var bytes = [];
    fields.forEach(function (f) { for (var i = 0; i < f[0]; i++) bytes.push((f[1] >>> (8 * i)) & 255); });
    return new Uint8Array(bytes);
  }
  function zip(files) {
    var parts = [], central = [], offset = 0;
    files.forEach(function (f) {
      var name = utf8(f[0]), data = utf8(f[1]), crc = crc32(data);
      var common = [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x21], [4, crc], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
      var local = concat([record([[4, 0x04034b50]].concat(common)), name, data]);
      central.push(concat([record([[4, 0x02014b50], [2, 20]].concat(common, [[2, 0], [2, 0], [2, 0], [4, 0], [4, offset]])), name]));
      parts.push(local);
      offset += local.length;
    });
    var dir = concat(central);
    parts.push(dir, record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, dir.length], [4, offset], [2, 0]]));
    return concat(parts);
  }

  /* ---------- Excel ---------- */
  function xml(s) {
    return String(s).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\uD800-\uDFFF]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // {m: fils} = مبلغ رقمي؛ أي نص آخر يُكتب كنص (لا يُنفَّذ كمعادلة)
  function sheet(rows, widths) {
    var body = rows.map(function (row) {
      return '<row>' + row.map(function (v) {
        if (v && typeof v === 'object') return '<c s="1"><v>' + v.m / 1000 + '</v></c>';
        return '<c t="inlineStr" s="2"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
      }).join('') + '</row>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><cols>' +
      widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') +
      '</cols><sheetData>' + body + '</sheetData></worksheet>';
  }
  // [[اسم الورقة، الصفوف، عرض الأعمدة]]
  function sheetsOf(r) {
    if (r.kind === 'moves') {
      return [['المصاريف والدخل', [[r.title], ['التاريخ', 'النوع', 'الفئة', 'المبلغ', 'العملة', 'ملاحظة']]
        .concat(r.rows.map(function (m) { return [m[0], m[1], m[2], { m: m[3] }, m[4], m[5]]; })), [14, 10, 24, 16, 10, 40]]];
    }
    if (r.kind === 'statement') {
      var header = ['التاريخ', 'البيان', 'المبلغ'].concat(r.notes ? ['ملاحظة'] : []);
      return [['كشف الحساب', [[r.title], [asOfText(r)], ['الرصيد', r.balanceText]]
        .concat(r.summary.map(function (s) { return [s[0], { m: s[1] }]; }), [[''], header],
          r.entries.map(function (e) { return [e.date, e.type, { m: e.amount }].concat(r.notes ? [e.note] : []); })),
      [22, 30, 16, 40]]];
    }
    var summary = [[r.title]].concat(r.summary.map(function (s) { return [s[0], { m: s[1] }]; }),
      [[''], ['الشخص', 'المبلغ', 'الحالة (كل الأشهر)']],
      r.people.map(function (p) { return [p.person, { m: p.amount }, p.label]; }));
    var entries = [['التاريخ', 'النوع', 'الشخص', 'المبلغ', 'ملاحظة']].concat(r.entries.map(function (e) {
      return [e.date, e.type, e.person, { m: e.amount }, e.note];
    }));
    var sheets = [['الملخص', summary, [28, 16, 20]], ['الحركات', entries, [14, 10, 24, 16, 40]]];
    if (r.moves && r.moves.length) {
      sheets.push(['المصاريف والدخل', [['التاريخ', 'النوع', 'الفئة', 'المبلغ', 'ملاحظة']].concat(r.moves.map(function (m) {
        return [m.date, m.type, m.cat, { m: m.amount }, m.note];
      })), [14, 14, 24, 16, 40]]);
    }
    if (r.lists && r.lists.length) {
      sheets.push(['القوائم', [['القائمة', 'القسم', 'الشخص', 'التاريخ', 'النوع', 'المبلغ', 'ملاحظة']].concat(r.lists.map(function (x) {
        return [x.list, x.section, x.person, x.date, x.type, { m: x.amount }, x.note];
      })), [20, 18, 22, 14, 16, 16, 40]]);
    }
    return sheets;
  }
  function xlsx(r) {
    var sheets = sheetsOf(r);
    var ns = 'http://schemas.openxmlformats.org/', head = '<?xml version="1.0" encoding="UTF-8"?>';
    var type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    var rel = function (id, kind, target) {
      return '<Relationship Id="' + id + '" Type="' + ns + 'officeDocument/2006/relationships/' + kind + '" Target="' + target + '"/>';
    };
    var rels = function (x) { return head + '<Relationships xmlns="' + ns + 'package/2006/relationships">' + x + '</Relationships>'; };
    var override = function (part, kind) { return '<Override PartName="/xl/' + part + '" ContentType="' + type + kind + '+xml"/>'; };
    return zip([
      ['[Content_Types].xml', head + '<Types xmlns="' + ns + 'package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        override('workbook.xml', 'sheet.main') + override('styles.xml', 'styles') +
        sheets.map(function (x, i) { return override('worksheets/sheet' + (i + 1) + '.xml', 'worksheet'); }).join('') + '</Types>'],
      ['_rels/.rels', rels(rel('rId1', 'officeDocument', 'xl/workbook.xml'))],
      ['xl/workbook.xml', head + '<workbook xmlns="' + ns + 'spreadsheetml/2006/main" xmlns:r="' + ns + 'officeDocument/2006/relationships"><sheets>' +
        sheets.map(function (x, i) { return '<sheet name="' + x[0] + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', rels(sheets.map(function (x, i) { return rel('rId' + (i + 1), 'worksheet', 'worksheets/sheet' + (i + 1) + '.xml'); }).join('') +
        rel('rId' + (sheets.length + 1), 'styles', 'styles.xml'))],
      ['xl/styles.xml', head + '<styleSheet xmlns="' + ns + 'spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.000"/></numFmts>' +
        '<fonts count="1"><font><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf numFmtId="164" applyNumberFormat="1"/><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>'],
    ].concat(sheets.map(function (x, i) { return ['xl/worksheets/sheet' + (i + 1) + '.xml', sheet(x[1], x[2])]; })));
  }

  /* ---------- PDF: كل صفحة صورة JPEG ---------- */
  function pdf(pages) {
    var parts = [utf8('%PDF-1.4\n')], offsets = [], length = parts[0].length;
    var push = function (b) { parts.push(b); length += b.length; };
    var object = function (body, stream) {
      offsets.push(length);
      push(utf8(offsets.length + ' 0 obj\n' + body + '\n'));
      if (stream) { push(utf8('stream\n')); push(stream); push(utf8('\nendstream\n')); }
      push(utf8('endobj\n'));
    };
    var kids = pages.map(function (p, i) { return (3 + i * 3) + ' 0 R'; }).join(' ');
    object('<< /Type /Catalog /Pages 2 0 R >>');
    object('<< /Type /Pages /Count ' + pages.length + ' /Kids [' + kids + '] >>');
    pages.forEach(function (p, i) {
      var id = 3 + i * 3, height = Math.round(595 * p.h / p.w);
      var draw = utf8('q 595 0 0 ' + height + ' 0 0 cm /Im Do Q');
      object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 ' + height + '] /Resources << /XObject << /Im ' + (id + 2) + ' 0 R >> >> /Contents ' + (id + 1) + ' 0 R >>');
      object('<< /Length ' + draw.length + ' >>', draw);
      object('<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.jpeg.length + ' >>', p.jpeg);
    });
    var xref = length;
    push(utf8('xref\n0 ' + (offsets.length + 1) + '\n0000000000 65535 f \n' +
      offsets.map(function (o) { return ('000000000' + o).slice(-10) + ' 00000 n \n'; }).join('') +
      'trailer\n<< /Size ' + (offsets.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF'));
    return concat(parts);
  }

  /* ---------- الرسم على canvas (للصورة و PDF) ---------- */
  var W = 1240, PAGE = 1754, M = 60, ROW = 48;

  // صفوف التقرير: كل خلية [نص، حافة يمنى، عرض، رقم؟]
  function lines(r) {
    var out = [];
    var row = function (cells, style) { var x = { cells: cells, style: style || '' }; out.push(x); return x; };
    var money = function (f) { return L.formatAmount(f); };
    var foot = function () {
      if (r.foot) row([[r.foot, W - M, W - 2 * M]]);
      return out;
    };
    if (r.logo) out.push({ cells: [], style: '', logo: r.logo });
    if (r.kind === 'project') {
      projectLines(r, row);
      return out;
    }
    if (r.kind === 'invoice') {
      invoiceLines(r, row);
      return out;
    }
    if (r.head) row([[r.head, W - M, W - 2 * M]], 'head');
    row([[r.title, W - M, W - 2 * M]], 'title');
    if (r.kind === 'log') {
      if (r.where) row([[r.where, W - M, W - 2 * M]]);
      if (r.asOf) row([[asOfText(r), W - M, W - 2 * M]]);
      row([[r.balanceText, W - M, W - 2 * M]], 'head');
      if (r.from) row([['من تاريخ \u2066' + r.from + '\u2069' + (r.opening.length ? ' — رصيد سابق: ' + r.opening.join('، و') : ''), W - M, W - 2 * M]]);
      var logCols = function (e) { return [[e[0], W - M, 170, e[4]], [e[1], 990, 440], [e[2], 530, 190, e[4]], [e[3], 310, 250]]; };
      row(logCols(['التاريخ', 'البيان', 'المبلغ', 'الرصيد بعدها']), 'bold');
      r.rows.forEach(function (e) {
        var after = !e.after ? 'مسدد' : (e.after > 0 ? 'لك ' : 'عليك ') + money(Math.abs(e.after));
        row(logCols([e.date, e.type + (e.cur === 'JOD' ? '' : ' (' + L.CURRENCIES[e.cur] + ')'), money(e.amount), after, true]).map(function (cell, i) {
          return i === 3 ? cell.slice(0, 3) : cell;
        }));
      });
      if (!r.rows.length) row([['لا حركات في هذه الفترة.', W - M, 600]]);
      row([['المجموع: ' + r.balanceText, W - M, W - 2 * M]], 'bold');
      return foot();
    }
    if (r.kind === 'statement') {
      if (r.asOf) row([[asOfText(r), W - M, W - 2 * M]]);
      row([[r.balanceText, W - M, W - 2 * M]], 'head');
      r.summary.forEach(function (s) { row([[s[0], W - M, 600], [money(s[1]), 480, 420, true]]); });
      row([['الحوالات', W - M, 600]], 'head');
      var cols = function (e) {
        return r.notes ? [[e[0], W - M, 180, e[4]], [e[1], 980, 220], [e[2], 740, 220, e[4]], [e[3], 490, 430]]
          : [[e[0], W - M, 250, e[4]], [e[1], 870, 400], [e[2], 400, 340, e[4]]];
      };
      row(cols(['التاريخ', 'البيان', 'المبلغ', 'ملاحظة']), 'bold');
      r.entries.forEach(function (e) { row(cols([e.date, e.type, money(e.amount), e.note, true])); });
      return foot();
    }
    r.summary.forEach(function (s) { row([[s[0], W - M, 600], [money(s[1]), 480, 420, true]]); });
    row([['الأرصدة (كل الأشهر)', W - M, 600]], 'head');
    r.people.forEach(function (p) { row([[p.person, W - M, 620], [p.label, 540, 200], [money(p.amount), 300, 240, true]]); });
    if (!r.people.length) row([['لا يوجد أشخاص.', W - M, 600]]);
    row([['الحركات', W - M, 600]], 'head');
    row([['التاريخ', W - M, 180], ['النوع', 980, 110], ['الشخص', 850, 280], ['المبلغ', 550, 200], ['ملاحظة', 330, 270]], 'bold');
    r.entries.forEach(function (e) {
      row([[e.date, W - M, 180, true], [e.type, 980, 110], [e.person, 850, 280], [money(e.amount), 550, 200, true], [e.note, 330, 270]]);
    });
    if (!r.entries.length) row([['لا توجد حركات.', W - M, 600]]);
    if (r.moves && r.moves.length) {
      row([['المصاريف والدخل', W - M, 600]], 'head');
      row([['التاريخ', W - M, 180], ['النوع', 980, 110], ['الفئة', 850, 280], ['المبلغ', 550, 200], ['ملاحظة', 330, 270]], 'bold');
      r.moves.forEach(function (m) {
        row([[m.date, W - M, 180, true], [m.type, 980, 110], [m.cat, 850, 280], [money(m.amount), 550, 200, true], [m.note, 330, 270]]);
      });
    }
    if (r.lists && r.lists.length) {
      row([['المشاريع', W - M, 600]], 'head');
      row([['التاريخ', W - M, 180], ['النوع', 980, 150], ['المشروع — الشخص', 810, 440], ['المبلغ', 350, 200]], 'bold');
      r.lists.forEach(function (x) {
        row([[x.date, W - M, 180, true], [x.type, 980, 150], [[x.list, x.section, x.person, x.note].filter(Boolean).join(' — '), 810, 440], [money(x.amount), 350, 200, true]]);
      });
    }
    return foot();
  }

  // يلف النص على أسطر بدل قطعه؛ الكلمة الأطول من العرض تُقسم
  function graphemes(s) {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) return Array.from(new Intl.Segmenter().segment(s), function (x) { return x.segment; });
    return Array.from(s);
  }
  function wrap(text, width, measure) {
    var lines = [];
    String(text).split(/\r?\n/).forEach(function (paragraph) {
      var line = '';
      paragraph.replace(/\s+/g, ' ').trim().split(' ').forEach(function (word) {
        var next = line ? line + ' ' + word : word;
        if (measure(next) <= width) { line = next; return; }
        if (line) lines.push(line);
        line = '';
        graphemes(word).forEach(function (ch) {
          if (line && measure(line + ch) > width) { lines.push(line); line = ''; }
          line += ch;
        });
      });
      lines.push(line);
    });
    return lines;
  }

  var LINE = 32;
  // size: حجم الخط، tall: ارتفاع مضاعف، bg/fg: خلفية ولون النص
  var STYLES = {
    title: { size: 40, bold: true, tall: true, fg: '#0d3b32' },
    head: { size: 30, bold: true, tall: true, fg: '#0d3b32' },
    bold: { bold: true },
    band: { size: 40, bold: true, tall: true, bg: '#0f6466', fg: '#fff' },
    section: { size: 28, bold: true, tall: true, fg: '#0f6466' },
    th: { bold: true, bg: '#0f6466', fg: '#fff' },
    zebra: { bg: '#f3f6f6' },
    total: { bold: true, bg: '#e2efee' },
    due: { size: 36, bold: true, tall: true, bg: '#fdf0cf', fg: '#6b3f00' }
  };
  function styleOf(row) { return STYLES[row.style] || {}; }
  function isBig(row) { return !!styleOf(row).tall; }
  function fontOf(row) {
    var s = styleOf(row);
    return (s.bold ? 'bold ' : '') + (s.size || 24) + 'px "Segoe UI",Tahoma,Arial,sans-serif';
  }

  // يقسم نصوص كل صف على أسطر ويحسب ارتفاعه
  function layout(rows) {
    var g = document.createElement('canvas').getContext('2d');
    var measure = function (s) { return g.measureText(s).width; };
    rows.forEach(function (row) {
      if (row.logo) { row.wrapped = []; row.step = LINE; row.height = 150; return; }
      g.font = fontOf(row);
      // الأرقام لا تُقسم أبداً؛ تُضغط عند الرسم إن لزم
      row.wrapped = row.cells.map(function (c) { return c[3] ? [String(c[0])] : wrap(c[0], c[2], measure); });
      var count = Math.max.apply(null, row.wrapped.map(function (l) { return l.length; }));
      row.step = (styleOf(row).size || 24) >= 36 ? 48 : LINE;
      row.height = (isBig(row) ? ROW * 2 : ROW) + (count - 1) * row.step;
    });
    return rows;
  }

  function paint(rows, height) {
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = height;
    var g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, height);
    g.textBaseline = 'middle';
    var y = M;
    rows.forEach(function (row) {
      if (row.logo) {
        var k = Math.min(130 / row.logo.height, 300 / row.logo.width);
        g.drawImage(row.logo, (W - row.logo.width * k) / 2, y, row.logo.width * k, row.logo.height * k);
      }
      var first = y + (isBig(row) ? ROW * 2 : ROW) - ROW / 2;
      g.font = fontOf(row);
      if (styleOf(row).bg) {
        g.fillStyle = styleOf(row).bg;
        g.fillRect(M, y, W - 2 * M, row.height);
      }
      // صف طويل: النص وسط الخلفية
      if (styleOf(row).bg && isBig(row)) first = y + (row.height - (Math.max.apply(null, row.wrapped.map(function (l) { return l.length; })) - 1) * row.step) / 2;
      g.fillStyle = styleOf(row).fg || '#1f2a37';
      row.cells.forEach(function (c, i) {
        // الأرقام من اليسار لليمين حتى تبقى إشارة السالب في مكانها
        g.textAlign = 'right';
        row.wrapped[i].forEach(function (text, n) {
          var ltr = c[3] || !/[\u0590-\u08FF\uFB1D-\uFEFC]/.test(text);
          g.direction = ltr ? 'ltr' : 'rtl';
          // داخل نص عربي: أرقام الهواتف ونحوها تبقى بترتيبها
          if (!ltr) text = text.replace(/\+?\d(?:[\d ()+\-]*\d)?/g, '\u2066$&\u2069');
          // canvas في WebView القديم يعكس الأرقام داخل محارف العزل، وعلامة LRM تعمل في القديم والحديث
          text = text.replace(/[\u2066\u2069]/g, '\u200E');
          g.fillText(text, c[1], first + n * row.step, c[2]);
        });
      });
      g.fillStyle = '#e2ded4';
      g.fillRect(M, y + row.height - 1, W - 2 * M, 1);
      y += row.height;
    });
    return canvas;
  }

  function pdfPages(r) {
    var pages = [[]], used = M;
    layout(lines(r)).forEach(function (row) {
      if (used > M && used + row.height > PAGE - M) {
        pages.push([]);
        used = M;
        // رأس الجدول يتكرر أعلى الصفحة الجديدة
        if (row.repeat) { pages[pages.length - 1].push(row.repeat); used += row.repeat.height; }
      }
      pages[pages.length - 1].push(row);
      used += row.height;
    });
    return pages.map(function (rows) {
      var url = paint(rows, PAGE).toDataURL('image/jpeg', 0.92);
      return { jpeg: bytesOf(url), w: W, h: PAGE };
    });
  }

  function bytesOf(dataUrl) {
    return Uint8Array.from(atob(dataUrl.split(',')[1]), function (c) { return c.charCodeAt(0); });
  }

  // صورة طويلة واحدة؛ null إذا كانت أكبر من حد المتصفحات على الموبايل
  function png(r) {
    var rows = layout(lines(r));
    var height = rows.reduce(function (n, row) { return n + row.height; }, 2 * M);
    if (height > 12000) return null;
    return bytesOf(paint(rows, height).toDataURL('image/png'));
  }

  return {
    catText: catText, report: report,
    wrap: wrap,
    statement: statement,
    statementText: statementText,
    personStatement: personStatement,
    invoice: invoice,
    projectInvoice: projectInvoice,
    logText: logText,
    xlsx: xlsx,
    pdf: function (pages) { return pdf(pages); },
    reportPdf: function (r) { return pdf(pdfPages(r)); },
    png: png
  };
});
