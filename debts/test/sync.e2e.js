'use strict';
// جهازان يتزامنان عبر نسخة وهمية من جوجل تشغّل apps-script.gs نفسه
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');
const { autoNavigate } = require('./nav.js');

const URL_ = 'https://script.google.com/macros/s/TEST_id-1/exec';
function fakeGoogle() {
  const props = {}, files = {};
  const file = (id) => ({ getId: () => id, setContent: (c) => { files[id] = c; }, getBlob: () => ({ getDataAsString: () => files[id] }) });
  const ctx = {
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    DriveApp: { getFileById: file, createFile: (n, c) => { files.f1 = c; return file('f1'); } },
    ContentService: { MimeType: { JSON: 'j' }, createTextOutput: (t) => ({ setMimeType: () => t }) },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script.gs'), 'utf8'), ctx);
  return { files, run: (body) => ctx.doPost({ postData: { contents: body } }) };
}

(async () => {
  const google = fakeGoogle();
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
    page.on('dialog', (d) => d.accept());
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
  const connect = async (p, code) => { await p.fill('#sync-input', code); await p.click('#sync-connect'); };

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
  await a.click('#people button.wa');
  await a.fill('#wa-phone', '0791234567');
  await a.click('#wa-save');
  await a.click('#wa-close');
  await synced(a);
  await synced(b);
  const phones = (p) => p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('debts-ledger-v1')).contacts || {}).map((x) => x.phone));
  assert.deepEqual(await phones(b), ['962791234567']);
  assert.ok(!google.files.f1.includes('962791234567'), 'phone not encrypted in cloud');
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

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('sync e2e passed');
})().catch((e) => { console.error(e); process.exit(1); });
