const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger.js');
const X = require('../src/export.js');

const version = (s) => JSON.parse(L.serialize(s)).version;
function cat(state, fields) {
  const r = L.saveCat(state, fields);
  assert.equal(r.ok, true, r.error);
  return [r.state, r.id];
}
function move(state, fields) {
  const r = L.saveMove(state, Object.assign({ kind: 'expense', date: '2026-12-02' }, fields));
  assert.equal(r.ok, true, r.error);
  return r.state;
}
// مشروع بعقد، فئة بنوع مكتوب، وحركة مربوطة بالمشروع
function world() {
  let s = L.emptyState(), project, iron;
  [s, project] = cat(s, { name: 'مدرسة', group: 'project', budget: '5000', contract: '6400' });
  [s, iron] = cat(s, { name: 'حديد', group: 'مواد' });
  s = move(s, { amount: '100', cat: iron, proj: project });
  s = move(s, { amount: '40', cat: project });
  s = move(s, { kind: 'income', amount: '300', cat: project });
  return { s, project, iron };
}

test('نوع الفئة حر، والمحجوزة تبقى، والكلمات العربية ترجع للمحجوزة', () => {
  let s = L.emptyState(), id;
  for (const [typed, stored] of [['مواد', 'مواد'], ['  نقل   ومعدات ', 'نقل ومعدات'], ['تاجر', 'merchant'], ['المشاريع', 'project'], ['عام', 'general'], ['', 'general'], ['constructor', 'constructor']]) {
    [s, id] = cat(L.emptyState(), { name: 'س', group: typed });
    assert.equal(s.cats[0].group, stored, typed);
    assert.equal(version(s), ['merchant', 'project', 'general'].includes(stored) ? 4 : 5, typed);
    assert.deepEqual(L.deserialize(L.serialize(s)).state, s);
  }
  assert.equal(L.saveCat(s, { name: 'ص', group: 'ن'.repeat(41) }).ok, false);
});

test('العقد والمشروع: الصيغة 5 فقط عند الحاجة، والتحقق صارم', () => {
  let s = L.emptyState(), project, plain;
  [s, project] = cat(s, { name: 'بيت', group: 'project' });
  [s, plain] = cat(s, { name: 'وقود', group: 'general' });
  s = move(s, { amount: '1', cat: project, proj: project }); // المشروع هو الفئة: لا حقل زائد
  assert.equal(s.moves[0].proj, undefined);
  s = move(s, { amount: '1', cat: plain, proj: plain }); // ليست مشروعاً
  assert.equal(s.moves[1].proj, undefined);
  assert.equal(version(s), 4);
  assert.equal(version(move(s, { amount: '1', cat: plain, proj: project })), 5);
  const [withContract] = cat(s, { id: project, name: 'بيت', group: 'project', contract: '900' });
  assert.equal(version(withContract), 5);
  // تعديل بلا حقل العقد يبقيه، والفارغ يمسحه
  assert.equal(cat(withContract, { id: project, name: 'بيت 2' })[0].cats[0].contract, 900000);
  assert.equal(version(cat(withContract, { id: project, name: 'بيت', group: 'project', contract: '' })[0]), 4);
  assert.equal(L.saveCat(s, { name: 'ع', group: 'project', contract: 'abc' }).ok, false);

  const full = world().s;
  assert.equal(version(full), 5);
  assert.deepEqual(L.deserialize(L.serialize(full)).state, full);
  const spoil = (fn) => { const d = JSON.parse(L.serialize(full)); fn(d); return L.deserialize(JSON.stringify(d)); };
  assert.equal(spoil((d) => { d.version = 4; }).ok, false);
  assert.equal(spoil((d) => { d.moves[0].proj = '<x>'; }).ok, false);
  assert.equal(spoil((d) => { d.moves[0].proj = ''; }).ok, false);
  assert.equal(spoil((d) => { d.cats[0].contract = -1; }).ok, false);
  assert.equal(spoil((d) => { d.cats[1].group = ''; }).ok, false);
  assert.equal(spoil((d) => { d.cats[1].extra = 1; }).ok, false);
  assert.equal(spoil((d) => { d.version = 6; }).newer, true);
});

test('النسخ القديمة (1 إلى 4) تُستورد كما هي', () => {
  const entry = { id: 'a', type: 'in', person: 'أ', amount: 1000, date: '2026-12-01', note: '' };
  const base = { salaryFrom: {}, salaries: {}, entries: [entry] };
  const old4 = Object.assign({ version: 4, cats: [{ id: 'c', name: 'م', group: 'project' }],
    moves: [{ id: 'm', kind: 'expense', amount: 5, date: '2026-12-01', note: '', cat: 'c' }] }, base);
  for (const d of [Object.assign({ version: 1 }, base), old4]) {
    const r = L.deserialize(JSON.stringify(d));
    assert.equal(r.ok, true, r.error);
    assert.equal(version(r.state), d.version);
  }
  assert.equal(L.projectStats(L.deserialize(JSON.stringify(old4)).state, 'c').spent, 5);
});

test('أرقام المشروع: المقبوض والمصروف والربح المتوقع والتوزيع حسب النوع', () => {
  const { s, project } = world();
  const p = L.projectStats(s, project);
  assert.deepEqual([p.received, p.spent, p.cash, p.budget, p.contract, p.expected], [300000, 140000, 160000, 5000000, 6400000, 1400000]);
  assert.deepEqual(p.types, [['مواد', 100000], ['', 40000]]);
  // المصروف فوق الميزانية هو الذي يُطرح من العقد
  assert.equal(L.projectStats(move(s, { amount: '5500', cat: project }), project).expected, 6400000 - 5640000);
  const rows = X.report(s, null).moves.map((m) => m.cat);
  assert.ok(rows.includes('حديد · مدرسة') && rows.includes('مدرسة'), String(rows));
});

test('حذف المشروع يفك ربط حركاته ولا يحذفها', () => {
  const { s, project, iron } = world();
  const gone = L.removeCat(s, project);
  assert.equal(gone.moves.length, 3);
  assert.deepEqual(gone.moves.map((m) => [m.cat, m.proj]), [[iron, undefined], ['', undefined], ['', undefined]]);
  assert.equal(L.deserialize(L.serialize(gone)).ok, true);
});

test('دمج جهازين: الأنواع والعقد وربط المشروع', () => {
  const { s, project, iron } = world();
  // الأول يغيّر العقد، والثاني يضيف نوعاً وحركة على المشروع
  const a = cat(s, { id: project, name: 'مدرسة', group: 'project', budget: '5000', contract: '7000' })[0];
  let b = s, fuel;
  [b, fuel] = cat(b, { name: 'سولار', group: 'وقود' });
  b = move(b, { amount: '9', cat: fuel, proj: project });
  const m = L.mergeStates(s, a, b);
  assert.equal(m.cats.find((c) => c.id === project).contract, 7000000);
  assert.equal(m.cats.find((c) => c.id === fuel).group, 'وقود');
  assert.equal(m.moves.filter((x) => x.proj === project).length, 2);
  assert.equal(L.deserialize(L.serialize(m)).ok, true);
  assert.equal(L.sameData(m, L.mergeStates(s, b, a)), true);
  assert.equal(L.sameData(s, a), false, 'contract change not detected');
  const moved = L.saveMove(s, Object.assign({}, s.moves[0], { amount: '100', proj: '' })).state;
  assert.equal(L.sameData(s, moved), false, 'proj change not detected');
  assert.equal(L.mergeStates(s, moved, s).moves[0].proj, undefined);

  // الأول يحذف المشروع، والثاني يضيف له حركة: تبقى الحركة بلا ربط
  const merged = L.mergeStates(s, L.removeCat(s, project), b);
  assert.equal(merged.moves.length, 4);
  assert.ok(merged.moves.every((x) => x.proj === undefined));
  assert.equal(merged.moves.find((x) => x.cat === iron).amount, 100000);
  assert.equal(L.deserialize(L.serialize(merged)).ok, true);
});

test('المحجوز من المتكررة حتى آخر الشهر', () => {
  let s = L.emptyState();
  const add = (f) => { const r = L.addRecurring(s, Object.assign({ type: 'out', person: 'أ', freq: 'month', note: '' }, f)); assert.equal(r.ok, true, r.error); s = r.state; };
  add({ amount: '200', start: '2026-12-28' });
  add({ amount: '10', start: '2026-12-05', freq: 'week' }); // 5، 12، 19، 26
  add({ amount: '999', start: '2026-12-20', type: 'in' });
  add({ amount: '999', start: '2026-12-20', cur: 'USD' });
  assert.equal(L.reserved(s, '2026-12', '2026-12-10'), 240000);
  assert.equal(L.reserved(s, '2026-11', '2026-12-10'), 0);
  assert.equal(L.reserved(s, '2027-01', '2026-12-10'), 200000 + 5 * 10000);
});

test('مشروع تغيّر نوعه: تعديل حركة مربوطة لا يفك الربط', () => {
  const { s, project, iron } = world();
  const [retyped] = cat(s, { id: project, name: 'مدرسة', group: 'مواقع' });
  const old = retyped.moves[0];
  const edit = (fields) => L.saveMove(retyped, Object.assign({ id: old.id, kind: 'expense', amount: '100', date: old.date, cat: iron }, fields)).state.moves[0];
  assert.equal(edit({ proj: project }).proj, project);
  assert.equal(edit({}).proj, project);
  assert.equal(edit({ proj: '' }).proj, undefined);
  const saved = L.saveMove(retyped, { id: old.id, kind: 'expense', amount: '101', date: old.date, cat: iron, proj: project }).state;
  assert.deepEqual(L.deserialize(L.serialize(saved)).state, saved);
  assert.equal(L.mergeStates(retyped, saved, retyped).moves[0].proj, project);
  // حركة جديدة لا تُربط بغير مشروع
  assert.equal(move(retyped, { amount: '1', cat: iron, proj: project }).moves.pop().proj, undefined);
});
