'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger.js');
const X = require('../src/export.js');

function sample() {
  let s = L.setSalary(L.emptyState(), '500', '2026-11', true).state;
  const add = (type, person, amount, date, note) => { s = L.addEntry(s, { type, person, amount, date, note }).state; };
  add('in', 'أحمد', '100', '2026-11-05', '');
  add('out', '=cmd<&>', '40', '2026-12-02', 'ملاحظة\u0001');
  return s;
}

test('report: month scope vs all', () => {
  const m = X.report(sample(), '2026-12');
  assert.equal(m.entries.length, 1);
  assert.deepEqual(m.summary[0], ['الراتب', 500000]);
  assert.equal(m.people.length, 2);
  const all = X.report(sample(), null);
  assert.equal(all.entries.length, 2);
  assert.equal(all.entries[0].date, '2026-11-05');
});

test('xlsx: zip with escaped inline strings and numeric amounts', () => {
  const text = Buffer.from(X.xlsx(X.report(sample(), null))).toString('utf8');
  assert.equal(text.slice(0, 2), 'PK');
  assert.ok(text.includes('=cmd&lt;&amp;&gt;'));
  assert.ok(!text.includes('<f>'));
  assert.ok(!text.includes('\u0001\u003c'));
  assert.ok(text.includes('<v>40</v>'));
});

test('pdf: one object per page and a correct xref', () => {
  const jpeg = new Uint8Array([255, 216, 255, 217]);
  const pdf = Buffer.from(X.pdf([{ jpeg, w: 10, h: 20 }, { jpeg, w: 10, h: 20 }])).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.includes('/Count 2'));
  const xref = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.ok(pdf.slice(xref).startsWith('xref'));
  pdf.slice(xref).split('\n').slice(3).filter((l) => / n $/.test(l)).forEach((l, i) => {
    assert.ok(pdf.slice(Number(l.slice(0, 10))).startsWith((i + 1) + ' 0 obj'));
  });
});

test('wrap: long notes keep every word; long unbroken words are split', () => {
  const measure = (s) => Array.from(s).length * 10;
  const note = 'دين لإصلاح السيارة أرجعه آخر الشهر القادم إن شاء الله';
  const lines = X.wrap(note, 120, measure);
  assert.ok(lines.length > 1);
  assert.ok(lines.every((l) => measure(l) <= 120));
  assert.equal(lines.join(' '), note);
  assert.equal(X.wrap('ا'.repeat(50), 120, measure).join(''), 'ا'.repeat(50));
  assert.deepEqual(X.wrap('', 120, measure), ['']);
});

function project() {
  let s = L.saveCat(L.emptyState(), { name: 'فيلا', group: 'project' }).state;
  const id = s.cats[0].id;
  s = Object.assign({}, s, { members: [{ id: 'n', name: 'نجار', proj: id }, { id: 'z', name: 'أبو الدار', proj: id }],
    dues: [{ id: 'd1', mem: 'n', kind: 'expense', amount: 500000, date: '2026-01-02', note: 'سر' }] });
  const move = (kind, amount, extra) => { s = L.saveMove(s, Object.assign({ kind, amount, date: '2026-01-05', cat: id, note: 'سر' }, extra)).state; };
  move('income', '1000', {});
  move('income', '300', { mem: 'z', cat: '', proj: id });
  move('income', '50', { cur: 'USD' });
  move('income', '7', { mem: 'n', cat: '', proj: id }); // مرتجع من عامل: ليس دفعة زبون
  move('expense', '200', { mem: 'n', cat: '', proj: id });
  move('expense', '33', {});
  return { s, id };
}

test('project invoice for the client: receipts only, per currency, nothing else', () => {
  const { s, id } = project();
  const data = X.projectInvoice(s, id, { asOf: '2026-02-01', notes: true });
  assert.deepEqual(data.due, ['مجموع المقبوض منك: 1,300.000 دينار', 'مجموع المقبوض منك: 50.000 دولار']);
  const all = JSON.stringify(data);
  for (const leak of ['نجار', 'أبو الدار', 'سر', '500.000', '200.000', '33.000', '7.000', 'مصروف']) assert.ok(!all.includes(leak), leak);
});

test('project invoice in full: members, receipts, expenses and cash net', () => {
  const { s, id } = project();
  const data = X.projectInvoice(s, id, { full: true });
  for (const want of ['المقبوض: 1,307.000 دينار', 'المصروف: 233.000 دينار', 'الصافي النقدي: 1,074.000 دينار', 'المقبوض: 50.000 دولار', 'الباقي للأعضاء: 307.000 دينار']) {
    assert.ok(data.due.includes(want), want + ' in ' + data.due.join('|'));
  }
  assert.deepEqual(data.sections[0].rows[0], ['نجار', '500.000', '200.000', 'له 307.000']);
  assert.ok(!JSON.stringify(data).includes('سر'));
});

test('project number: validated, survives rename, merge and reload; older data loads', () => {
  const { s, id } = project();
  assert.equal(L.setProjectNumber(s, id, '079', 'wa').ok, false);
  const set = L.setProjectNumber(s, id, '0791234567', 'wab').state;
  const renamed = L.saveCat(set, { id, name: 'قصر', group: 'project' }).state;
  assert.equal(renamed.cats[0].phone, '962791234567');
  assert.equal(renamed.contacts, undefined);
  const text = L.serialize(renamed);
  assert.equal(JSON.parse(text).version, 7);
  assert.equal(L.deserialize(text).state.cats[0].app, 'wab');
  assert.equal(L.deserialize(text.replace('"version":7', '"version":6')).ok, false);
  assert.equal(L.deserialize(text.replace('962791234567', '12')).ok, false);
  assert.equal(L.deserialize(L.serialize(s)).ok, true);
  assert.equal(L.mergeStates(s, s, renamed).cats[0].phone, '962791234567');
  assert.equal(L.setProjectNumber(renamed, id, '').state.cats[0].phone, undefined);
});
