'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger.js');
const C = require('../src/contacts.js');
const X = require('../src/export.js');

test('normalizePhone: Jordanian forms, Arabic digits, international', () => {
  for (const s of ['0791234567', '079 123 4567', '079-123-4567', '+962791234567', '+962 7 9123 4567', '00962791234567',
    '962791234567', '+962 (0)79 123 4567', '٠٧٩١٢٣٤٥٦٧', '۰۷۹۱۲۳۴۵۶۷', '\u200F+962791234567', '٠٠٩٦٢٧٩١٢٣٤٥٦٧']) {
    assert.equal(L.normalizePhone(s), '962791234567', s);
  }
  assert.equal(L.normalizePhone('0771234567'), '962771234567');
  assert.equal(L.normalizePhone('0781234567'), '962781234567');
  assert.equal(L.normalizePhone('+966 50 123 4567'), '966501234567');
  assert.equal(L.normalizePhone('+962 6 555 1234'), '96265551234');
});

test('normalizePhone rejects invalid', () => {
  for (const s of ['', '123', '079123456', '07912345678', '0751234567', '791234567', '065551234', '966501234567',
    '+96279123456', '+9627912345678', '+0791234567', '07912abc67', '079+1234567', '++962791234567', '*123#', '+1234567890123456', null, 7]) {
    assert.equal(L.normalizePhone(s), null, String(s));
  }
});

const base = () => L.addEntry(L.emptyState(), { type: 'in', person: 'أحمد', amount: '100', date: '2026-11-05', note: '' }).state;

test('setContact / contactFor / removeContact, keyed by nameKey, pure', () => {
  const s0 = base();
  assert.equal(L.contactFor(s0, 'أحمد'), null);
  const r = L.setContact(s0, ' احمد ', '079 123 4567', 'wab');
  assert.ok(r.ok);
  assert.equal('contacts' in s0, false);
  assert.deepEqual(L.contactFor(r.state, 'أَحْمَد'), { name: 'احمد', phone: '962791234567', app: 'wab' });
  assert.equal(L.setContact(s0, 'أحمد', '123', 'wa').ok, false);
  assert.equal(L.setContact(s0, 'أحمد', '0791234567', 'sms').ok, false);
  assert.equal(L.setContact(s0, '  ', '0791234567', 'wa').ok, false);
  const gone = L.removeContact(r.state, 'أحمد');
  assert.equal('contacts' in gone, false);
  assert.equal(L.contactFor(r.state, 'constructor'), null);
});

test('contacts survive serialize/deserialize; old data without contacts still loads', () => {
  const old = L.serialize(base());
  assert.ok(!old.includes('contacts'));
  assert.ok(L.deserialize(old).ok);
  let s = L.setContact(base(), 'أحمد', '0791234567', 'wa').state;
  s = L.setContact(s, '__proto__', '0781234567', 'wa').state;
  const res = L.deserialize(L.serialize(s));
  assert.ok(res.ok, res.error);
  assert.equal(L.contactFor(res.state, 'أحمد').phone, '962791234567');
  assert.equal(L.contactFor(res.state, '__proto__').phone, '962781234567');
});

test('deserialize rejects bad contacts', () => {
  const k = L.nameKey('أحمد');
  const good = { name: 'أحمد', phone: '962791234567', app: 'wa' };
  const load = (contacts) => L.deserialize(JSON.stringify({ ...base(), contacts })).ok;
  assert.equal(load({ [k]: good }), true);
  assert.equal(load({}), true);
  for (const bad of [null, [], { x: good }, { [k]: { ...good, phone: '0791234567' } }, { [k]: { ...good, phone: 'javascript:1' } },
    { [k]: { ...good, app: 'x' } }, { [k]: { ...good, extra: 1 } }, { [k]: { name: 'أحمد', phone: '962791234567' } }, { [k]: null }]) {
    assert.equal(load(bad), false, JSON.stringify(bad));
  }
});

test('merge: contacts from both sides, edits and deletes, sameData sees them', () => {
  const b = L.setContact(L.setContact(base(), 'أ', '0791111111', 'wa').state, 'ب', '0792222222', 'wa').state;
  const local = L.setContact(L.removeContact(b, 'أ'), 'ج', '0793333333', 'wa').state;
  const remote = L.setContact(b, 'ب', '0794444444', 'wab').state;
  const m = L.mergeStates(b, local, remote);
  assert.equal(L.contactFor(m, 'أ'), null);
  assert.equal(L.contactFor(m, 'ب').phone, '962794444444');
  assert.equal(L.contactFor(m, 'ج').phone, '962793333333');
  assert.ok(L.deserialize(L.serialize(m)).ok);
  // أول مزامنة مع سحابة قديمة بدون contacts لا تضيع شيئاً
  assert.equal(L.contactFor(L.mergeStates(null, b, base()), 'أ').phone, '962791111111');
  assert.equal('contacts' in L.mergeStates(null, base(), base()), false);
  assert.equal(L.sameData(base(), b), false);
  const s = base();
  assert.equal(L.sameData(s, { ...s, contacts: {} }), true);
});

test('parseVCard: multiple, folded, quoted-printable Arabic, groups, uri tel', () => {
  const qp = (s) => [...Buffer.from(s, 'utf8')].map((b) => '=' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
  const name = qp('محمد الخطيب');
  const text = [
    'BEGIN:VCARD', 'VERSION:2.1',
    'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;' + name.slice(0, 31) + '=', name.slice(31) + ';;;',
    'TEL;CELL:079-123-4567', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:3.0', 'FN:أبو سامي الط', ' ويل', 'PHOTO;ENCODING=b;TYPE=JPEG:AAAA', ' BBBB',
    'item1.TEL;type=pref:+962 78 111 2222', 'item2.TEL;TYPE="a:b":0771112222', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:4.0', 'FN:Smith\\, John', 'TEL;VALUE=uri:tel:+1-202-555-0100', 'END:VCARD',
    'BEGIN:VCARD', 'END:VCARD', 'garbage', ''
  ].join('\r\n');
  assert.deepEqual(C.parseVCard(text), [
    { name: 'محمد الخطيب', phones: ['079-123-4567'] },
    { name: 'أبو سامي الطويل', phones: ['+962 78 111 2222', '0771112222'] },
    { name: 'Smith, John', phones: ['+1-202-555-0100'] }
  ]);
});

test('parseVCard: hostile input is bounded and never throws', () => {
  for (const s of ['', 'x', 'BEGIN:VCARD', ':::', 'BEGIN:VCARD\nFN;ENCODING=QUOTED-PRINTABLE;CHARSET=nope:=ZZ=\nEND:VCARD', null]) {
    assert.ok(Array.isArray(C.parseVCard(s)));
  }
  const many = 'BEGIN:VCARD\nFN:a\nTEL:1\nEND:VCARD\n'.repeat(3000);
  assert.equal(C.parseVCard(many).length, 2000);
  const long = C.parseVCard('BEGIN:VCARD\nFN:' + 'ا'.repeat(5000) + '\nTEL:' + '1'.repeat(500) + '\nEND:VCARD');
  assert.equal(long[0].name.length, 100);
  assert.deepEqual(long[0].phones, []);
  const bidi = C.parseVCard('BEGIN:VCARD\nFN:a\u202Eb<img>\nTEL:0791234567\nEND:VCARD');
  assert.equal(bidi[0].name, 'ab<img>');
});

test('chat links: wa.me elsewhere, package intent on Android Chrome only', () => {
  const t = 'رصيد #1; & x';
  const enc = encodeURIComponent(t);
  assert.equal(C.chatUrl('962791234567', 'wab', t, false), 'https://wa.me/962791234567?text=' + enc);
  assert.equal(C.chatUrl('962791234567', 'wa', t, true),
    'intent://send/?phone=962791234567&text=' + enc + '#Intent;scheme=whatsapp;package=com.whatsapp;end');
  assert.ok(C.chatUrl('962791234567', 'wab', t, true).includes(';package=com.whatsapp.w4b;'));
  assert.equal(C.chatUrl('12;end', 'wa', t, false), null);
  assert.equal(C.canTargetApp('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'), true);
  assert.equal(C.canTargetApp('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) CriOS/130 Safari'), false);
  assert.equal(C.canTargetApp('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36'), false);
  assert.equal(C.canTargetApp('Mozilla/5.0 (Android 14; Mobile) Gecko/130.0 Firefox/130.0'), false);
});

function world() {
  let s = L.setSalary(L.emptyState(), '777', '2026-11', true).state;
  const add = (type, person, amount, date, note) => { s = L.addEntry(s, { type, person, amount, date, note }).state; };
  add('in', 'أحمد', '100', '2026-11-05', 'سر: من سامي');
  add('out', 'احمد', '40', '2026-12-02', '');
  add('in', 'سامي', '555', '2026-12-03', 'OTHER');
  add('out', 'ليلى', '222', '2026-12-04', '');
  s = L.setContact(s, 'أحمد', '0791234567', 'wa').state;
  return L.setContact(s, 'سامي', '0781234567', 'wa').state;
}
const LEAKS = ['سامي', 'ليلى', 'OTHER', '777', '555', '222', 'الراتب', 'مجموع اللي', '79123', '78123', 'سر:'];

test('statement: only that person, worded for the recipient', () => {
  const st = X.statement(world(), L.nameKey('أحمد'), { asOf: '2026-12-23' });
  assert.equal(st.balanceText, 'لك عندي 60.000 دينار');
  assert.deepEqual(st.entries.map((e) => [e.date, e.type, e.amount, e.note]),
    [['2026-11-05', 'حوالة منك لي', 100000, ''], ['2026-12-02', 'حوالة مني لك', 40000, '']]);
  assert.deepEqual(st.summary.map((r) => r[1]), [100000, 40000]);
  for (const leak of LEAKS) assert.ok(!JSON.stringify(st).includes(leak), leak);
  assert.equal(X.statement(world(), L.nameKey('ليلى'), { asOf: '2026-12-23' }).balanceText, 'عليك لي 222.000 دينار');
  assert.equal(X.statement(world(), 'nobody', {}), null);
  assert.ok(JSON.stringify(X.statement(world(), L.nameKey('أحمد'), { notes: true })).includes('سر:'));
  let z = L.addEntry(base(), { type: 'out', person: 'أحمد', amount: '100', date: '2026-12-01' }).state;
  assert.equal(X.statement(z, L.nameKey('أحمد'), {}).balanceText, 'الحساب مسدد بالكامل');
});

test('statement text and xlsx contain nothing about anyone else', () => {
  const st = X.statement(world(), L.nameKey('أحمد'), { asOf: '2026-12-23' });
  const msg = X.statementText(st);
  assert.ok(msg.includes('أحمد') && msg.includes('لك عندي 60.000 دينار') && msg.includes('2026-12-23'));
  const xlsx = Buffer.from(X.xlsx(st)).toString('utf8');
  assert.ok(xlsx.includes('لك عندي 60.000 دينار') && xlsx.includes('<v>100</v>') && xlsx.includes('<v>40</v>'));
  const sheets = xlsx.match(/<sheetData>.*?<\/sheetData>/g);
  assert.equal(sheets.length, 1);
  for (const leak of LEAKS) {
    assert.ok(!msg.includes(leak), 'text ' + leak);
    assert.ok(!sheets[0].includes(leak), 'xlsx ' + leak);
  }
});

test('full report never carries phone numbers', () => {
  assert.ok(!JSON.stringify(X.report(world(), null)).includes('79123'));
});
