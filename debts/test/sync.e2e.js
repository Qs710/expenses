'use strict';
// جهازان يتزامنان عبر نسخة وهمية من جوجل تشغّل apps-script.gs نفسه
const assert = require('node:assert/strict');
const path = require('path');
const { chromium } = require('playwright');
const { autoNavigate } = require('./nav.js');
const fakeGoogle = require('./fake-google.js');

const URL_ = 'https://script.google.com/macros/s/TEST_id-1/exec';

(async () => {
  let google = fakeGoogle();
  const browser = await chromium.launch();
  const errors = [];
  let down = false;
  async function device() {
    const ctx = await browser.newContext();
    await ctx.route('https://script.google.com/**', (route) => down ? route.abort() : route.fulfill({
      contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: google.run(route.request().postData()),
    }));
    const page = await ctx.newPage();
    autoNavigate(page);
    page.on('pageerror', (e) => errors.push(e.message));
    page.dialogs = [];
    page.answer = true;
    page.choice = 'merge'; // زر نافذة الربط: cloud أو merge أو cancel
    page.linkTexts = [];
    page.on('dialog', (d) => { page.dialogs.push(d.message()); return page.answer ? d.accept() : d.dismiss(); });
    await page.goto('file://' + path.join(__dirname, '..', 'index.html'));
    return page;
  }
  const synced = async (p) => {
    await p.click('#sync-now');
    await p.waitForFunction(() => document.querySelector('#sync-status').textContent.startsWith('✓'), null, { timeout: 8000 });
  };
  const add = async (p, person, amount) => {
    await p.selectOption('#f-type', 'in');
    await p.fill('#f-person', person);
    await p.fill('#f-amount', amount);
    await p.click('#f-submit');
  };
  const people = async (p) => (await p.locator('#people [data-person]').evaluateAll((r) => r.map((x) => x.dataset.person))).sort();
  // ننتظر نافذة الاختيار أو انتهاء محاولة الربط (الزر يتعطل أثناءها) ثم المزامنة
  const settled = (p) => p.waitForFunction(() => document.querySelector('#link-dialog').open ||
    (!document.querySelector('#sync-connect').disabled && !document.querySelector('#sync-status').textContent.startsWith('جارٍ')), null, { timeout: 8000 });
  const connect = async (p, code) => {
    await p.fill('#sync-input', code);
    await p.click('#sync-connect');
    await settled(p);
    if (await p.locator('#link-dialog').evaluate((d) => d.open)) {
      p.linkTexts.push(await p.textContent('#link-text'));
      await p.click('#link-' + p.choice);
      await settled(p);
    }
  };
  const status = (p) => p.textContent('#sync-status');
  const stored = (p, key) => p.evaluate((k) => localStorage.getItem(k), key);
  // هاتفان على سحابة جديدة
  // سحابة جديدة: نغلق هواتف السيناريو السابق حتى لا تكتب فيها
  const fresh = async () => {
    for (const c of browser.contexts()) await c.close();
    google = fakeGoogle();
  };
  const pair = async () => {
    await fresh();
    const x = await device(), y = await device();
    await add(x, 'قديم', '1');
    await connect(x, URL_);
    await synced(x);
    const code = await x.inputValue('#sync-code');
    await connect(y, code);
    await synced(y);
    return [x, y, code];
  };
  const file = (name, entries) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, salaryFrom: {}, salaries: {}, entries })) });
  const entry = (id, person) => ({ id, type: 'in', person, amount: 1000, date: '2026-12-01', note: '' });

  const a = await device();
  await add(a, 'أحمد', '10');
  await connect(a, 'https://evil.example/exec');
  assert.match(await a.textContent('#sync-status'), /غير صحيح/);
  await connect(a, URL_);
  await synced(a);
  const code = await a.inputValue('#sync-code');
  assert.ok(code.startsWith(URL_ + '#'));
  assert.ok(!google.files.f1.includes('أحمد') && !google.files.f1.includes('10000'), 'cloud copy is not encrypted');

  const b = await device();
  await add(b, 'سامي', '5');
  await connect(b, code);
  await synced(b);
  assert.deepEqual(await people(b), ['أحمد', 'سامي']);
  await synced(a);
  assert.deepEqual(await people(a), ['أحمد', 'سامي']);

  // الحذف ينتقل ولا يرجع
  await b.click('#people [data-person="أحمد"]');
  await b.click('#entries button.del');
  await synced(b);
  await synced(a);
  assert.deepEqual(await people(a), ['سامي']);

  // تعديل بدون إنترنت ثم مزامنة
  down = true;
  await add(a, 'ليلى', '7');
  await a.click('#sync-now');
  await a.waitForFunction(() => document.querySelector('#sync-status').textContent.includes('تعذّرت'));
  down = false;
  await add(b, 'منى', '3');
  await synced(b);
  await synced(a);
  await synced(b);
  assert.deepEqual(await people(a), ['سامي', 'ليلى', 'منى'].sort());
  assert.deepEqual(await people(b), await people(a));

  // البدء بتخزين فارغ على جهاز مربوط لا يمسح السحابة
  await a.evaluate(() => { localStorage.removeItem('debts-ledger-v1'); });
  await a.reload();
  await synced(a);
  assert.equal((await people(a)).length, 3);

  // استرجاع نسخة يستبدل على كل الأجهزة، والتراجع يعيدها
  const only = { version: 1, salaryFrom: {}, salaries: {}, entries: [{ id: 'z1', type: 'in', person: 'وحيد', amount: 1000, date: '2026-12-01', note: '' }] };
  await a.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(only)) });
  await a.waitForSelector('#undo-import:not([hidden])', { state: 'attached' });
  await synced(a);
  await synced(b);
  assert.deepEqual(await people(b), ['وحيد']);
  await a.reload();
  await synced(a);
  assert.deepEqual(await people(a), ['وحيد']);

  // رقم واتساب ينتقل بين الأجهزة، وفك الربط ينتقل أيضاً
  await a.locator('#people .arrow[aria-expanded="false"]').evaluateAll((all) => all.forEach((x) => x.click()));
    await a.click('#people button.wa');
  await a.fill('#wa-phone', '0791234567');
  await a.click('#wa-save');
  await a.click('#wa-close');
  await synced(a);
  await synced(b);
  const phones = (p) => p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('debts-ledger-v1')).contacts || {}).map((x) => x.phone));
  assert.deepEqual(await phones(b), ['962791234567']);
  assert.ok(!google.files.f1.includes('962791234567'), 'phone not encrypted in cloud');
  await b.locator('#people .arrow[aria-expanded="false"]').evaluateAll((all) => all.forEach((x) => x.click()));
    await b.click('#people button.wa');
  await b.click('#wa-unlink');
  await b.click('#wa-close');
  await synced(b);
  await synced(a);
  assert.deepEqual(await phones(a), []);

  // رمز بمفتاح آخر مرفوض
  const c = await device();
  await connect(c, URL_);
  await c.waitForFunction(() => document.querySelector('#sync-status').textContent.includes('لا يطابق'));

  // رمز مرفوض (رابط فقط على هاتف ثانٍ): لا يُحفظ ولا يُعرض، والخانة تبقى
  assert.equal(await stored(c, 'debts-ledger-v1-sync'), null);
  assert.equal(await c.inputValue('#sync-code'), '');
  assert.ok(await c.locator('#sync-input').isVisible());
  assert.match(await status(c), /لا يطابق/);

  // ربط محفوظ من نسخة سابقة ولم يتزامن قط: يُحذف عند الرفض
  await c.evaluate((u) => localStorage.setItem('debts-ledger-v1-sync', JSON.stringify({ url: u, secret: 'A'.repeat(43) })), URL_);
  await c.reload();
  await c.waitForFunction(() => document.querySelector('#sync-status').textContent.includes('لا يطابق'));
  assert.equal(await stored(c, 'debts-ledger-v1-sync'), null);
  assert.equal(await c.locator('#sync-off').evaluate((e) => e.hidden), false);

  // رجوع السحابة لنسخة أقدم: دمج بلا حذف مع تنبيه
  for (const serverDetects of [true, false]) {
    const [x, y] = await pair();
    const snapshot = google.files.f1;
    await add(x, 'جديد', '500');
    await synced(x);
    await synced(y);
    google.files.f1 = snapshot;
    if (!serverDetects) delete google.props.rev; // الجهاز يعتمد على رقم النسخة وحده
    x.dialogs.length = 0;
    await synced(x);
    assert.deepEqual(await people(x), ['جديد', 'قديم']);
    assert.match(await status(x), /أقدم/);
    assert.ok(x.dialogs.some((m) => m.includes('أقدم')), 'user not told about rollback');
    await synced(y);
    assert.deepEqual(await people(y), ['جديد', 'قديم']);
  }

  // رجوع ثم رفع من جهاز متأخر حتى يتجاوز رقم النسخة: معرّف المخزن يكشفه
  {
    const [x, y] = await pair();
    const snapshot = google.files.f1;
    await add(x, 'جديد', '500');
    await synced(x);
    google.files.f1 = snapshot;
    for (const n of ['م1', 'م2']) { await add(y, n, '2'); await synced(y); }
    await synced(x);
    assert.deepEqual(await people(x), ['جديد', 'قديم', 'م1', 'م2'].sort());
  }

  // حذف ملف Drive: يُنشأ ملف جديد ويُعامل كمخزن جديد
  for (const kill of [(g) => { g.trashed.f1 = true; }, (g) => { delete g.files.f1; }]) {
    const [x, y] = await pair();
    await add(y, 'ب', '2');
    await synced(y);
    kill(google); // x لم ير «ب» بعد
    await synced(x);
    assert.ok(google.files.f2);
    await synced(y);
    await synced(x);
    assert.deepEqual(await people(x), ['ب', 'قديم']);
    assert.deepEqual(await people(y), ['ب', 'قديم']);
  }

  // رمز عليه بيانات: اختيار وتأكيد قبل أي دمج أو رفع
  {
    await fresh();
    const other = await device();
    await add(other, 'أحمد', '1');
    await other.locator('#people .arrow[aria-expanded="false"]').evaluateAll((all) => all.forEach((x) => x.click()));
    await other.click('#people button.wa');
    await other.fill('#wa-phone', '0799999999');
    await other.click('#wa-save');
    await other.click('#wa-close');
    await connect(other, URL_);
    await synced(other);
    const foreign = await other.inputValue('#sync-code');
    const me = await device();
    await add(me, 'سامي', '300');
    const before = await stored(me, 'debts-ledger-v1');
    const cloud = google.files.f1;
    me.choice = 'cancel';
    await connect(me, foreign);
    assert.match(me.linkTexts[0], /أحمد[^\n]*\+962799999999/);
    assert.match(me.linkTexts[0], /بالسحابة: 1 حركة[\s\S]*على هذا الجهاز: 1 حركة/);
    assert.match(await status(me), /أُلغي/);
    assert.equal(await stored(me, 'debts-ledger-v1-sync'), null);
    assert.equal(await stored(me, 'debts-ledger-v1'), before);
    assert.equal(google.files.f1, cloud);
    assert.equal(await me.inputValue('#sync-code'), '');
    // رقم مختلف لنفس الاسم يظهر أيضاً، و«نسخة السحابة» تستبدل وتحتفظ بنسخة
    await add(me, 'أحمد', '5');
    await me.locator('#people .arrow[aria-expanded="false"]').evaluateAll((all) => all.forEach((x) => x.click()));
    await me.click('#people [data-person="أحمد"] + button.wa');
    await me.fill('#wa-phone', '0781111111');
    await me.click('#wa-save');
    await me.click('#wa-close');
    const mine = await stored(me, 'debts-ledger-v1');
    me.choice = 'cloud';
    await connect(me, foreign);
    assert.match(me.linkTexts[1], /\+962781111111[^\n]*\+962799999999/);
    await synced(me);
    assert.deepEqual(await people(me), ['أحمد']);
    assert.equal(google.files.f1, cloud);
    assert.equal(await stored(me, 'debts-ledger-v1-before-sync'), mine);
    assert.ok(await me.locator('#sync-precopy').evaluate((e) => !e.hidden));
  }

  // رمز فارغ من البيانات: تأكيد قبل الرفع أيضاً
  {
    await fresh();
    const x = await device();
    await add(x, 'أ', '1');
    x.answer = false;
    await connect(x, URL_ + '#' + 'B'.repeat(43));
    assert.equal(x.dialogs.length, 1);
    assert.equal(await stored(x, 'debts-ledger-v1-sync'), null);
    assert.deepEqual(google.files, {});
  }

  // فصل ثم ربط بنفس الرمز: التعديلات الأحدث تبقى
  {
    const [x, y, code] = await pair();
    await x.click('#sync-disconnect');
    await y.click('#people [data-person="قديم"]');
    await y.click('#entries button.del');
    await add(y, 'ب', '2');
    await synced(y);
    x.linkTexts.length = 0;
    await connect(x, code);
    await synced(x);
    assert.deepEqual(await people(x), ['ب']);
    assert.equal(x.linkTexts.length, 0);
    // استرجاع نسخة أثناء الفصل: الربط من جديد يسأل ولا يحذف من السحابة بصمت
    await x.click('#sync-disconnect');
    await x.setInputFiles('#import-file', file('old.json', [entry('z9', 'نسخة')]));
    await x.waitForSelector('#undo-import:not([hidden])', { state: 'attached' });
    await connect(x, code);
    await synced(x);
    assert.equal(x.linkTexts.length, 1);
    assert.deepEqual(await people(x), ['ب', 'نسخة']);
  }

  // استرجاع والمزامنة مفعّلة: يزامن أولاً، وبلا إنترنت يحذّر
  {
    const [x, y] = await pair();
    await add(y, 'من-الثاني', '2');
    await synced(y);
    x.dialogs.length = 0;
    await x.setInputFiles('#import-file', file('b.json', [entry('z1', 'وحيد')]));
    await x.waitForSelector('#undo-import:not([hidden])', { state: 'attached' });
    await synced(x);
    assert.deepEqual(await people(x), ['وحيد']);
    assert.ok(!x.dialogs[0].includes('تعذّرت المزامنة'));
    down = true;
    x.dialogs.length = 0;
    x.answer = false;
    await x.setInputFiles('#import-file', file('c.json', [entry('z2', 'آخر')]));
    for (let i = 0; i < 50 && !x.dialogs.length; i++) await x.waitForTimeout(100);
    assert.match(x.dialogs[0], /تعذّرت المزامنة[^\n]*الأخرى/);
    down = false;
  }

  // فشل المزامنة ظاهر خارج شاشتها، مع وقت آخر نجاح
  {
    const [x] = await pair();
    assert.ok(await x.locator('#sync-flag').evaluate((e) => e.hidden));
    down = true;
    await add(x, 'ب', '2');
    await x.waitForSelector('#sync-flag:not([hidden])', { timeout: 8000 });
    const warn = () => x.locator('#menu [data-go="sync"] .warn').evaluate((e) => !e.hidden);
    assert.ok(await warn());
    assert.match(await x.textContent('#sync-last'), /آخر مزامنة ناجحة/);
    await x.click('#sync-flag');
    assert.ok(await x.locator('#sync-status').isVisible());
    down = false;
    await synced(x);
    assert.ok(await x.locator('#sync-flag').evaluate((e) => e.hidden));
    assert.ok(!await warn());
  }

  // لا إنترنت عند الربط: لا يُحفظ شيء
  {
    await fresh();
    const x = await device();
    down = true;
    await connect(x, URL_);
    down = false;
    assert.match(await status(x), /تعذّر/);
    assert.equal(await stored(x, 'debts-ledger-v1-sync'), null);
  }

  // استرجاع نسخة قديمة بعد تلف التخزين لا يحذف من السحابة
  {
    await fresh();
    const x = await device();
    await connect(x, URL_);
    await x.evaluate(() => localStorage.setItem('debts-ledger-v1', '{garbage'));
    await x.reload();
    await x.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, salaryFrom: {}, salaries: {}, entries: [] })) });
    await x.waitForFunction(() => !localStorage.getItem('debts-ledger-v1').startsWith('{garbage'));
    assert.equal(await stored(x, 'debts-ledger-v1-sync-base'), null);
  }

  // حجم أكبر من الحد: رسالة واضحة
  {
    await fresh();
    const x = await device();
    await x.evaluate(() => {
      const entries = [];
      for (let i = 0; i < 28000; i++) entries.push({ id: 'id' + i + '-abcdefgh', type: 'in', person: 'محمد عبد الله', amount: 1000, date: '2026-01-01', note: 'دفعة شهرية' });
      localStorage.setItem('debts-ledger-v1', JSON.stringify({ version: 1, salaryFrom: {}, salaries: {}, entries }));
    });
    await x.reload();
    await connect(x, URL_);
    await x.waitForFunction(() => document.querySelector('#sync-status').textContent.match(/أكبر من (الحد|مساحة)/), null, { timeout: 20000 });
  }

  // صافي: نوع مكتوب وعقد وربط بمشروع تنتقل بين جهازين، وحذف المشروع يفك الربط عند الآخر
  {
    const [x, y] = await pair();
    const data = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('debts-ledger-v1')));
    const change = async (p, fn) => {
      await p.evaluate(fn);
      await p.reload();
      await synced(p);
    };
    await change(x, () => {
      const L = window.Ledger;
      let s = JSON.parse(localStorage.getItem('debts-ledger-v1'));
      s.version = 1;
      const project = L.saveCat(s, { name: 'مدرسة', group: 'project', contract: '900' });
      const iron = L.saveCat(project.state, { name: 'حديد', group: 'مواد' });
      s = L.saveMove(iron.state, { kind: 'expense', amount: '5', date: '2026-12-01', cat: iron.id, proj: project.id }).state;
      localStorage.setItem('debts-ledger-v1', L.serialize(s));
    });
    await synced(y);
    let got = await data(y);
    assert.equal(got.version, 5);
    assert.deepEqual(got.cats.map((c) => c.group), ['project', 'مواد']);
    assert.equal(got.cats[0].contract, 900000);
    assert.equal(got.moves[0].proj, got.cats[0].id);
    await change(y, () => {
      const L = window.Ledger;
      const s = JSON.parse(localStorage.getItem('debts-ledger-v1'));
      s.version = 1;
      localStorage.setItem('debts-ledger-v1', L.serialize(L.removeCat(s, s.cats[0].id)));
    });
    await synced(x);
    got = await data(x);
    assert.deepEqual(got.cats.map((c) => c.name), ['حديد']);
    assert.equal(got.moves.length, 1);
    assert.equal(got.moves[0].proj, undefined);
  }

  // القوائم: قسم وشخص ومستحق ينتقلون، وحذف القسم أو الشخص هنا واستعماله هناك لا يضيّع شيئاً
  {
    const [x, y] = await pair();
    const data = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('debts-ledger-v1')));
    const change = async (p, step) => {
      await p.evaluate((name) => {
        const L = window.Ledger;
        let s = JSON.parse(localStorage.getItem('debts-ledger-v1'));
        s.version = 1;
        const list = () => s.cats[0].id;
        const due = (amount) => { s = L.saveDue(s, { mem: s.members[0].id, kind: 'expense', amount, date: '2026-12-01' }).state; };
        if (name === 'build') {
          s = L.saveCat(s, { name: 'البيت', group: 'project' }).state;
          const sec = L.saveSection(s, { proj: list(), name: 'الأكل' });
          s = L.addMember(sec.state, { proj: list(), sec: sec.id, name: 'بقالة' }).state;
          due('10');
          s = L.setContact(s, 'بقالة', '0791234567', 'wa').state;
          s = L.setSending(s, 'بقالة', 'sms', 'txt').state;
        }
        if (name === 'removeSection') s = L.removeSection(s, s.sections[0].id);
        if (name === 'useSection') s = L.saveMove(s, { kind: 'expense', amount: '3', date: '2026-12-02', cat: '', proj: list(), sec: s.sections[0].id }).state;
        if (name === 'removeMember') s = L.removeMember(s, s.members[0].id);
        if (name === 'due') due('7');
        localStorage.setItem('debts-ledger-v1', L.serialize(s));
      }, step);
      await p.reload();
    };
    await change(x, 'build');
    await synced(x);
    await synced(y);
    let got = await data(y);
    assert.equal(got.version, 5);
    assert.deepEqual([got.sections.length, got.members.length, got.dues.length], [1, 1, 1]);
    assert.deepEqual(Object.values(got.contacts).map((c) => [c.sms, c.fmt]), [[true, 'txt']]);
    await change(x, 'removeSection');
    await change(y, 'useSection');
    await synced(x);
    await synced(y);
    await synced(x);
    got = await data(x);
    assert.deepEqual(got, await data(y));
    assert.equal(got.sections.length, 1, 'a section used on the other device comes back');
    assert.equal(got.moves.length, 1);
    await change(x, 'removeMember');
    await change(y, 'due');
    await synced(x);
    await synced(y);
    await synced(x);
    got = await data(x);
    assert.deepEqual(got, await data(y));
    assert.equal(got.members.length, 1, 'a person with a new record comes back');
    // الدين الذي حُذف مع الشخص يعود معه، وإلا انعكس الرصيد
    assert.equal(got.dues.length, 2);
  }

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('sync e2e passed');
})().catch((e) => { console.error(e); process.exit(1); });
