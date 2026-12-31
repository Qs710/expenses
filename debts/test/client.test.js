'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/ledger.js');
const X = require('../src/export.js');

const base = () => ({ version: 1, salaryFrom: {}, salaries: {}, entries: [] });
function project(client) {
  let s = L.saveCat(base(), { name: 'فيلا', group: 'project' });
  const proj = s.state.cats[0].id;
  const add = L.addMember(s.state, { proj, name: 'أبو خالد' });
  s = add.state;
  if (client) s = L.setClient(s, add.id, true).state;
  s.moves = [{ id: 'm1', cat: proj, proj, mem: add.id, kind: 'income', amount: 15000000, date: '2026-12-06', note: '' }];
  return { s, proj, id: add.id, key: L.nameKey('أبو خالد') };
}

test('دفعات الزبون ليست ديناً علينا في أي مجموع', () => {
  const { s, proj, id, key } = project(true);
  assert.equal(L.memberStats(s, id).cur.JOD.balance, 0);
  assert.equal(L.listRoll(s, proj).owe, 0);
  assert.equal(L.allTotals(s).iOwe, 0);
  const rows = L.personRows(s, key, {});
  assert.equal(rows[rows.length - 1].after, 0);
  assert.equal(X.invoice(s, key, { general: true }).groups[0].balance, 0);
  assert.ok(X.projectInvoice(s, proj, {}).due[0].includes('15,000'));
  assert.ok(!X.projectInvoice(s, proj, { full: true }).due.join().includes('للأعضاء'));
});

test('بدون الخيار يبقى السلوك كما هو', () => {
  const { s, proj } = project(false);
  assert.equal(L.listRoll(s, proj).owe, 15000000);
});

test('الخيار يرفع الصيغة إلى 8 ويُحفظ ويُلغى', () => {
  const { s, id } = project(true);
  const text = L.serialize(s);
  assert.equal(JSON.parse(text).version, 8);
  const back = L.deserialize(text);
  assert.equal(back.ok, true);
  assert.equal(back.state.members[0].client, true);
  assert.equal(L.deserialize(text.replace('"version":8', '"version":5')).ok, false);
  assert.equal(L.setClient(s, id, false).state.members[0].client, undefined);
});
