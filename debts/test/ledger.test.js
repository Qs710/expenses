'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger.js');

const base = { type: 'in', person: 'أحمد', amount: '10', date: '2026-12-05', note: '' };
function add(state, over) {
  const r = L.addEntry(state, Object.assign({}, base, over));
  assert.equal(r.ok, true, r.error);
  return r.state;
}
function freeze(o) {
  if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); }
  return o;
}

test('parseAmount: valid inputs', () => {
  const cases = [
    ['1', 1000], ['0.001', 1], ['12.5', 12500], ['  7  ', 7000], ['007', 7000],
    ['1,234.500', 1234500], ['1,000,000', 1000000000], ['١٢٣', 123000],
    ['۱۲۳', 123000], ['١٬٢٣٤٫٥', 1234500], ['0.1', 100], ['1.005', 1005],
    ['1000000000', 1e12], ['1,000,000,000.000', 1e12],
    ['25,5', 25500], ['25،50', 25500], ['1.', 1000], ['.5', 500], ['\u200F25\u200E', 25000],
  ];
  for (const [s, v] of cases) assert.equal(L.parseAmount(s), v, s);
});

test('parseAmount: invalid inputs', () => {
  const bad = ['', ' ', '0', '0.000', '-1', '+1', '1.2345', '.', '1..2', '1.2.3',
    '12,34.5', '1,2345', ',123', '123,', '0,500', '1.000,5', '1 000', '1e3', '0x10',
    'Infinity', 'NaN', 'abc', '1000000000.001', '99999999999999999999', '5،555'];
  for (const s of bad) assert.equal(L.parseAmount(s), null, JSON.stringify(s));
  for (const v of [null, undefined, 5, {}, ['1']]) assert.equal(L.parseAmount(v), null);
});

test('formatAmount', () => {
  assert.equal(L.formatAmount(1234500), '1,234.500');
  assert.equal(L.formatAmount(-1234500), '-1,234.500');
  assert.equal(L.formatAmount(0), '0.000');
  assert.equal(L.formatAmount(-0), '0.000');
  assert.equal(L.formatAmount(5), '0.005');
  assert.equal(L.formatAmount(-5), '-0.005');
  assert.equal(L.formatAmount(1e12), '1,000,000,000.000');
});

test('normalizeName and emptyState', () => {
  assert.equal(L.normalizeName('  أبو \t  علي \n'), 'أبو علي');
  assert.equal(L.normalizeName(undefined), '');
  assert.deepEqual(L.emptyState(), { version: 1, salaryFrom: {}, salaries: {}, entries: [] });
  assert.notEqual(L.emptyState().entries, L.emptyState().entries);
});

test('addEntry stores normalized data and does not mutate input', () => {
  const s0 = freeze(L.emptyState());
  const r = L.addEntry(s0, { type: 'out', person: ' أبو   علي ', amount: '٢٫٥', date: '2026-02-28', note: ' x ' });
  assert.equal(r.ok, true);
  assert.equal(r.error, null);
  const e = r.state.entries[0];
  assert.match(e.id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.deepEqual(e, { id: e.id, type: 'out', person: 'أبو علي', amount: 2500, date: '2026-02-28', note: 'x' });
  assert.equal(s0.entries.length, 0);
  let s = r.state;
  for (let i = 0; i < 200; i++) s = add(s);
  assert.equal(new Set(s.entries.map(x => x.id)).size, 201);
});

test('addEntry note is optional', () => {
  const r = L.addEntry(L.emptyState(), { type: 'in', person: 'a', amount: '1', date: '2024-02-29' });
  assert.equal(r.ok, true);
  assert.equal(r.state.entries[0].note, '');
});

test('addEntry rejects invalid fields with Arabic error', () => {
  const s = L.emptyState();
  const bad = [{ type: 'x' }, { person: '   ' }, { person: 5 }, { person: 'a'.repeat(101) },
    { amount: '0' }, { amount: 5 }, { date: '2026-02-29' }, { date: '2026-13-01' },
    { date: '2026-1-1' }, { date: '0000-01-01' }, { date: '' }, { note: 'a'.repeat(501) }, { note: 7 }];
  for (const over of bad) {
    const r = L.addEntry(s, Object.assign({}, base, over));
    assert.equal(r.ok, false, JSON.stringify(over));
    assert.equal(r.state, s);
    assert.match(r.error, /[\u0600-\u06FF]/);
  }
  assert.equal(L.addEntry(s, null).ok, false);
});

test('updateEntry: partial update, validation, unknown id', () => {
  const s = freeze(add(L.emptyState(), { note: 'n' }));
  const id = s.entries[0].id;
  const r = L.updateEntry(s, id, { person: ' سامي ', id: 'hack', extra: 1 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.state.entries[0], { id, type: 'in', person: 'سامي', amount: 10000, date: '2026-12-05', note: 'n' });
  assert.equal(L.updateEntry(s, id, { amount: '3', type: 'out' }).state.entries[0].amount, 3000);
  assert.equal(L.updateEntry(s, id, { amount: 'x' }).ok, false);
  const u = L.updateEntry(s, 'nope', { note: 'z' });
  assert.equal(u.ok, false);
  assert.equal(u.state, s);
  assert.equal(s.entries[0].person, 'أحمد');
});

test('deleteEntry', () => {
  const s = freeze(add(add(L.emptyState()), { person: 'b' }));
  const n = L.deleteEntry(s, s.entries[0].id);
  assert.deepEqual(n.entries.map(e => e.person), ['b']);
  assert.equal(s.entries.length, 2);
  assert.equal(L.deleteEntry(s, 'nope').entries.length, 2);
});

test('setSalary: onwards never rewrites earlier months; one-month override', () => {
  const s = freeze(L.emptyState());
  const a = freeze(L.setSalary(s, '500', '2026-10', true).state);
  const b = freeze(L.setSalary(a, '600', '2026-12', true).state);
  assert.equal(L.salaryFor(b, '2026-09'), 0);
  assert.equal(L.salaryFor(b, '2026-10'), 500000);
  assert.equal(L.salaryFor(b, '2026-11'), 500000);
  assert.equal(L.salaryFor(b, '2027-03'), 600000);
  const one = L.setSalary(b, '0', '2026-12', false).state;
  assert.equal(L.salaryFor(one, '2026-12'), 0);
  assert.equal(L.salaryFor(one, '2027-01'), 600000);
  assert.equal(L.salaryFor(L.setSalary(one, '700', '2026-12', true).state, '2026-12'), 700000);
  for (const [v, m] of [['-1', '2026-01'], ['', '2026-01'], ['x', '2026-01'], ['1', '2026-13'], ['1', null]]) {
    const r = L.setSalary(s, v, m, true);
    assert.equal(r.ok, false);
    assert.equal(r.state, s);
  }
});

test('spelling variants and invisible characters are one person', () => {
  let s = L.emptyState();
  for (const person of ['أحمد', 'احمد', 'أَحمد', 'أحــمد', 'أحمد\u200F']) s = add(s, { person });
  for (const person of ['عبد الله', 'عبدالله', 'فاطمة', 'فاطمه', 'Ali', 'ali']) s = add(s, { person });
  assert.equal(L.personBalances(s).length, 4);
  assert.equal(L.addEntry(s, Object.assign({}, base, { person: '\u200F\u0640' })).ok, false);
});

test('personBalances and totals', () => {
  let s = L.emptyState();
  s = add(s, { person: 'A', amount: '100' });
  s = add(s, { person: ' A ', amount: '30', type: 'out' });
  s = add(s, { person: 'B', amount: '200', type: 'out' });
  s = add(s, { person: 'C', amount: '5' });
  s = add(s, { person: 'C', amount: '5', type: 'out' });
  s = add(s, { person: '__proto__', amount: '1' });
  assert.deepEqual(L.personBalances(freeze(s)), [
    { key: 'b', person: 'B', in: 0, out: 200000, balance: -200000, count: 1, cur: {} },
    { key: 'a', person: 'A', in: 100000, out: 30000, balance: 70000, count: 2, cur: {} },
    { key: '__proto__', person: '__proto__', in: 1000, out: 0, balance: 1000, count: 1, cur: {} },
    { key: 'c', person: 'C', in: 5000, out: 5000, balance: 0, count: 2, cur: {} },
  ]);
  assert.deepEqual(L.totals(s), { iOwe: 71000, owedToMe: 200000 });
  assert.deepEqual(L.totals(L.emptyState()), { iOwe: 0, owedToMe: 0 });
});

test('monthSummary counts only that month; remaining may be negative', () => {
  let s = L.setSalary(L.emptyState(), '100', '2026-12', true).state;
  s = add(s, { amount: '20', date: '2026-12-01' });
  s = add(s, { amount: '150', type: 'out', date: '2026-12-31' });
  s = add(s, { amount: '999', date: '2026-11-30' });
  assert.deepEqual(L.monthSummary(s, '2026-12'), { salary: 100000, in: 20000, out: 150000, income: 0, expense: 0, remaining: -30000 });
});

test('serialize/deserialize round trip, with or without BOM', () => {
  let s = L.setSalary(L.emptyState(), '100', '2026-12', false).state;
  s = add(s, { note: 'ملاحظة "x"' });
  const r = L.deserialize(L.serialize(s));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.error, null);
  assert.deepEqual(r.state, s);
  assert.equal(L.deserialize('\uFEFF' + L.serialize(s)).ok, true);
});

test('deserialize rejects untrusted or malformed input', () => {
  const good = add(L.emptyState());
  const mut = fn => { const c = structuredClone(good); fn(c); return JSON.stringify(c); };
  const bad = [
    undefined, null, 5, '', 'not json', 'null', '[]', '{}', '"x"',
    mut(c => { c.version = 3; }), mut(c => { delete c.salaries; }), mut(c => { c.extra = 1; }),
    mut(c => { c.salaryFrom = []; }), mut(c => { c.salaryFrom = { '2026-01': -1 }; }),
    mut(c => { c.salaryFrom = { '2026-01': 1.5 }; }), mut(c => { c.salaryFrom = { '2026-01': 1e12 + 1 }; }),
    mut(c => { c.salaries = []; }), mut(c => { c.salaries = { '2026-13': 1 }; }),
    mut(c => { c.salaries = { '2026-01': null }; }),
    '{"version":1,"salaryFrom":{},"salaries":{"__proto__":1},"entries":[]}',
    mut(c => { c.entries = {}; }), mut(c => { c.entries = [null]; }),
    mut(c => { c.entries[0].id = ''; }), mut(c => { c.entries[0].id = '"><img>'; }),
    mut(c => { c.entries.push(c.entries[0]); }), mut(c => { c.entries[0].type = 'x'; }),
    mut(c => { c.entries[0].person = ''; }),
    mut(c => { c.entries[0].amount = 0; }), mut(c => { c.entries[0].amount = '5'; }),
    mut(c => { c.entries[0].amount = 1.5; }), mut(c => { c.entries[0].date = '2026-02-30'; }),
    mut(c => { c.entries[0].note = null; }), mut(c => { c.entries[0].note = 'a'.repeat(501); }),
    mut(c => { delete c.entries[0].note; }), mut(c => { c.entries[0].x = 1; }),
  ];
  for (const t of bad) {
    const r = L.deserialize(t);
    assert.equal(r.ok, false, String(t));
    assert.equal(r.state, null);
    assert.match(r.error, /[\u0600-\u06FF]/);
  }
});

test('toCSV: BOM, header, date order, quoting, formula injection', () => {
  let s = L.emptyState();
  s = add(s, { person: '=cmd|x', note: 'a,"b"', date: '2026-12-09', amount: '1,234.5' });
  s = add(s, { person: '@x', note: '-1+2', date: '2026-12-01', type: 'out' });
  const csv = L.toCSV(freeze(s));
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.deepEqual(csv.slice(1).split('\r\n'), [
    '"التاريخ","النوع","الشخص","المبلغ","ملاحظة"',
    '"2026-12-01","حوّلت","\'@x","10.000","\'-1+2"',
    '"2026-12-09","استلمت","\'=cmd|x","1234.500","a,""b"""',
    '',
  ]);
  for (const note of ['+1', '\uFF1D1', '\u200F=1', '\u200B =1']) {
    const out = L.toCSV(add(L.emptyState(), { note }));
    assert.ok(out.includes('"\'' + note.trim() + '"'), JSON.stringify(note));
  }
});

test('UMD: attaches window.Ledger in a browser-like context', () => {
  const vm = require('node:vm');
  const src = require('node:fs').readFileSync(require.resolve('../src/ledger.js'), 'utf8');
  const ctx = {};
  ctx.window = ctx;
  vm.runInNewContext(src, ctx);
  assert.equal(typeof ctx.Ledger.addEntry, 'function');
  assert.ok(!src.includes('</script'));
});

test('currencies stay separate and old-app readers are told to update', () => {
  let s = add(L.emptyState(), { person: 'سامي', amount: '10' });
  assert.equal(JSON.parse(L.serialize(s)).version, 1);
  s = add(s, { person: 'سامي', amount: '7', type: 'out', cur: 'USD' });
  assert.equal(JSON.parse(L.serialize(s)).version, 2);
  const back = L.deserialize(L.serialize(s));
  assert.ok(back.ok);
  assert.ok(L.sameData(back.state, s));
  const [p] = L.personBalances(s);
  assert.equal(p.balance, 10000);
  assert.equal(p.cur.USD.balance, -7000);
  assert.equal(L.monthSummary(s, s.entries[0].date.slice(0, 7)).out, 0);
  assert.equal(L.addEntry(s, { type: 'in', person: 'x', amount: '1', date: '2026-01-01', cur: 'EUR' }).ok, false);
  assert.equal(L.updateEntry(s, s.entries[1].id, { note: 'n' }).state.entries[1].cur, 'USD');
  assert.equal(L.updateEntry(s, s.entries[1].id, { cur: 'JOD' }).state.entries[1].cur, undefined);
  assert.equal(L.mergeStates(null, s, L.emptyState()).entries[1].cur, 'USD');
});

test('closing and transferring a balance', () => {
  let s = add(L.emptyState(), { person: 'A', amount: '10' });
  s = add(s, { person: 'A', amount: '4', type: 'out', cur: 'SAR' });
  const closed = L.settle(s, 'A', '2026-12-01');
  assert.ok(closed.ok);
  const [a] = L.personBalances(closed.state);
  assert.deepEqual([a.balance, a.cur.SAR.balance], [0, 0]);
  assert.equal(L.settle(closed.state, 'A', '2026-12-01').ok, false);
  const moved = L.settle(s, 'A', '2026-12-01', 'B').state;
  const by = Object.fromEntries(L.personBalances(moved).map((p) => [p.person, p]));
  assert.deepEqual([by.A.balance, by.B.balance, by.B.cur.SAR.balance], [0, 10000, -4000]);
  assert.equal(L.settle(s, 'A', '2026-12-01', ' a ').ok, false);
});

test('calculator', () => {
  assert.equal(L.calculate('430+10-5'), '435.000');
  assert.equal(L.calculate('10+2×3'), '16.000');
  assert.equal(L.calculate('100÷3'), '33.333');
  assert.equal(L.calculate('٥+٥'), '10.000');
  for (const bad of ['', '5-10', '1÷0', '2+', 'abc', '1e3']) assert.equal(L.calculate(bad), null, bad);
});

test('الإغلاق على جهازين قبل المزامنة لا يقلب الرصيد', () => {
  const base = L.addEntry(L.emptyState(), { type: 'in', person: 'سالم', amount: '100', date: '2026-10-01' }).state;
  const a = L.settle(base, 'سالم', '2026-10-02').state;
  const b = L.settle(base, 'سالم', '2026-10-03').state;
  const merged = L.mergeStates(base, a, b);
  assert.strictEqual(merged.entries.length, 2);
  assert.strictEqual(L.personBalances(merged)[0].balance, 0);
});

test('القص لا يشطر الإيموجي', () => {
  assert.strictEqual(L.cut('ab😀', 3), 'ab');
  assert.doesNotThrow(() => encodeURIComponent(L.cut('x'.repeat(99) + '😀', 100)));
});

test('أيام التأخير من بداية الدين أو آخر دفعة', () => {
  let s = L.addEntry(L.emptyState(), { type: 'out', person: 'سالم', amount: '100', date: '2026-10-01' }).state;
  const k = L.nameKey('سالم');
  assert.strictEqual(L.overdueDays(s, k, '2026-10-31'), 30);
  s = L.addEntry(s, { type: 'in', person: 'سالم', amount: '40', date: '2026-10-21' }).state;
  assert.strictEqual(L.overdueDays(s, k, '2026-10-31'), 10);
  s = L.addEntry(s, { type: 'in', person: 'سالم', amount: '60', date: '2026-10-22' }).state;
  assert.strictEqual(L.overdueDays(s, k, '2026-10-31'), 0);
});

test('العناصر المتكررة: الموعد والتسجيل والدمج', () => {
  let s = L.addRecurring(L.emptyState(), { type: 'out', person: 'المالك', amount: '200', freq: 'month', start: '2026-01-31' }).state;
  const id = s.recurring[0].id;
  assert.equal(L.dueRecurring(s, '2026-01-30').length, 0);
  const a = L.advanceRecurring(s, id, true).state;
  assert.equal(a.recurring[0].next, '2026-02-28');
  assert.equal(L.advanceRecurring(a, id, false).state.recurring[0].next, '2026-03-31');
  // جهازان سجّلا نفس الموعد
  const merged = L.mergeStates(s, a, L.advanceRecurring(s, id, true).state);
  assert.equal(merged.entries.length, 1);
  const r = L.deserialize(L.serialize(merged));
  assert.equal(r.ok, true, r.error);
  assert.equal(JSON.parse(L.serialize(merged)).version, 3);
  assert.equal(JSON.parse(L.serialize(L.removeRecurring(merged, id))).version, 1);
  const bad = JSON.parse(L.serialize(merged));
  bad.recurring[0].freq = 'day';
  assert.equal(L.deserialize(JSON.stringify(bad)).ok, false);
});
