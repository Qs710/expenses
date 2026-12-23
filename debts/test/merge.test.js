'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger.js');

const e = (id, amount = 1000) => ({ id, type: 'in', person: 'أ', amount, date: '2026-12-01', note: '' });
const st = (entries, salaryFrom = {}, salaries = {}) => ({ version: 1, salaryFrom, salaries, entries });
const ids = (s) => s.entries.map((x) => x.id + ':' + x.amount).sort();

test('first sync (no base): union, nothing lost', () => {
  const m = L.mergeStates(null, st([e('a')], { '2026-01': 1 }), st([e('b')], { '2026-02': 2 }));
  assert.deepEqual(ids(m), ['a:1000', 'b:1000']);
  assert.deepEqual(m.salaryFrom, { '2026-01': 1, '2026-02': 2 });
});

test('adds, edits and deletes from both sides are applied', () => {
  const base = st([e('a'), e('b'), e('c')], { '2026-01': 1 });
  const local = st([e('a', 5), e('c'), e('l')], { '2026-01': 1 });
  const remote = st([e('a'), e('b'), e('r')], { '2026-01': 9 }, { '2026-03': 3 });
  const m = L.mergeStates(base, local, remote);
  assert.deepEqual(ids(m), ['a:5', 'l:1000', 'r:1000']);
  assert.deepEqual(m.salaryFrom, { '2026-01': 9 });
  assert.deepEqual(m.salaries, { '2026-03': 3 });
});

test('conflicts: an edit beats a delete; two edits keep this device', () => {
  const base = st([e('a'), e('b'), e('c')]);
  const local = st([e('b', 2), e('c', 7)]);
  const remote = st([e('a', 3), e('c', 8)]);
  assert.deepEqual(ids(L.mergeStates(base, local, remote)), ['a:3', 'b:2', 'c:7']);
});

test('sameData ignores order', () => {
  assert.equal(L.sameData(st([e('a'), e('b')]), st([e('b'), e('a')])), true);
  assert.equal(L.sameData(st([e('a')]), st([e('a', 2)])), false);
  assert.equal(L.sameData(st([], { '2026-01': 1 }), st([])), false);
});
