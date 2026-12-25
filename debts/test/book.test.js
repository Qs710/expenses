const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger.js');

test('الفئات والمصاريف: الحفظ والدمج والصيغة', () => {
  let r = L.saveCat(L.emptyState(), { name: 'مشروع المدرسة', group: 'project', budget: '100' });
  assert.equal(r.ok, true, r.error);
  const id = r.id;
  assert.equal(L.saveCat(r.state, { name: 'مشروع  المدرسه', group: 'general' }).ok, false);
  const s = L.saveMove(r.state, { kind: 'expense', amount: '30.5', date: '2026-12-02', cat: id }).state;
  assert.equal(L.monthSummary(s, '2026-12').remaining, -30500);
  assert.equal(JSON.parse(L.serialize(s)).version, 4);
  assert.deepEqual(L.deserialize(L.serialize(s)).state, s);
  const other = L.saveMove(s, { kind: 'income', amount: '5', date: '2026-12-03', cat: id }).state;
  assert.equal(L.mergeStates(s, L.removeMove(s, s.moves[0].id), other).moves.length, 1);
  const gone = L.removeCat(s, id);
  assert.equal(gone.moves[0].cat, '');
  assert.equal(L.deserialize(L.serialize(gone)).ok, true);
  const bad = JSON.parse(L.serialize(s));
  bad.moves[0].cat = '<x>';
  assert.equal(L.deserialize(JSON.stringify(bad)).ok, false);
  bad.moves[0].cat = id;
  bad.version = 1;
  assert.equal(L.deserialize(JSON.stringify(bad)).ok, false);
});

test('رسائل البنك', () => {
  const sms = (t) => L.parseSms(t, '2026-12-20');
  let a = sms('تم خصم مبلغ 12.500 دينار من حسابك لدى CARREFOUR. الرصيد المتاح 830.000 دينار');
  assert.deepEqual([a.kind, a.amount, a.date], ['expense', 12500, '2026-12-20']);
  a = sms('A purchase of JOD 1,234.750 at MALL on 05/12/2026. Available balance JOD 9,000.000');
  assert.deepEqual([a.kind, a.amount, a.date], ['expense', 1234750, '2026-12-05']);
  a = sms('تم ايداع راتب بقيمة ٨٠٠ د.أ في حسابكم');
  assert.deepEqual([a.kind, a.amount], ['income', 800000]);
  a = sms('Your card was debited USD 20.00');
  assert.deepEqual([a.kind, a.cur], ['expense', 'USD']);
  assert.equal(sms('رصيدك الحالي 500 دينار'), null);
  assert.equal(sms('رمز التحقق 123456 للدفع بقيمة 20 دينار'), null);
  assert.equal(sms('تم رفض عملية شراء بقيمة 20 دينار'), null);
  assert.equal(sms('خصم 50% على كل المنتجات'), null);
});

test('أساس المزامنة المخزَّن بالصيغة 1 مع المصاريف يُقرأ بعد serialize', () => {
  const s = L.saveMove(L.emptyState(), { kind: 'expense', amount: '5', date: '2026-12-02' }).state;
  const stored = Object.assign({}, s, { version: 1 });
  assert.equal(L.deserialize(L.serialize(stored)).ok, true);
});
