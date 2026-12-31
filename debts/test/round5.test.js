'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger.js');
const X = require('../src/export.js');

const ok = (r) => { assert.ok(r.ok, r.error); return r.state; };
const D = '2026-03-01';
const base = (extra) => Object.assign(L.emptyState(), {
  cats: [{ id: 'p1', name: 'البيت', group: 'project' }, { id: 'p2', name: 'المحل', group: 'project' }],
}, extra);
const mem = (id, name, extra) => Object.assign({ id, name, proj: 'p1' }, extra);
const move = (id, kind, amount, extra) => Object.assign({ id, kind, amount, date: D, note: '', cat: '', proj: 'p1' }, extra);
const due = (id, m, amount, kind = 'expense') => ({ id, mem: m, kind, amount, date: D, note: '' });
const reopen = (s) => { const r = L.deserialize(L.serialize(s)); assert.ok(r.ok, r.error); return r.state; };
const client = (s) => X.projectInvoice(reopen(s), 'p1', {});

test('merge over the add limits still reopens', () => {
  const side = (p) => {
    let s = L.emptyState();
    s.recurring = Array.from({ length: 101 }, (_, i) => ({ id: p + 'r' + i, type: 'out', person: 'x', amount: 1000, freq: 'month', start: D, next: D, note: '' }));
    s.cats = Array.from({ length: 151 }, (_, i) => ({ id: p + 'c' + i, name: p + i, group: 'general' }));
    for (let i = 0; i < 51; i++) s.groups = Object.assign(s.groups || {}, { [p + i]: p + i });
    return s;
  };
  const merged = L.mergeStates(null, side('a'), side('b'));
  assert.equal(reopen(merged).recurring.length, 202);
  assert.equal(merged.cats.length, 302);
});

test('client invoice: a refund is a negative line and the payments stay', () => {
  const s = base({ members: [mem('c', 'الزبون')], moves: [move('m1', 'income', 1000000, { mem: 'c' }), move('m2', 'expense', 50000, { mem: 'c' })] });
  const inv = client(s);
  assert.equal(inv.sections[0].rows.length, 2);
  assert.equal(inv.sections[0].total[2], '950.000');
});

test('client invoice: a worker stays out under any membership', () => {
  const s = base({
    members: [mem('c', 'الزبون'), mem('w', 'دهان'), mem('w2', 'دهان', { sec: 's' })],
    sections: [{ id: 's', proj: 'p1', name: 'دهان' }], dues: [due('d', 'w2', 500000)],
    moves: [move('m1', 'income', 1000000, { mem: 'c' }), move('m2', 'income', 20000, { mem: 'w' })],
  });
  assert.equal(client(s).sections[0].total[2], '1,000.000');
});

test('client invoice and project moves skip a payment linked to another project', () => {
  const s = base({ moves: [move('m1', 'income', 1000000), move('m2', 'income', 777000, { cat: 'p1', proj: 'p2' })] });
  assert.equal(client(s).sections[0].total[2], '1,000.000');
  assert.equal(L.projectStats(s, 'p1').received, 1000000);
});

test('full invoice: the member table adds up', () => {
  const s = base({
    members: [mem('w', 'معلم')], dues: [due('d1', 'w', 200000), due('d2', 'w', 500000, 'income')],
    moves: [move('m1', 'expense', 75000, { mem: 'w' }), move('m2', 'income', 200000, { mem: 'w' })],
  });
  const rows = X.projectInvoice(s, 'p1', { full: true }).sections[0].rows;
  assert.deepEqual(rows[0], ['معلم', '200.000', '75.000', 'لنا 175.000']);
  assert.deepEqual(rows[1].slice(1, 3), ['500.000', '200.000']);
});

test('report: totals and balances include projects', () => {
  let s = base({ members: [mem('w', 'معلم')], dues: [due('d1', 'w', 200000)] });
  s = ok(L.addEntry(s, { type: 'out', person: 'سامي', amount: '150', date: D, note: '' }));
  const r = X.report(s, null);
  assert.deepEqual(r.summary.filter((x) => /مجموع اللي/.test(x[0])).map((x) => x[1]), [200000, 150000]);
  assert.deepEqual(r.people.map((p) => [p.person, p.amount]), [['سامي', 150000], ['معلم', 200000]]);
  assert.equal(r.lists.length, 1);
  assert.deepEqual(L.allTotals(s), { iOwe: 200000, owedToMe: 150000 });
});
