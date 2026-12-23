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
