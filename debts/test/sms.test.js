const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSms } = require('../src/ledger.js');
const corpus = require('./sms-corpus.data.js');
const day = '2026-12-20';

test('رسائل البنك: المدونة (رسائل مخترعة)', () => {
  corpus.forEach(([text, want]) => {
    const r = parseSms(text, day);
    assert.deepEqual(r && [r.kind, r.amount, r.date, r.cur || 'JOD'],
      want && [want[0], want[1], want[2] || day, want[3] || 'JOD'], text);
  });
});
