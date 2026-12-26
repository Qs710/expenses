'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger.js');

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.state; };
const empty = () => ({ version: 1, salaryFrom: {}, salaries: {}, entries: [] });
const roundTrip = (s) => { const r = L.deserialize(L.serialize(s)); assert.equal(r.ok, true, r.error); return r.state; };

// قائمة «البيت» وقسم وشخص
function house() {
  let r = L.saveCat(empty(), { name: 'البيت', group: 'project' });
  let s = ok(r);
  const list = s.cats[0].id;
  r = L.saveSection(s, { proj: list, name: 'السوبرماركت' });
  s = ok(r);
  const sec = r.id;
  r = L.addMember(s, { proj: list, sec, name: 'أبو علي' });
  s = ok(r);
  return { s, list, sec, mem: r.id };
}
const due = (s, mem, amount, kind = 'expense', extra = {}) => ok(L.saveDue(s, { mem, kind, amount, date: '2026-03-01', ...extra }));
const pay = (s, mem, list, amount, kind = 'expense', extra = {}) =>
  ok(L.saveMove(s, { kind, amount, date: '2026-03-02', cat: '', proj: list, mem, ...extra }));

test('a bill then its payment counts once; cash only moves on the payment', () => {
  const { s: s0, list, sec, mem } = house();
  let s = due(s0, mem, '100');
  assert.deepEqual(L.monthSummary(s, '2026-03'), L.monthSummary(s0, '2026-03'));
  assert.equal(L.memberStats(s, mem).cur.JOD.balance, 100000);
  assert.equal(L.projectStats(s, list).cost, 100000);
  assert.equal(L.projectStats(s, list).cash, 0);
  s = pay(s, mem, list, '60');
  assert.equal(L.memberStats(s, mem).cur.JOD.balance, 40000);
  assert.equal(L.projectStats(s, list).cost, 100000);
  assert.equal(L.projectStats(s, list).spent, 60000);
  assert.equal(L.sectionRoll(s, sec).cost, 100000);
  assert.equal(L.sectionRoll(s, sec).owe, 40000);
  // دفعة زائدة: الكلفة هي المدفوع، والرصيد لي
  s = pay(s, mem, list, '70');
  assert.equal(L.projectStats(s, list).cost, 130000);
  assert.equal(L.memberStats(s, mem).cur.JOD.balance, -30000);
  assert.equal(L.sectionRoll(s, sec).claim, 30000);
});

test('both directions and currencies stay apart; an expense without a person adds to the cost', () => {
  const { s: s0, list, sec, mem } = house();
  let s = due(s0, mem, '50', 'income');
  s = pay(s, mem, list, '20', 'income');
  s = due(s, mem, '10', 'expense', { cur: 'USD' });
  s = ok(L.saveMove(s, { kind: 'expense', amount: '5', date: '2026-03-03', cat: '', proj: list, sec }));
  s = ok(L.saveMove(s, { kind: 'expense', amount: '2', date: '2026-03-03', cat: '', proj: list }));
  const stats = L.memberStats(s, mem);
  assert.equal(stats.cur.JOD.balance, -30000);
  assert.equal(stats.cur.USD.balance, 10000);
  assert.equal(stats.income, 50000);
  assert.equal(L.sectionRoll(s, sec).cost, 5000);
  assert.equal(L.listRoll(s, list).cost, 7000);
  assert.deepEqual(L.listRoll(s, list).foreign, { USD: { owe: 10000, claim: 0 } });
  const rows = L.personRows(s, L.nameKey('ابو علي'));
  assert.equal(rows.length, 3);
  assert.equal(rows[0].list, 'البيت');
  assert.equal(rows[0].section, 'السوبرماركت');
  assert.equal(rows.filter((r) => r.cur === 'JOD').pop().after, -30000);
});

test('general debts stay as they are and the people view nets both', () => {
  const { s: s0, mem } = house();
  let s = ok(L.addEntry(s0, { type: 'in', person: 'أبو علي', amount: '30', date: '2026-03-01', note: '' }));
  s = due(s, mem, '100');
  const p = L.people(s).find((x) => x.key === L.nameKey('أبو علي'));
  assert.equal(p.general.balance, 30000);
  assert.equal(p.lists.JOD, 100000);
  assert.equal(p.net.JOD, 130000);
  assert.equal(s.entries.length, 1);
  assert.equal(L.personRows(s, p.key).length, 1);
  assert.equal(L.personRows(s, p.key, { general: true }).length, 2);
});

test('serialization: version 5 only when the new data exists, and it round-trips', () => {
  assert.equal(JSON.parse(L.serialize(empty())).version, 1);
  const { s: s0, list, mem } = house();
  let s = pay(due(s0, mem, '10'), mem, list, '4');
  s = ok(L.setContact(s, 'أبو علي', '0791234567', 'wa'));
  s = ok(L.setSending(s, 'أبو علي', 'sms', 'pdf'));
  assert.equal(JSON.parse(L.serialize(s)).version, 5);
  assert.equal(L.sameData(roundTrip(s), s), true);
  assert.deepEqual(L.sendingFor(s, 'ابو علي'), { phone: '962791234567', channel: 'sms', fmt: 'txt' });
  // تفضيل القناة وحده يكفي للصيغة 5
  let t = ok(L.setContact(empty(), 'س', '0791234567', 'wab'));
  assert.equal(JSON.parse(L.serialize(t)).version, 1);
  t = ok(L.setSending(t, 'س', 'wa', 'png'));
  assert.equal(JSON.parse(L.serialize(t)).version, 5);
  assert.equal(roundTrip(t).contacts[L.nameKey('س')].fmt, 'png');
  assert.equal(ok(L.setContact(t, 'س', '0781234567', 'wab')).contacts[L.nameKey('س')].fmt, 'png');
  assert.equal(L.setSending(t, 'س', 'viber', 'pdf').ok, false);
  assert.equal(L.setSending(t, 'س', 'wa', 'doc').ok, false);
  assert.equal(L.setSending(empty(), 'س', 'wa', 'pdf').ok, false);
});

test('bad records are refused on import', () => {
  const { s: s0, list, mem } = house();
  const good = JSON.parse(L.serialize(pay(due(s0, mem, '10'), mem, list, '4')));
  const broken = [
    (d) => { d.dues[0].amount = -1; },
    (d) => { d.dues[0].extra = 1; },
    (d) => { d.dues[0].cur = 'JOD'; },
    (d) => { d.dues[0].mem = 'a b'; },
    (d) => { d.members[0].name = ' '; },
    (d) => { d.members.push(d.members[0]); },
    (d) => { d.sections[0].proj = 5; },
    (d) => { d.sections = []; },
    (d) => { d.moves[0].sec = d.sections[0].id; },
    (d) => { d.moves[0].mem = ''; },
    (d) => { d.version = 4; },
  ];
  assert.equal(L.deserialize(JSON.stringify(good)).ok, true);
  for (const f of broken) {
    const d = JSON.parse(JSON.stringify(good));
    f(d);
    assert.equal(L.deserialize(JSON.stringify(d)).ok, false, String(f));
  }
});

test('removing a section, a person or a list never loses a payment', () => {
  const { s: s0, list, sec, mem } = house();
  const s = pay(due(s0, mem, '100'), mem, list, '60');
  const a = L.removeSection(s, sec);
  assert.equal(a.members[0].sec, undefined);
  assert.equal(a.moves.length, 1);
  assert.equal(L.memberStats(a, mem).count, 2);
  roundTrip(a);
  const b = L.removeMember(s, mem);
  assert.equal(b.members, undefined);
  assert.equal(b.dues, undefined);
  assert.equal(b.moves[0].mem, undefined);
  assert.equal(b.moves[0].sec, sec);
  assert.equal(L.projectStats(b, list).cost, 60000);
  roundTrip(b);
  const c = L.removeCat(s, list);
  assert.equal(c.sections, undefined);
  assert.equal(c.moves.length, 1);
  assert.equal(c.dues.length, 1);
  assert.deepEqual(c.members, [{ id: mem, name: 'أبو علي' }]);
  assert.equal(L.memberStats(roundTrip(c), mem).count, 2);
  // شخص بلا سجل يزول مع قائمته
  assert.equal(L.removeCat(s0, list).members, undefined);
});

test('renaming a person moves debts, contact and list records together', () => {
  const { s: s0, mem } = house();
  let s = due(s0, mem, '10');
  s = ok(L.addEntry(s, { type: 'in', person: 'أبو علي', amount: '1', date: '2026-03-01', note: '' }));
  s = ok(L.setContact(s, 'أبو علي', '0791234567', 'wa'));
  s = ok(L.renamePerson(s, 'ابو علي', 'محمود'));
  const p = L.people(s);
  assert.equal(p.length, 1);
  assert.equal(p[0].person, 'محمود');
  assert.equal(p[0].net.JOD, 11000);
  assert.equal(L.contactFor(s, 'محمود').phone, '962791234567');
  assert.equal(L.contactFor(s, 'أبو علي'), null);
  assert.equal(L.renamePerson(s, 'محمود', ' ').ok, false);
});

test('same name in the same place is one person; phone checks warn', () => {
  const { s: s0, list, sec, mem } = house();
  assert.equal(L.addMember(s0, { proj: list, sec, name: 'ابو علي' }).id, mem);
  const r = L.addMember(s0, { proj: list, name: 'ابو علي' });
  assert.notEqual(r.id, mem);
  assert.equal(r.state.members[1].name, 'أبو علي');
  const s = ok(L.setContact(s0, 'أبو علي', '0791234567', 'wa'));
  assert.equal(L.checkPerson(s, 'سامي', '+962 79 123 4567').owner, 'أبو علي');
  assert.equal(L.checkPerson(s, 'أبو علي', '0781234567').other, '962791234567');
  assert.equal(L.checkPerson(s, 'أبو علي', '0791234567').other, null);
  assert.equal(L.checkPerson(s, 'سامي', '').owner, null);
});

test('merge: two devices adding the same section and person produce one', () => {
  const { s: base, list } = house();
  const add = (s) => {
    const a = L.saveSection(s, { proj: list, name: 'الكهرباء' });
    return ok(L.addMember(ok(a), { proj: list, sec: a.id, name: 'سامي' }));
  };
  const m = L.mergeStates(base, add(base), add(base));
  assert.equal(m.sections.length, 2);
  assert.equal(m.members.length, 2);
});

test('merge: a section or person deleted on one device and used on the other', () => {
  const { s: base, list, sec, mem } = house();
  const local = L.removeSection(base, sec);
  const remote = ok(L.saveMove(base, { kind: 'expense', amount: '5', date: '2026-03-03', cat: '', proj: list, sec }));
  const m = L.mergeStates(base, local, remote);
  assert.equal(m.sections.length, 1);
  assert.equal(m.moves.length, 1);
  roundTrip(m);
  const gone = L.removeMember(base, mem);
  const used = due(base, mem, '7');
  const n = L.mergeStates(base, gone, used);
  assert.equal(n.members.length, 1);
  assert.equal(n.dues.length, 1);
  roundTrip(n);
});

test('merge: a list deleted on one device keeps the other device records', () => {
  const { s: base, list, mem } = house();
  const m = L.mergeStates(base, L.removeCat(base, list), due(base, mem, '7'));
  assert.equal(m.sections, undefined);
  assert.equal(m.dues.length, 1);
  assert.equal(m.members[0].proj, undefined);
  roundTrip(m);
});

const X = require('../src/export.js');

test('statement holds one person only, with running balances, a period and a bounded text', () => {
  const { s: s0, list, mem } = house();
  let s = due(s0, mem, '100', 'expense', { note: 'ملاحظة خاصة' });
  s = pay(s, mem, list, '40');
  const other = L.addMember(s, { proj: list, name: 'سرّي' });
  s = due(other.state, other.id, '777');
  const key = L.nameKey('أبو علي');
  const all = X.personStatement(s, key, { asOf: '2026-03-31', general: true });
  assert.equal(all.rows.length, 2);
  assert.deepEqual(all.rows.map((r) => r.after), [100000, 60000]);
  assert.equal(all.balanceText, 'لك عندي 60.000 دينار');
  const text = X.logText(all, 2000);
  assert.ok(!/سرّي|777|ملاحظة خاصة/.test(text));
  assert.match(X.logText(X.personStatement(s, key, { notes: true }), 2000), /ملاحظة خاصة/);
  // فترة: الرصيد السابق يبقى محسوباً
  const later = X.personStatement(s, key, { from: '2026-03-02' });
  assert.equal(later.rows.length, 1);
  assert.deepEqual(later.opening, ['لك عندي 100.000 دينار']);
  assert.equal(later.balanceText, 'لك عندي 60.000 دينار');
  let long = s;
  for (let i = 0; i < 40; i++) long = due(long, mem, '1');
  const sms = X.logText(X.personStatement(long, key, {}), 260);
  assert.ok(sms.length <= 260, String(sms.length));
  assert.match(sms, /الرصيد: لك عندي 100\.000 دينار/);
  assert.match(sms, /حركات أقدم/);
  assert.equal(X.personStatement(s, L.nameKey('لا أحد'), {}), null);
});

test('the full Excel export carries the list records', () => {
  const { s: s0, mem } = house();
  const s = due(s0, mem, '12');
  const r = X.report(s, null);
  assert.deepEqual(r.lists, [{ list: 'البيت', section: 'السوبرماركت', person: 'أبو علي', date: '2026-03-01', type: 'له عليّ', amount: 12000, note: '' }]);
  assert.match(Buffer.from(X.xlsx(r)).toString('utf8'), /القوائم/);
});
