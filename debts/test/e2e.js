#!/usr/bin/env node
// End-to-end checks for debts/index.html. Run: node debts/test/e2e.js
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');
const { reveal, autoNavigate } = require('./nav.js');

const INDEX = path.resolve(__dirname, '..', 'index.html');
const URL_ = pathToFileURL(INDEX).href;
const KEY = 'debts-ledger-v1';
const MONTH = '2026-03';
const OTHER = '2026-04';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('a newer version pops up asking to update; later hides it, update now installs', async (page) => {
  await page.route(/version\.json/, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"code":999}' }));
  await page.addInitScript(() => {
    window.calls = [];
    window.AndroidApp = new Proxy({}, { get: (t, name) => name === 'setWidget' ? undefined : (...args) => (/^(autoBackup|canBio)/.test(name) ? '' : window.calls.push([name, ...args])) });
  });
  await page.reload();
  await page.locator('#update-dialog[open]').waitFor({ timeout: 4000 });
  assert.match(await page.locator('#up-text').textContent(), /1\.999/);
  await page.locator('#up-later').click();
  assert.strictEqual(await page.locator('#update-dialog[open]').count(), 0);
  await page.reload();
  await page.locator('#update-dialog[open]').waitFor({ timeout: 4000 });
  await page.locator('#up-now').click();
  assert.ok((await page.evaluate(() => window.calls)).some((c) => c[0] === 'installUpdate'));
  assert.ok(page.external.every((u) => u.includes('/debts/version.json')), page.external.join());
  page.external.length = 0; // the update check is the only request, and it is answered here
});

// ---------- helpers ----------
const clean = (s) => String(s).replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '').replace(/\u2212/g, '-');
const text = async (page, sel) => clean(await page.locator(sel).first().textContent({ timeout: 3000 }));
const amounts = (s) => s.match(/-?\d[\d,]*\.\d{3}-?/g) || [];

async function expectAmount(page, sel, expected, msg) {
  const t = await text(page, sel);
  assert.strictEqual(amounts(t)[0], expected, `${msg || sel}: expected ${expected}, got "${t.trim()}"`);
}
async function expectSummary(page, o) {
  const ids = { salary: '#sum-salary', in: '#sum-in', out: '#sum-out', remaining: '#sum-remaining', iowe: '#sum-iowe', owed: '#sum-owed' };
  for (const k of Object.keys(o)) await expectAmount(page, ids[k], o[k]);
}
const rows = (page) => page.locator('#entries [data-id]');
const row = (page, str) => rows(page).filter({ hasText: str });
const visibleRows = async (page) => {
  let n = 0;
  await reveal(page.locator('#entries'));
  for (const r of await rows(page).all()) if (await r.isVisible()) n++;
  return n;
};
const stored = async (page) => JSON.parse(await page.evaluate((k) => localStorage.getItem(k), KEY) || 'null');
const entryCount = async (page) => { const s = await stored(page); return s ? s.entries.length : 0; };

// التبويبات أعلى الشاشة وتختفي داخل المحادثة
const tab = (page, name) => page.locator(`#tabs [data-tab="${name}"]`).evaluate((b) => b.click());
// الزر العائم في «حسابي» يفتح حركة جديدة
const newMove = async (page) => { await page.locator('#menu [data-go="money"]').evaluate((b) => b.click()); await page.locator('#tab-add').click(); };
const toggleHide = async (page) => { await page.click('#menu-btn'); await page.click('#menu-eye'); };
async function setMonth(page, m) { await page.fill('#month', m); await page.locator('#month').dispatchEvent('change'); }
async function setSalary(page, value, isDefault) {
  await page.locator('#salary-default').setChecked(!!isDefault);
  await page.fill('#salary-input', value);
  await page.click('#salary-save');
}
async function add(page, { type = 'in', person, amount, date = `${MONTH}-10`, note = '' }) {
  await page.selectOption('#f-type', type);
  await page.fill('#f-person', person);
  await page.fill('#f-amount', amount);
  await page.fill('#f-date', date);
  await page.fill('#f-note', note);
  await page.click('#f-submit');
}
async function debtSave(page, dir) {
  await page.locator(`#q-${dir}`).click();
  await page.locator('#q-save').click();
}
const goMenu = (page, name) => page.locator(`#menu [data-go="${name}"]`).evaluate((b) => b.click());
async function personRow(page, name) {
  for (const r of await page.locator('#people [data-person]').all()) {
    const attr = await r.getAttribute('data-person');
    if (attr === name || (!attr && (await r.textContent()).includes(name))) return r;
  }
  assert.fail(`no #people row for "${name}"`);
}
async function expectPerson(page, name, amount, label) {
  const t = clean(await (await personRow(page, name)).textContent());
  if (amount) assert.ok(amounts(t).map((a) => a.replace(/-/g, '')).includes(amount), `${name}: expected ${amount} in "${t}"`);
  assert.ok(label.test(t), `${name}: expected label ${label} in "${t}"`);
}
const OWE = /علي/, OWED = /عنده/, SETTLED = /مسدد/;

async function download(page, sel) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click(sel)]);
  return { name: d.suggestedFilename(), body: fs.readFileSync(await d.path(), 'utf8') };
}
async function importText(page, body, accept = true) {
  page.confirmAnswer = accept;
  await page.setInputFiles('#import-file', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(body, 'utf8') });
  await page.waitForTimeout(400);
  page.confirmAnswer = true;
}
const sampleState = (extra = {}) => ({
  version: 1, salaryFrom: { '2000-01': 500000 }, salaries: {},
  entries: [{ id: 'x1', type: 'in', person: 'مستورد', amount: 25000, date: `${MONTH}-05`, note: 'n' }], ...extra,
});

// ---------- tests ----------
test('app left open: the date and current month follow today', async (page) => {
  await page.clock.setFixedTime(new Date('2026-12-30T10:00:00'));
  await page.reload();
  await page.clock.setFixedTime(new Date('2027-01-04T10:00:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.strictEqual(await page.inputValue('#f-date'), '2027-01-04');
  assert.strictEqual(await page.inputValue('#month'), '2027-01');
  // تاريخ اختاره المستخدم لا يتغير
  await page.fill('#f-date', '2026-12-01');
  await page.clock.setFixedTime(new Date('2027-01-05T10:00:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.strictEqual(await page.inputValue('#f-date'), '2026-12-01');
});

test('submit after midnight uses the new day without any resume event', async (page) => {
  await page.clock.setFixedTime(new Date('2026-12-30T23:59:00'));
  await page.reload();
  await page.selectOption('#f-type', 'in');
  await page.fill('#f-person', 'ز');
  await page.fill('#f-amount', '5');
  await page.clock.setFixedTime(new Date('2026-12-31T00:01:00'));
  await page.click('#f-submit');
  // لا حفظ بتاريخ لم يره المستخدم: نعرض التاريخ الجديد ثم يؤكد
  assert.strictEqual(await page.inputValue('#f-date'), '2026-12-31');
  await page.click('#f-submit');
  assert.strictEqual((await stored(page)).entries[0].date, '2026-12-31');
});

test('after an old transfer the next one stays in the shown month and is flagged', async (page) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00'));
  await page.reload();
  assert.strictEqual(await page.locator('#f-date-warn').isVisible(), false);
  await add(page, { person: 'قديم', amount: '1', date: '2026-10-15' });
  assert.strictEqual(await page.inputValue('#f-date'), '2026-10-01');
  assert.strictEqual(await page.locator('#f-date-warn').isVisible(), true);
  await setMonth(page, '2026-10');
  assert.strictEqual(await page.inputValue('#f-date'), '2026-10-01');
  assert.strictEqual(await page.locator('#f-date-warn').isVisible(), true);
});

test('header title stays on one line on narrow phones', async (page) => {
  for (const width of [320, 360, 390, 412]) {
    await page.setViewportSize({ width, height: 800 });
    const h = await page.locator('header h1').evaluate((e) => e.getClientRects()[0].height / parseFloat(getComputedStyle(e).lineHeight));
    assert.ok(h < 1.5, `title wraps at ${width}px`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width + 1, `overflow at ${width}`);
  }
});

test('hamburger menu: side follows device language, one section at a time, opens on chats, back goes to chats', async (page) => {
  assert.strictEqual(await page.getAttribute('html', 'data-side'), await page.evaluate(() => /^ar/.test(navigator.language) ? 'right' : 'left'));
  assert.strictEqual(await page.locator('#menu').isVisible(), false);
  await page.locator('#menu-btn').click();
  await page.locator('#menu [data-go="backup"]').click();
  assert.strictEqual(await page.locator('#menu').isVisible(), false);
  assert.strictEqual(await page.locator('#export-json').isVisible(), true);
  assert.strictEqual(await page.locator('#entry-form').isVisible(), false);
  assert.strictEqual(await page.evaluate(() => window.appBack()), true);
  assert.strictEqual(await page.locator('#people').isVisible(), true);
  assert.strictEqual(await page.evaluate(() => window.appBack()), false);
  // ⋮ في نهاية الشريط كواتساب (يسار في العربية) مهما كانت لغة الجهاز
  for (const [lang, side] of [['ar-JO', 'left'], ['en-US', 'left']]) {
    const ctx = await page.context().browser().newContext({ locale: lang, viewport: { width: 390, height: 800 } });
    const p = await ctx.newPage();
    await p.goto(URL_);
    const box = await p.locator('#menu-btn').boundingBox();
    assert.strictEqual(box.x > 195 ? 'right' : 'left', side, lang + ' button side');
    await p.locator('#menu-btn').click();
    const nav = await p.locator('#menu').boundingBox();
    assert.strictEqual(nav.x > 20 ? 'right' : 'left', side, lang + ' drawer side');
    await ctx.close();
  }
});

test('WhatsApp layout: chats first, top tabs, context button, chat header and back', async (page) => {
  await load(page, sampleState({ entries: [{ id: 'k1', type: 'in', person: 'خالد', amount: 7000, date: `${MONTH}-05`, note: '' }] }));
  await page.reload();
  assert.strictEqual(await page.locator('#people [data-person="خالد"]').isVisible(), true);
  assert.strictEqual(await page.locator('#tabs [data-tab="people"]').getAttribute('aria-current'), 'page');
  await page.locator('#tab-add').click();
  assert.strictEqual(await page.locator('#q-person').isVisible(), true);
  await page.evaluate(() => window.appBack());
  await page.locator('#people [data-person="خالد"]').click();
  assert.strictEqual(await page.locator('#tabs').isVisible(), false);
  assert.strictEqual(await page.locator('#tab-add').isVisible(), false);
  assert.strictEqual(await page.textContent('#chat-name'), 'خالد');
  assert.match(clean(await page.textContent('#chat-sub')), /7\.000/);
  assert.strictEqual(await page.locator('#acc-bar').isVisible(), true);
  await page.locator('#chat-back').click();
  await page.locator('#tabs [data-tab="projects"]').click();
  await page.locator('#tab-add').click();
  assert.strictEqual(await page.locator('#p-name').isVisible(), true);
  await page.locator('#tabs [data-tab="home"]').click();
  assert.strictEqual(await page.locator('#eye').isVisible(), true);
});

test('an old saved colour moves to the new green once, then the choice is kept', async (page) => {
  const color = () => page.evaluate(() => document.documentElement.getAttribute('data-color'));
  await page.evaluate((k) => localStorage.setItem(k + '-prefs', JSON.stringify({ color: 'gold' })), KEY);
  await page.reload();
  assert.strictEqual(await color(), null);
  await goMenu(page, 'settings');
  await page.locator('#colors input[value="gold"]').evaluate((i) => i.click());
  await page.reload();
  assert.strictEqual(await color(), 'gold');
});

test('Android bridge: export, contacts, WhatsApp go to the native app', async (page) => {
  await page.addInitScript(() => {
    window.calls = [];
    window.AndroidApp = new Proxy({}, { get: (t, name) => name === 'installUpdate' || name === 'setWidget' ? undefined : (...args) => (/^(autoBackup|canBio)/.test(name) ? '' : window.calls.push([name, ...args])) });
  });
  await page.reload();
  await setMonth(page, MONTH);
  await add(page, { person: 'سامي', amount: '10' });
  await page.click('#export-xlsx');
  await page.click('#export-json');
  await page.click('#f-pick');
  await page.evaluate(() => window.onContactPicked('ليلى', '0791234567'));
  assert.strictEqual(await page.inputValue('#f-person'), 'ليلى');
  await page.locator('#menu [data-go="home"]').evaluate((b) => b.click());
  await page.locator('#people [data-person="سامي"]').first().click();
  await page.click('#acc-wa');
  await page.fill('#wa-phone', '0781234567');
  await page.click('#wa-save');
  await page.click('#wa-chat');
  await page.click('#wa-pdf');
  const calls = await page.evaluate(() => window.calls);
  assert.deepStrictEqual(calls.map((c) => c[0]), ['exportFile', 'exportFile', 'pickContact', 'openChat', 'sendToWhatsApp']);
  assert.strictEqual(Buffer.from(calls[0][3], 'base64').toString('latin1', 0, 2), 'PK');
  assert.ok(Buffer.from(calls[1][3], 'base64').toString().includes('سامي'));
  assert.strictEqual(calls[3][1], '962781234567');
  assert.strictEqual(calls[4][4], '962781234567');
});

test('a client member: money received from them is not owed, toggle on the member page', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await newList(page, 'فيلا دابوق');
  await page.click('#list-add-person');
  await page.fill('#pd-name', 'أبو خالد');
  await page.check('#pd-client');
  await page.click('#person-form button[type=submit]');
  await page.click('#proj-people [data-member]');
  assert.equal(await page.isVisible('#agree-dialog'), false);
  assert.equal(await page.isChecked('#mb-client'), true);
  await page.click('#mb-actions [data-act=got]');
  await page.fill('#mv-amount', '15000');
  await page.click('#mv-save');
  assert.doesNotMatch(await page.innerText('#mb-balance'), /15,000/);
  await page.screenshot({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/member.png' : undefined });
  await page.click('#chat-back');
  assert.match(await page.innerText('#grp-owe'), /^0\.000$/);
  assert.match(await page.innerText('#cat-income'), /15,000/);
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/project.png' });
  await page.click('#proj-people [data-member]');
  await page.uncheck('#mb-client');
  await page.click('#chat-back');
  assert.match(await page.innerText('#grp-owe'), /15,000/);
});

test('all spec ids exist, RTL Arabic, CSP meta', async (page) => {
  const ids = ['month', 'sum-salary', 'sum-in', 'sum-out', 'sum-remaining', 'sum-iowe', 'sum-owed', 'salary-input',
    'salary-default', 'salary-save', 'entry-form', 'f-type', 'f-person', 'f-amount', 'f-date', 'f-note', 'f-submit',
    'f-cancel', 'form-error', 'people', 'entries', 'filter', 'export-json', 'export-pdf', 'export-xlsx', 'export-png', 'export-scope', 'import-file'];
  const missing = [];
  for (const id of ids) if ((await page.locator(`[id="${id}"]`).count()) !== 1) missing.push(id);
  assert.deepStrictEqual(missing, [], `missing/duplicated ids: ${missing.join(', ')}`);
  assert.strictEqual(await page.getAttribute('#month', 'type'), 'month');
  assert.strictEqual(await page.getAttribute('#f-amount', 'inputmode'), 'decimal');
  assert.strictEqual(await page.getAttribute('#f-amount', 'type'), 'text');
  assert.deepStrictEqual(await page.locator('#f-type option').evaluateAll((o) => o.map((x) => x.value).sort()), ['', 'in', 'out']);
  const list = await page.getAttribute('#f-person', 'list');
  assert.ok(list && (await page.locator(`datalist[id="${list}"]`).count()) === 1, '#f-person has no datalist');
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.body).direction), 'rtl');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy" i]').getAttribute('content', { timeout: 2000 });
  assert.ok(/default-src\s+'none'|default-src\s+'self'|connect-src\s+'none'/.test(csp), `weak CSP: ${csp}`);
});

test('mobile viewport has no horizontal scroll', async (page) => {
  await setMonth(page, MONTH);
  await page.setViewportSize({ width: 320, height: 640 });
  await add(page, { person: 'ا'.repeat(60), amount: '1000000000', note: 'n'.repeat(120) });
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(w <= 321, `page is ${w}px wide at 320px viewport`);
});

test('salary: onwards keeps earlier months, single month override', async (page) => {
  await setMonth(page, OTHER < MONTH ? OTHER : MONTH);
  await setMonth(page, '2026-03');
  await setSalary(page, '800', true);
  await setMonth(page, '2026-05');
  await expectSummary(page, { salary: '800.000' });
  await setSalary(page, '900', true);
  await setMonth(page, '2026-04');
  await expectSummary(page, { salary: '800.000' });
  await setSalary(page, '950.5', false);
  await expectSummary(page, { salary: '950.500' });
  await setMonth(page, '2026-03');
  await expectSummary(page, { salary: '800.000' });
  await setMonth(page, '2026-06');
  await expectSummary(page, { salary: '900.000' });
  await setSalary(page, 'abc', false);
  await expectSummary(page, { salary: '900.000' });
  const st = await stored(page);
  assert.deepStrictEqual(st.salaryFrom, { '2026-03': 800000, '2026-05': 900000 });
  assert.deepStrictEqual(st.salaries, { '2026-04': 950500 });
});

test('person tap shows only that person; spelling variants merge', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { person: 'علي', amount: '10' });
  await add(page, { person: 'أبو علي', amount: '999' });
  await add(page, { person: 'أحمد', amount: '100' });
  await add(page, { person: 'احمد', amount: '100', type: 'out' });
  assert.strictEqual(await page.locator('#people [data-person]').count(), 3);
  await (await personRow(page, 'علي')).click();
  assert.strictEqual(await rows(page).count(), 1);
  await page.click('#chat-back');
  assert.strictEqual(await rows(page).count(), 4);
});

test('date defaults inside the viewed month', async (page) => {
  await setMonth(page, '2026-02');
  assert.strictEqual(await page.inputValue('#f-date'), '2026-02-01');
});

test('comma decimal, and thousands separator asks first', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { person: 'ز', amount: '25,5' });
  assert.strictEqual((await stored(page)).entries[0].amount, 25500);
  page.confirmAnswer = false;
  await add(page, { person: 'ز', amount: '25,500' });
  page.confirmAnswer = true;
  assert.strictEqual(await entryCount(page), 1);
});

test('groups: filter, row plus, totals bar, ceiling warning, edit and delete', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { type: 'out', person: 'سناء', amount: '50' });
  await add(page, { type: 'in', person: 'وليد', amount: '20' });
  await tab(page, 'people');
  await page.click('#group-chips .add-group');
  await page.fill('#gd-name', 'عملاء');
  await page.getByRole('checkbox', { name: 'سناء' }).check();
  await page.click('#group-form button[type=submit]');
  assert.strictEqual(await page.locator('#people .person-row:visible').count(), 1);
  assert.match(await page.textContent('#people-bar'), /لي: 50\.000/);
  await page.click('#people [data-person="سناء"]');
  await page.click('#acc-more summary');
  await page.click('#acc-opts');
  await page.fill('#od-capout', '60');
  await page.click('#opts-form button[type=submit]');
  await page.click('#acc-gave');
  await page.fill('#mv-amount', '20');
  page.confirmAnswer = false;
  await debtSave(page, 'out');
  assert.strictEqual(await page.locator('#move-dialog[open]').count(), 1, 'refused ceiling must not save');
  page.confirmAnswer = true;
  await debtSave(page, 'out');
  await tab(page, 'people');
  assert.match(await page.textContent('#people [data-person="سناء"]'), /تجاوز السقف/);
  await openRows(page);
  await page.locator('#people .person-row[data-key="سناء"] .plus').click();
  assert.strictEqual(await page.inputValue('#q-person'), 'سناء');
  assert.strictEqual(await page.inputValue('#q-group'), 'عملاء');
  await page.click('#mv-close');
  await page.click('#group-edit');
  await page.click('#gd-delete');
  assert.strictEqual(await page.locator('#people .person-row:visible').count(), 2);
  assert.strictEqual(await page.locator('#group-chips button:not(.add-group)').count(), 0);
});

test('library: add an empty book, open it, debt goes inside, delete it', async (page) => {
  await setMonth(page, MONTH);
  await page.locator('#menu [data-go="library"]').evaluate((b) => b.click());
  assert.strictEqual(await page.locator('#shelves .shelf').count(), 4);
  await page.click('#book-add');
  await page.fill('#gd-name', 'أجور عمال');
  await page.click('#group-form button[type=submit]');
  assert.match(await page.textContent('#shelves .cover'), /أجور عمال.*فارغ/);
  await page.click('#shelves .cover');
  await tab(page, 'people').then(() => page.click('#tab-add'));
  assert.strictEqual(await page.inputValue('#q-group'), 'أجور عمال');
  await page.fill('#q-person', 'أبو بلال');
  await page.fill('#mv-amount', '30');
  await debtSave(page, 'out');
  await page.locator('#menu [data-go="library"]').evaluate((b) => b.click());
  assert.match(await page.textContent('#shelves .cover'), /حساب واحد.*لك 30\.000/);
  await page.click('#shelves .book-more');
  await page.click('#gd-delete');
  assert.match(await page.textContent('#shelves .cover'), /دفتر الديون/);
});

test('settings: profile, confirmation template and options apply', async (page) => {
  await setMonth(page, MONTH);
  await page.fill('#f-phone', '0791234567');
  await add(page, { person: 'سامي', amount: '25' });
  await page.locator('#menu [data-go="settings"]').evaluate((b) => b.click());
  await page.click('text=البيانات الشخصية');
  await page.fill('#pref-phone', '0780000000');
  await page.fill('#pref-confirm', 'السيد {الاسم}، رصيدك: {الرصيد}. {تلفوني}');
  await page.locator('#pref-confirm').blur();
  await page.click('text=خيارات أخرى');
  await page.uncheck('#set-transfer');
  await page.locator('#menu [data-go="people"]').evaluate((b) => b.click());
  await page.click('#people [data-person="سامي"]');
  const href = decodeURIComponent(await page.getAttribute('#acc-confirm', 'href'));
  assert.match(href, /السيد سامي، رصيدك: لك عندي 25\.000 دينار\. 0780000000/);
  assert.strictEqual(await page.locator('#acc-transfer').isVisible(), false);
  await page.click('#acc-gave');
  await page.fill('#mv-amount', '5');
  assert.strictEqual(await page.textContent('#q-words'), 'خمسة دنانير');
});

test('after recording a debt for a linked person, one tap sends the notice', async (page) => {
  await page.addInitScript(() => {
    window.calls = [];
    window.AndroidApp = new Proxy({}, { get: (t, name) => name === 'installUpdate' || name === 'setWidget' ? undefined : (...args) => (/^(autoBackup|canBio)/.test(name) ? '' : window.calls.push([name, ...args])) });
  });
  await page.reload();
  await setMonth(page, MONTH);
  await tab(page, 'people');
  await tab(page, 'people').then(() => page.click('#tab-add'));
  await page.fill('#q-person', 'سامي');
  await page.click('#q-pick');
  await page.evaluate(() => window.onContactPicked('سامي', '0791234567'));
  await page.fill('#mv-amount', '100');
  await debtSave(page, 'out');
  await page.click('#after-wa');
  const call = (await page.evaluate(() => window.calls)).pop();
  assert.strictEqual(call[0], 'openChat');
  assert.strictEqual(call[1], '962791234567');
  assert.match(call[3], /^عليك: 100\.000 دينار/);
  assert.match(call[3], /الرصيد الآن: عليك لي 100\.000/);
});

test('add in/out: summary, balances, month scoping, negative remaining', async (page) => {
  await setMonth(page, MONTH);
  await setSalary(page, '100', true);
  await add(page, { type: 'in', person: 'أحمد', amount: '250.250' });
  await add(page, { type: 'out', person: 'أحمد', amount: '50' });
  await add(page, { type: 'out', person: 'سامي', amount: '1,000' });
  await expectSummary(page, { salary: '100.000', in: '250.250', out: '1,050.000', remaining: '-699.750', iowe: '200.250', owed: '1,000.000' });
  await expectPerson(page, 'أحمد', '200.250', OWE);
  await expectPerson(page, 'سامي', '1,000.000', OWED);
  await add(page, { type: 'in', person: '  سامي  ', amount: '1000', date: `${OTHER}-02` });
  await setMonth(page, MONTH);
  await expectPerson(page, 'سامي', null, SETTLED);
  assert.strictEqual(await page.locator('#people [data-person]').count(), 2, 'name not normalized: duplicate person rows');
  await expectSummary(page, { in: '250.250', out: '1,050.000', iowe: '200.250', owed: '0.000' });
  await setMonth(page, OTHER);
  await expectSummary(page, { salary: '100.000', in: '1,000.000', out: '0.000', remaining: '1,100.000' });
  const names = await page.locator('datalist option').evaluateAll((o) => o.map((x) => x.value));
  assert.ok(names.includes('أحمد') && names.includes('سامي'), `datalist: ${names}`);
});

test('Arabic and Persian digits and separators', async (page) => {
  await setMonth(page, MONTH);
  await setSalary(page, '٧٥٠', true);
  await expectSummary(page, { salary: '750.000' });
  await add(page, { person: 'ليلى', amount: '١٬٢٣٤٫٥' });
  await add(page, { person: 'ليلى', amount: '۲۵.۱۲۵' });
  await expectSummary(page, { in: '1,259.625' });
  assert.deepStrictEqual((await stored(page)).entries.map((e) => e.amount).sort((a, b) => a - b), [25125, 1234500]);
});

test('invalid input is rejected with #form-error', async (page) => {
  await setMonth(page, MONTH);
  const bad = ['', '0', '-5', 'abc', '1.2345', '12,34.5', '1e3', '1000000000.001', 'Infinity'];
  for (const amount of bad) {
    await add(page, { person: 'ز', amount });
    assert.strictEqual(await entryCount(page), 0, `amount "${amount}" was accepted`);
    assert.ok((await text(page, '#form-error')).trim(), `no error message for amount "${amount}"`);
  }
  await add(page, { person: '   ', amount: '5' });
  assert.strictEqual(await entryCount(page), 0, 'blank person accepted');
  await add(page, { person: 'ز', amount: '5' });
  assert.strictEqual(await entryCount(page), 1, 'valid entry rejected after errors');
  assert.strictEqual((await text(page, '#form-error')).trim(), '', 'error not cleared after success');
});

test('edit updates in place; cancel discards', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { person: 'ندى', amount: '10', note: 'أصلي' });
  const id = await rows(page).first().getAttribute('data-id');
  await rows(page).first().locator('button.edit').click();
  assert.strictEqual(await page.inputValue('#f-person'), 'ندى');
  assert.strictEqual(await page.inputValue('#f-note'), 'أصلي');
  assert.strictEqual(await page.inputValue('#f-date'), `${MONTH}-10`);
  assert.strictEqual(await page.inputValue('#f-type'), 'in');
  // unchanged re-save must keep the amount (form must be prefilled with a parseable value)
  await page.click('#f-submit');
  assert.strictEqual((await stored(page)).entries[0].amount, 10000, 'unchanged re-save altered/rejected amount');
  await rows(page).first().locator('button.edit').click();
  await page.fill('#f-amount', '42.5');
  await page.selectOption('#f-type', 'out');
  await page.click('#f-submit');
  let s = await stored(page);
  assert.strictEqual(s.entries.length, 1, 'edit created a new entry');
  assert.strictEqual(s.entries[0].id, id);
  assert.strictEqual(s.entries[0].amount, 42500);
  await expectSummary(page, { out: '42.500', in: '0.000' });
  await rows(page).first().locator('button.edit').click();
  await page.fill('#f-amount', '999');
  await page.click('#f-cancel');
  assert.strictEqual(await page.inputValue('#f-person'), '', 'cancel did not reset form');
  assert.strictEqual((await stored(page)).entries[0].amount, 42500);
  await add(page, { person: 'جديد', amount: '1' });
  assert.strictEqual(await entryCount(page), 2, 'after cancel the form is still in edit mode');
});

test('delete requires confirm', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { person: 'رامي', amount: '5' });
  page.confirmAnswer = false;
  await rows(page).first().locator('button.del').click();
  assert.strictEqual(page.dialogs.filter((d) => d.type === 'confirm').length, 1, 'no confirm() on delete');
  assert.strictEqual(await entryCount(page), 1, 'deleted although confirm was dismissed');
  page.confirmAnswer = true;
  await rows(page).first().locator('button.del').click();
  assert.strictEqual(await entryCount(page), 0);
  assert.strictEqual(await rows(page).count(), 0);
  assert.strictEqual(await page.locator('#people [data-person]').count(), 0);
  await expectSummary(page, { in: '0.000', iowe: '0.000' });
});

test('deleting the entry being edited does not break submit', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { person: 'أ', amount: '5' });
  await rows(page).first().locator('button.edit').click();
  await rows(page).first().locator('button.del').click();
  await add(page, { person: 'ب', amount: '7' });
  const s = await stored(page);
  assert.deepStrictEqual(s.entries.map((e) => e.person), ['ب'], 'form stuck in edit mode of a deleted entry');
});

test('filter', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { person: 'خالد', amount: '1', note: 'إيجار' });
  await add(page, { person: 'منى', amount: '2', note: 'كهرباء' });
  await page.fill('#filter', 'خالد');
  assert.strictEqual(await visibleRows(page), 1);
  await page.fill('#filter', 'كهرباء');
  assert.strictEqual(await visibleRows(page), 1, 'filter does not search notes');
  await page.fill('#filter', 'لاشيء');
  assert.strictEqual(await visibleRows(page), 0);
  await page.fill('#filter', '');
  assert.strictEqual(await visibleRows(page), 2);
});

test('persistence after reload', async (page) => {
  await setMonth(page, MONTH);
  await setSalary(page, '600', true);
  await add(page, { person: 'هبة', amount: '33.333', note: 'ملاحظة' });
  const before = await stored(page);
  await page.reload();
  await setMonth(page, MONTH);
  assert.deepStrictEqual(await stored(page), before);
  await expectSummary(page, { salary: '600.000', in: '33.333', remaining: '633.333', iowe: '33.333' });
  assert.strictEqual(await rows(page).count(), 1);
});

test('export JSON, Excel, PDF and image', async (page) => {
  await setMonth(page, MONTH);
  await setSalary(page, '600', true);
  await add(page, { person: '=HYPERLINK("http://evil.example")', amount: '5', note: '+1+1' });
  await add(page, { person: '@cmd', amount: '6', note: '-2+3' });
  const json = await download(page, '#export-json');
  assert.ok(/\.json$/i.test(json.name), json.name);
  assert.deepStrictEqual(JSON.parse(json.body.replace(/^\uFEFF/, '')), await stored(page));
  for (const [sel, ext, magic] of [['#export-xlsx', 'xlsx', 'PK'], ['#export-pdf', 'pdf', '%PDF'], ['#export-png', 'png', '\ufffdPNG']]) {
    const f = await download(page, sel);
    assert.ok(f.name.endsWith('.' + ext), f.name);
    assert.ok(f.body.startsWith(magic), `${ext}: bad header`);
  }
});

test('import: round trip, confirm, dismiss keeps data', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { person: 'قديم', amount: '1' });
  const before = await stored(page);
  await importText(page, JSON.stringify(sampleState()), false);
  assert.ok(page.dialogs.some((d) => d.type === 'confirm'), 'no confirm() on import');
  assert.deepStrictEqual(await stored(page), before, 'dismissed import still replaced data');
  // same file again: the input must have been reset
  await importText(page, JSON.stringify(sampleState()), true);
  assert.deepStrictEqual(await stored(page), sampleState(), 'accepted import did not replace state');
  await expectSummary(page, { salary: '500.000', in: '25.000', iowe: '25.000' });
  const exported = await download(page, '#export-json');
  await rows(page).first().locator('button.del').click();
  await importText(page, exported.body, true);
  assert.deepStrictEqual(await stored(page), sampleState(), 'export -> import round trip differs');
});

test('import rejects invalid files and keeps data', async (page) => {
  await setMonth(page, MONTH);
  await add(page, { person: 'ثابت', amount: '1' });
  const before = await stored(page);
  const e = sampleState().entries[0];
  const bad = {
    'not json': '{oops', null: 'null', array: '[]', 'wrong version': JSON.stringify(sampleState({ version: 99 })),
    'entries not array': JSON.stringify(sampleState({ entries: {} })),
    'negative amount': JSON.stringify(sampleState({ entries: [{ ...e, amount: -1 }] })),
    'string amount': JSON.stringify(sampleState({ entries: [{ ...e, amount: '5' }] })),
    'fractional amount': JSON.stringify(sampleState({ entries: [{ ...e, amount: 1.5 }] })),
    'bad type': JSON.stringify(sampleState({ entries: [{ ...e, type: 'zzz' }] })),
    'bad date': JSON.stringify(sampleState({ entries: [{ ...e, date: '2026-13-45' }] })),
    'duplicate ids': JSON.stringify(sampleState({ entries: [e, e] })),
    'negative salary': JSON.stringify(sampleState({ salaryFrom: { '2026-01': -5 } })),
    'null entry': JSON.stringify(sampleState({ entries: [null] })),
  };
  const accepted = [];
  for (const [name, body] of Object.entries(bad)) {
    await importText(page, body, true);
    if (JSON.stringify(await stored(page)) !== JSON.stringify(before)) {
      accepted.push(name);
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(before)]);
      await page.reload();
    }
  }
  assert.deepStrictEqual(accepted, [], `invalid imports accepted: ${accepted.join(', ')}`);
});

for (const [label, raw] of [['unparseable', '{{{not json \u0001 SENTINEL'], ['wrong shape', '{"version":1,"entries":"SENTINEL"}']]) {
  test(`corrupted storage (${label}) is preserved and reported`, async (page) => {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, raw]);
    page.dialogs.length = 0;
    await page.reload();
    const kept = () => page.evaluate((v) => Object.keys(localStorage).some((k) => localStorage.getItem(k) === v), raw);
    assert.ok(await kept(), 'corrupted data wiped on load');
    const body = await page.locator('body').innerText();
    assert.ok(/تالف|تلف|تعذ|معطوب/.test(body) || page.dialogs.some((d) => /تالف|تلف|تعذ|معطوب/.test(d.message)), 'no warning shown to the user');
    await setMonth(page, MONTH);
    await add(page, { person: 'بعد', amount: '1' });
    await setSalary(page, '5', true);
    assert.ok(await kept(), 'corrupted data lost after adding an entry / setting salary (no backup copy)');
    await page.reload();
    assert.ok(await kept(), 'corrupted data lost after second reload');
  });
}

test('XSS in names/notes (typed and imported)', async (page) => {
  await setMonth(page, MONTH);
  const payloads = ['<img src=x onerror="window.__xss=1">', '"><svg onload="window.__xss=2">', '<b class="pwn">b</b>'];
  const check = async (when) => {
    assert.strictEqual(await page.evaluate(() => window.__xss), undefined, `script ran (${when})`);
    assert.strictEqual(await page.locator('img[src="x"], svg[onload], .pwn').count(), 0, `markup injected (${when})`);
    assert.ok((await page.locator('#entries').textContent()).includes(payloads[0]), `payload not shown as text (${when})`);
  };
  for (const p of payloads) await add(page, { person: p, amount: '1', note: p });
  await page.fill('#filter', '<img');
  await page.fill('#filter', '');
  await rows(page).first().locator('button.edit').click();
  await page.click('#f-cancel');
  await check('typed');
  await page.reload();
  await setMonth(page, MONTH);
  await check('after reload');
  await importText(page, JSON.stringify(sampleState({ entries: payloads.map((p, i) => ({ id: 'a' + i, type: 'in', person: p, amount: 1000, date: `${MONTH}-01`, note: p })) })));
  await check('imported');
});

test('prototype-like person names', async (page) => {
  await setMonth(page, MONTH);
  for (const p of ['__proto__', 'constructor', 'toString']) await add(page, { person: p, amount: '1' });
  assert.strictEqual(await page.locator('#people [data-person]').count(), 3);
  await expectSummary(page, { iowe: '3.000' });
});

test('CSP blocks outbound connections', async (page) => {
  const blocked = await page.evaluate(async () => {
    const seen = [];
    document.addEventListener('securitypolicyviolation', (e) => seen.push(e.effectiveDirective));
    try { await fetch('https://example.invalid/leak'); } catch (_) { /* expected */ }
    new Image().src = 'https://example.invalid/leak.png';
    await new Promise((r) => setTimeout(r, 300));
    return seen;
  });
  page.external.length = 0; // deliberate probes above
  assert.ok(blocked.includes('connect-src'), `fetch not blocked by CSP (${blocked})`);
  assert.ok(blocked.includes('img-src'), `remote image not blocked by CSP (${blocked})`);
});

// ---------- contacts + WhatsApp ----------
const waBtn = (page, name) => page.locator('#people .person-row').filter({ has: page.locator(`[data-person="${name}"]`) }).locator('button.wa');
// «ذكّره» و«سجّل قبض» يظهران بعد الضغط على سهم السطر
const openRows = (page) => page.locator('#people .person-row .arrow[aria-expanded="false"]').evaluateAll((all) => all.forEach((b) => b.click()));
const contactsOf = async (page) => Object.values((await stored(page)).contacts || {});
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const vcf = (body) => ({ name: 'c.vcf', mimeType: 'text/vcard', buffer: Buffer.from(body, 'utf8') });
const card = (name, ...tels) => ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + name, ...tels.map((t) => 'TEL:' + t), 'END:VCARD'].join('\r\n') + '\r\n';
// يمنع فتح واتساب فعلياً ويسجل الروابط، ويلتقط النصوص المرسومة على الصورة
async function spy(page) {
  await page.evaluate(() => {
    window.opened = []; window.drawn = [];
    document.querySelector('#wa-chat').addEventListener('click', (e) => { window.opened.push(e.currentTarget.href); e.preventDefault(); });
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.drawn.push(t); return fill.call(this, t, ...a); };
    Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
  });
}
async function privacyWorld(page) {
  await setMonth(page, MONTH);
  await setSalary(page, '777', true);
  await add(page, { person: 'أحمد', amount: '100', note: 'سر سامي' });
  await add(page, { person: 'أحمد', amount: '40', type: 'out' });
  await add(page, { person: 'سامي', amount: '555' });
}

test('form: phone is validated, linked, and included in backup/import', async (page) => {
  await setMonth(page, MONTH);
  await page.fill('#f-phone', '12345');
  await add(page, { person: 'أحمد', amount: '10' });
  assert.match(await text(page, '#form-error'), /رقم الهاتف/);
  assert.strictEqual(await entryCount(page), 0);
  await page.fill('#f-phone', '٠٧٩ ١٢٣ ٤٥٦٧');
  assert.match(await text(page, '#f-phone-preview'), /\+962791234567/);
  await page.click('#f-submit');
  assert.deepStrictEqual(await contactsOf(page), [{ name: 'أحمد', phone: '962791234567', app: 'wa' }]);
  const backup = await download(page, '#export-json');
  assert.strictEqual(Object.values(JSON.parse(backup.body).contacts)[0].phone, '962791234567');
  await importText(page, JSON.stringify(sampleState()));
  assert.ok(page.dialogs.some((d) => /أرقام واتساب المربوطة/.test(d.message)), 'no warning about losing numbers');
  assert.deepStrictEqual(await contactsOf(page), []);
  await importText(page, backup.body);
  assert.strictEqual((await contactsOf(page))[0].phone, '962791234567');
  await page.reload();
  assert.strictEqual((await contactsOf(page)).length, 1);
});

test('WhatsApp dialog: link, app choice, wa.me link with balance, unlink', async (page) => {
  await privacyWorld(page);
  await openRows(page);
  await waBtn(page, 'أحمد').click();
  assert.strictEqual(await page.getAttribute('#wa-chat', 'href'), null);
  await page.fill('#wa-phone', '0751234567');
  await page.click('#wa-save');
  assert.match(await text(page, '#wa-msg'), /غير صحيح/);
  await page.fill('#wa-phone', '00962 78 111 2222');
  await page.selectOption('#wa-app', 'wab');
  await page.click('#wa-save');
  assert.deepStrictEqual(await contactsOf(page), [{ name: 'أحمد', phone: '962781112222', app: 'wab' }]);
  const href = await page.getAttribute('#wa-chat', 'href');
  assert.ok(href.startsWith('https://wa.me/962781112222?text='), href);
  const msg = clean(decodeURIComponent(href.split('text=')[1]));
  assert.ok(msg.includes('لك عندي 60.000 دينار'), msg);
  for (const leak of ['سامي', '555', '777', '962']) assert.ok(!msg.includes(leak), `${leak} in ${msg}`);
  assert.match(await text(page, '#wa-app-hint'), /لا يسمح/);
  await page.selectOption('#wa-app', 'wa');
  assert.strictEqual((await contactsOf(page))[0].app, 'wa');
  await page.click('#wa-unlink');
  assert.deepStrictEqual(await contactsOf(page), []);
  assert.strictEqual(await page.getAttribute('#wa-chat', 'href'), null);
});

test('statement files hold only that person; no share API -> download and open chat', async (page) => {
  await privacyWorld(page);
  await openRows(page);
  await waBtn(page, 'أحمد').click();
  await page.fill('#wa-phone', '0791234567');
  await page.click('#wa-save');
  await spy(page);
  const png = await download(page, '#wa-png');
  assert.match(png.name, /^kashf-أحمد-\d{4}-\d\d-\d\d-\d{6}\.png$/);
  const drawn = clean((await page.evaluate(() => window.drawn)).join('|'));
  assert.ok(drawn.includes('لك عندي 60.000 دينار') && drawn.includes('أحمد'), drawn);
  for (const leak of ['سامي', '555', '777', 'الراتب', '962']) assert.ok(!drawn.includes(leak), `${leak} in image: ${drawn}`);
  const pdf = await download(page, '#wa-pdf');
  assert.ok(pdf.body.startsWith('%PDF'));
  const xlsx = await download(page, '#wa-xlsx');
  const sheets = xlsx.body.match(/<sheetData>.*?<\/sheetData>/g);
  assert.strictEqual(sheets.length, 1);
  for (const leak of ['سامي', '555', '777', 'الراتب', '791234567']) assert.ok(!sheets[0].includes(leak), `${leak} in xlsx`);
  assert.strictEqual((await page.evaluate(() => window.opened)).length, 3);
  await page.check('#wa-notes');
  assert.ok((await download(page, '#wa-xlsx')).body.includes('سر سامي'));
});

test('share API is used with the file; cancel does not download', async (page) => {
  await privacyWorld(page);
  await openRows(page);
  await waBtn(page, 'أحمد').click();
  await page.evaluate(() => {
    window.shared = [];
    navigator.canShare = () => true;
    navigator.share = (d) => { window.shared.push(d.files[0].name + ' ' + d.files[0].type); return Promise.reject(new DOMException('x', 'AbortError')); };
  });
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.click('#wa-pdf');
  await page.waitForTimeout(300);
  const shared = await page.evaluate(() => window.shared);
  assert.ok(/^kashf-.*\.pdf application\/pdf$/.test(shared[0]), String(shared));
  assert.strictEqual(downloads, 0);
});

test('.vcf import: chooser, hostile names stay text, name/phone filled', async (page) => {
  await setMonth(page, MONTH);
  await page.setInputFiles('#f-vcf', vcf(card('<img src=x onerror="window.__xss=1">', '0770000000') + card('أبو سامي', '0781111111', '0782222222')));
  // قراءة الملف غير متزامنة: ننتظر النافذة قبل العد
  await page.locator('#pick-list button').first().waitFor();
  assert.strictEqual(await page.locator('#pick-list button').count(), 3);
  assert.strictEqual(await page.locator('#pick-list img').count(), 0);
  await page.fill('#pick-filter', 'ابو سامي');
  await page.locator('#pick-list button').nth(1).click();
  assert.strictEqual(await page.inputValue('#f-person'), 'أبو سامي');
  assert.strictEqual(await page.inputValue('#f-phone'), '+962782222222');
  await page.selectOption('#f-type', 'in');
  await page.fill('#f-amount', '5');
  await page.click('#f-submit');
  assert.strictEqual((await contactsOf(page))[0].phone, '962782222222');
  // من نافذة واتساب: يعبئ الرقم فقط ولا يربط قبل التأكيد
  await openRows(page);
  await waBtn(page, 'أبو سامي').click();
  await page.setInputFiles('#wa-vcf', vcf(card('شخص', '0793333333')));
  await page.waitForFunction(() => document.querySelector('#wa-phone').value === '+962793333333');
  assert.strictEqual((await contactsOf(page))[0].phone, '962782222222');
  assert.strictEqual(await page.evaluate(() => window.__xss), undefined);
});

test('picked number is not silently linked to a different typed name', async (page) => {
  await setMonth(page, MONTH);
  await page.setInputFiles('#f-vcf', vcf(card('علي', '0791234567')));
  await page.waitForFunction(() => document.querySelector('#f-person').value === 'علي');
  page.confirmAnswer = false;
  await add(page, { person: 'سامي', amount: '5' });
  page.confirmAnswer = true;
  assert.ok(page.dialogs.some((d) => /من جهة اتصال/.test(d.message)));
  assert.strictEqual(await entryCount(page), 1);
  assert.deepStrictEqual(await contactsOf(page), []);
});

test('renaming the only entry asks before moving the number', async (page) => {
  await setMonth(page, MONTH);
  await page.fill('#f-phone', '0791234567');
  await add(page, { person: 'احمد الخطيب', amount: '5' });
  await rows(page).first().locator('button.edit').click();
  await page.fill('#f-person', 'أبو محمد');
  await page.click('#f-submit');
  assert.deepStrictEqual((await contactsOf(page)).map((c) => c.name), ['أبو محمد']);
});

test('contact picker API (Android) and intent link for WhatsApp Business', async (page) => {
  await page.context().addInitScript((ua) => {
    Object.defineProperty(navigator, 'userAgent', { value: ua });
    Object.defineProperty(navigator, 'contacts', { value: { select: async () => [{ name: ['ليلى'], tel: ['079 555 6666'] }] } });
  }, UA_ANDROID);
  await page.reload();
  await setMonth(page, MONTH);
  await page.click('#f-pick');
  await page.waitForFunction(() => document.querySelector('#f-phone').value === '+962795556666');
  await add(page, { person: 'ليلى', amount: '9' });
  await openRows(page);
  await waBtn(page, 'ليلى').click();
  await page.selectOption('#wa-app', 'wab');
  const href = await page.getAttribute('#wa-chat', 'href');
  assert.ok(href.startsWith('intent://send/?phone=962795556666&text='), href);
  assert.ok(href.endsWith('#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end'), href);
});

test('without the picker API the button is hidden; dialog fits 320px', async (page) => {
  assert.strictEqual(await page.locator('#f-pick').isVisible(), false);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.fill('#f-phone', '0791234567');
  await add(page, { person: 'ا'.repeat(80), amount: '1000000000' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 321);
  await openRows(page);
  await page.locator('button.wa').click();
  const over = await page.locator('#wa-dialog').evaluate((d) => d.scrollWidth - d.clientWidth);
  assert.ok(over <= 1, `dialog overflows by ${over}px`);
});

test('debt screen: a contact picked from the phone is linked to WhatsApp on save', async (page) => {
  await androidBridge(page);
  await setMonth(page, MONTH);
  await newMove(page);
  await page.getByRole('button', { name: 'دين', exact: true }).click();
  await page.click('#q-pick');
  await page.evaluate(() => window.onContactPicked('خالد العمري', '079 111 2222'));
  assert.strictEqual(await page.inputValue('#q-person'), 'خالد العمري');
  assert.match(await text(page, '#q-linked'), /962791112222/);
  await page.fill('#mv-amount', '15');
  await debtSave(page, 'in');
  assert.deepStrictEqual(await contactsOf(page), [{ name: 'خالد العمري', phone: '962791112222', app: 'wa' }]);
});

test('«ذكّره» sends on WhatsApp at once; without a number it asks the phone contacts first', async (page) => {
  await androidBridge(page);
  await setMonth(page, MONTH);
  await add(page, { person: 'سامي', amount: '10' });
  await page.locator('#menu [data-go="home"]').evaluate((b) => b.click());
  await tab(page, 'people');
  await openRows(page);
  await page.locator('#people button.wa').click();
  await page.evaluate(() => window.onContactPicked('سامي', '0781234567'));
  await openRows(page);
  await page.locator('#people button.wa').click();
  const calls = await page.evaluate(() => window.calls.filter((c) => c[0] !== 'setSecure' && c[0] !== 'setColor'));
  assert.deepStrictEqual(calls.map((c) => c[0]), ['pickContact', 'openChat', 'openChat']);
  assert.deepStrictEqual(calls[1].slice(1, 3), ['962781234567', 'wa']);
  assert.ok(calls[1][3].includes('سامي'), calls[1][3]);
  assert.strictEqual(await page.locator('#wa-dialog').evaluate((d) => d.open), false);
  assert.strictEqual((await contactsOf(page))[0].phone, '962781234567');
});

// ---------- security fixes ----------
// يسجل نداءات الجسر كأنه تطبيق أندرويد
async function androidBridge(page) {
  await page.addInitScript(() => {
    window.calls = [];
    window.AndroidApp = new Proxy({}, { get: (t, name) => name === 'installUpdate' || name === 'setWidget' ? undefined : (...args) => (/^(autoBackup|canBio)/.test(name) ? '' : window.calls.push([name, ...args])) });
  });
  await page.reload();
}
const linkedState = (extra = {}) => sampleState({
  entries: [{ id: 'k1', type: 'in', person: 'خالد', amount: 7000, date: `${MONTH}-05`, note: '' }],
  contacts: { 'خالد': { name: 'خالد', phone: '962791111111', app: 'wa' } }, ...extra,
});
async function load(page, state) {
  await page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, JSON.stringify(state)]);
  await page.reload();
  await setMonth(page, MONTH);
}
const openWa = async (page, name) => {
  // النافذة تُفتح من صفحة الحساب؛ «ذكّره» على أندرويد يرسل مباشرة
  await page.locator('#menu [data-go="home"]').evaluate((b) => b.click());
  await tab(page, 'people');
  await page.locator(`#people [data-person="${name}"]`).click();
  await page.click('#acc-wa');
};

test('statement file names carry the person (filesystem-safe) and the time', async (page) => {
  await androidBridge(page);
  await setMonth(page, MONTH);
  for (const p of ['أحمد علي', '../a/b:c*?<>|\u202e', '***']) await add(page, { person: p, amount: '1' });
  for (const p of ['أحمد علي', '../a/b:c*?<>|', '***']) {
    await openWa(page, p);
    await page.click('#wa-pdf');
    await page.click('#wa-close');
  }
  const names = (await page.evaluate(() => window.calls)).map((c) => c[1]);
  const stamp = '\\d{4}-\\d\\d-\\d\\d-\\d{6}\\.pdf$';
  assert.match(names[0], new RegExp('^kashf-أحمد-علي-' + stamp));
  assert.match(names[1], new RegExp('^kashf-a-b-c-' + stamp));
  assert.match(names[2], new RegExp('^kashf-' + stamp));
});

test('startEdit clears a phone typed or picked for someone else', async (page) => {
  await load(page, linkedState({ contacts: {} }));
  await page.setInputFiles('#f-vcf', vcf(card('سامي', '0793333333')));
  await page.waitForFunction(() => document.querySelector('#f-phone').value !== '');
  await rows(page).first().locator('button.edit').click();
  assert.strictEqual(await page.inputValue('#f-phone'), '');
  assert.strictEqual(await text(page, '#f-phone-preview'), '');
  await page.click('#f-submit');
  assert.deepStrictEqual(await contactsOf(page), []);
});

test('an unsaved number in the WhatsApp dialog blocks files and chat', async (page) => {
  await androidBridge(page);
  await load(page, linkedState());
  await openWa(page, 'خالد');
  for (const typed of ['0792222222', '079', '']) {
    await page.fill('#wa-phone', typed);
    assert.strictEqual(await page.getAttribute('#wa-chat', 'href'), null, 'href with "' + typed + '"');
    await page.locator('#wa-chat').click();
    assert.match(await text(page, '#wa-msg'), /ربط/);
    for (const id of ['#wa-pdf', '#wa-png', '#wa-xlsx']) await page.click(id);
    assert.match(await text(page, '#wa-send-msg'), /ربط/);
  }
  assert.deepStrictEqual(await page.evaluate(() => window.calls), []);
  await page.fill('#wa-phone', '0791111111'); // الرقم المحفوظ بصيغة أخرى
  await page.click('#wa-pdf');
  await page.fill('#wa-phone', '0792222222');
  await page.click('#wa-save');
  await page.click('#wa-chat');
  await page.click('#wa-pdf');
  const calls = await page.evaluate(() => window.calls);
  assert.deepStrictEqual(calls.map((c) => [c[0], c[0] === 'openChat' ? c[1] : c[4]]),
    [['sendToWhatsApp', '962791111111'], ['openChat', '962792222222'], ['sendToWhatsApp', '962792222222']]);
});

test('dialog asks before replacing a number or linking another person\'s contact', async (page) => {
  await load(page, linkedState());
  await openWa(page, 'خالد');
  await page.setInputFiles('#wa-vcf', vcf(card('سامي', '0793333333')));
  await page.waitForFunction(() => document.querySelector('#wa-phone').value === '+962793333333');
  page.confirmAnswer = false;
  await page.click('#wa-save');
  assert.ok(page.dialogs.some((d) => /من جهة اتصال «سامي»/.test(d.message)), 'no other-contact confirm');
  assert.strictEqual((await contactsOf(page))[0].phone, '962791111111');
  page.dialogs.length = 0;
  await page.fill('#wa-phone', '0794444444');
  await page.click('#wa-save');
  assert.strictEqual(page.dialogs.length, 1);
  assert.match(page.dialogs[0].message, /962791111111[\s\S]*962794444444/);
  assert.strictEqual((await contactsOf(page))[0].phone, '962791111111');
  page.confirmAnswer = true;
  await page.click('#wa-save');
  assert.strictEqual((await contactsOf(page))[0].phone, '962794444444');
  // أول ربط لرقم مكتوب باليد لا يحتاج تأكيداً
  await page.click('#wa-unlink');
  page.dialogs.length = 0;
  await page.fill('#wa-phone', '0795555555');
  await page.click('#wa-save');
  assert.strictEqual(page.dialogs.length, 0);
});

test('restore lists changed and new WhatsApp numbers before replacing', async (page) => {
  await load(page, linkedState());
  const evil = linkedState({ contacts: {
    'خالد': { name: 'خالد', phone: '962794444444', app: 'wa' },
    'سامي': { name: 'سامي', phone: '962795555555', app: 'wa' },
  } });
  await importText(page, JSON.stringify(evil), false);
  const msg = clean(page.dialogs[0].message);
  assert.match(msg, /خالد: على جهازك \+962791111111، وبالملف \+962794444444/);
  assert.match(msg, /سامي: رقم جديد \+962795555555/);
  assert.strictEqual((await contactsOf(page))[0].phone, '962791111111');
});

test('a linked number shows under the name; deleting the last entry offers to unlink', async (page) => {
  const two = linkedState();
  two.entries.push({ ...two.entries[0], id: 'k2' });
  await load(page, two);
  await page.fill('#f-person', 'خالد');
  assert.match(await text(page, '#f-balance'), /\+962791111111/);
  await rows(page).first().locator('button.del').click();
  assert.strictEqual(page.dialogs.length, 1, 'offered to unlink while entries remain');
  // يرفض الفك: يبقى الرقم ظاهراً عند كتابة الاسم
  page.removeAllListeners('dialog');
  const seen = [];
  const answers = [true, false];
  page.on('dialog', (d) => { seen.push(d.message()); return answers.shift() ? d.accept() : d.dismiss(); });
  await rows(page).first().locator('button.del').click();
  assert.match(seen[1], /962791111111/);
  assert.strictEqual(await entryCount(page), 0);
  assert.strictEqual((await contactsOf(page)).length, 1);
  await page.fill('#f-person', 'خالد');
  assert.match(await text(page, '#f-balance'), /\+962791111111/);
  await load(page, linkedState());
  answers.push(true, true);
  await rows(page).first().locator('button.del').click();
  assert.deepStrictEqual(await contactsOf(page), []);
});

test('Android back closes the contact picker before the WhatsApp dialog', async (page) => {
  await load(page, linkedState());
  await openWa(page, 'خالد');
  await page.setInputFiles('#wa-vcf', vcf(card('x', '0793333333') + card('y', '0794444444')));
  await page.locator('#pick-list button').first().waitFor();
  const open = () => page.evaluate(() => ['wa', 'pick'].map((n) => document.querySelector(`#${n}-dialog`).open));
  await page.evaluate(() => window.appBack());
  assert.deepStrictEqual(await open(), [true, false]);
  await page.evaluate(() => window.appBack());
  assert.deepStrictEqual(await open(), [false, false]);
});

test('backup date is recorded when the save finishes after a page reload', async (page) => {
  await androidBridge(page);
  await setMonth(page, MONTH);
  await add(page, { person: 'سامي', amount: '1' });
  await page.click('#export-json');
  await page.reload();
  await page.evaluate(() => window.onExported());
  assert.match(await text(page, '#last-backup'), /آخر نسخة احتياطية: \d{4}-/);
  // تقرير بعد نسخة لم تتأكد لا يُحسب نسخة
  await page.evaluate(() => localStorage.removeItem('debts-ledger-v1-last-backup'));
  await page.click('#export-json');
  await page.click('#export-xlsx');
  await page.evaluate(() => window.onExported());
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('debts-ledger-v1-last-backup')), null);
});

test('leaving an edit cancels it, back does not quit the app', async (page) => {
  await add(page, { person: 'خالد', amount: '5' });
  await page.click('#menu-btn');
  await page.click('#menu [data-go="entries"]');
  await page.click('#entries button.edit');
  assert.strictEqual(await page.evaluate(() => window.appBack()), true);
  assert.strictEqual(await page.locator('#entries').isVisible(), true);
  await page.click('#entries button.edit');
  await page.click('#menu-btn');
  await page.click('#menu [data-go="home"]');
  await page.click('#menu-btn');
  await page.click('#menu [data-go="home"]');
  assert.strictEqual(await page.locator('#f-cancel').isVisible(), false);
  assert.strictEqual(await page.inputValue('#f-person'), '');
});

test('a different spelling of an existing name asks before merging', async (page) => {
  await add(page, { person: 'منى', amount: '5' });
  page.confirmAnswer = false;
  await add(page, { person: 'مني', amount: '7' });
  assert.strictEqual((await stored(page)).entries.length, 1);
  page.confirmAnswer = true;
});

test('typed phones: internal zero after a foreign code is rejected, dashes and slashes accepted', async (page) => {
  const r = await page.evaluate(() => ['+966 050 123 4567', '+962 079 123 4567', '079/123-4567', '079\u2011123\u20114567'].map((s) => window.Ledger.inputPhone(s)));
  assert.deepStrictEqual(r, [null, '962791234567', '962791234567', '962791234567']);
});

test('search shows results in pages', async (page) => {
  await page.evaluate(() => {
    const entries = [];
    for (let i = 0; i < 250; i++) entries.push({ id: 'id' + i, type: 'in', person: 'محمد', amount: 1000, date: '2026-01-01', note: '' });
    localStorage.setItem('debts-ledger-v1', JSON.stringify({ version: 1, salaryFrom: {}, salaries: {}, entries }));
  });
  await page.reload();
  await page.click('#menu-btn');
  await page.click('#menu [data-go="entries"]');
  await page.fill('#filter', 'محمد');
  assert.strictEqual(await page.locator('#entries .entry').count(), 100);
  await page.click('#entries .more');
  assert.strictEqual(await page.locator('#entries .entry').count(), 200);
});

// ---------- Wallet ----------
const key = async (page, keys) => { for (const k of keys) await page.locator(`#keypad [data-k="${k}"]`).click(); };

test('add screen: keypad, a typed category and type, a new project, then the project page', async (page) => {
  await newMove(page);
  assert.strictEqual(await page.locator('#move-dialog').isVisible(), true);
  await key(page, ['1', '4', '6', 'del', '5']);
  assert.strictEqual(await page.inputValue('#mv-amount'), '145');
  assert.strictEqual(await page.locator('#mv-sugg button').count(), 0, 'ready-made categories offered');
  await page.locator('#mv-cat').fill('دهان');
  assert.match(await text(page, '#mv-sugg'), /إنشاء «دهان»/);
  await page.locator('#mv-types button', { hasText: 'اكتب نوع' }).click();
  await page.locator('#mv-type').fill('مواد');
  await page.locator('#mv-projs button', { hasText: '+ مشروع' }).click();
  await page.locator('#mv-new').fill('مدرسة الزرقاء');
  await page.locator('#mv-new-add').click();
  await page.locator('#mv-save').click();
  assert.strictEqual(await page.locator('#move-dialog').isVisible(), false);
  let s = await stored(page);
  assert.strictEqual(s.version, 5);
  const [project, paint] = [s.cats.find((c) => c.group === 'project'), s.cats.find((c) => c.name === 'دهان')];
  assert.strictEqual(paint.group, 'مواد');
  assert.deepStrictEqual([s.moves[0].amount, s.moves[0].cat, s.moves[0].proj], [145000, paint.id, project.id]);

  await goMenu(page, 'projects');
  await page.locator('#proj-list .proj', { hasText: 'مدرسة' }).click();
  await expectAmount(page, '#cat-expense', '145.000');
  assert.match(await text(page, '#proj-types'), /مواد/);
  await page.locator('details:has(#e-save) summary').click();
  await page.fill('#e-contract', '1000');
  await page.fill('#e-budget', '150');
  await page.click('#e-save');
  await expectAmount(page, '#proj-expected', '850.000');
  assert.match(await text(page, '#cat-budget-text'), /قاربت الميزانية/);
  // قبض دفعة: بدون فئة، فالمشروع هو الفئة
  await page.locator('#cat-add-income').click();
  await key(page, ['5', '0', '0']);
  await page.locator('#mv-save').click();
  await expectAmount(page, '#cat-income', '500.000');
  await expectAmount(page, '#cat-net', '355.000');
  s = await stored(page);
  assert.deepStrictEqual([s.moves[1].cat, s.moves[1].proj], [project.id, undefined]);
  assert.strictEqual(await page.locator('#cat-moves .move').count(), 2);
  // حذف المشروع لا يحذف الحركات
  await page.click('#e-delete');
  s = await stored(page);
  assert.strictEqual(s.moves.length, 2);
  assert.ok(s.moves.every((m) => m.proj === undefined));
  assert.strictEqual(await page.locator('#proj-list').isVisible(), true);
});

test('editing an old move on a project keeps the old data format', async (page) => {
  await load(page, { version: 4, salaryFrom: {}, salaries: {}, entries: [],
    cats: [{ id: 'p1', name: 'بيت', group: 'project' }],
    moves: [{ id: 'm1', kind: 'expense', amount: 5000, date: `${MONTH}-03`, note: 'قديم', cat: 'p1' }] });
  await page.locator('#w-recent .move').click();
  assert.strictEqual(await page.inputValue('#mv-cat'), '');
  assert.strictEqual(await page.locator('#mv-projs [aria-pressed="true"]').textContent(), 'بيت');
  await page.locator('#mv-save').click();
  const s = await stored(page);
  assert.strictEqual(s.version, 4);
  assert.strictEqual(s.moves[0].cat, 'p1');
});

test('people page: totals, filters, collect / pay buttons open the debt screen', async (page) => {
  await load(page, { version: 1, salaryFrom: {}, salaries: {}, entries: [
    { id: 'a', type: 'out', person: 'سامر', amount: 300000, date: `${MONTH}-01`, note: '' },
    { id: 'b', type: 'in', person: 'محل', amount: 100000, date: `${MONTH}-02`, note: '' }] });
  await tab(page, 'people');
  await expectAmount(page, '#sum-owed', '300.000');
  await expectAmount(page, '#sum-iowe', '100.000');
  await page.locator('#people-filter [data-f="iowe"]').click();
  assert.strictEqual(await page.locator('#people .person-row:visible').count(), 1);
  await page.locator('#people-filter [data-f="all"]').click();
  await openRows(page);
  await page.getByRole('button', { name: 'سجّل قبض سامر' }).click();
  assert.strictEqual(await page.inputValue('#q-person'), 'سامر');
  assert.strictEqual(await page.getAttribute('#q-in', 'aria-pressed'), 'true');
  await page.locator('#q-calc-toggle').click();
  await key(page, ['5', '0']);
  await page.locator('[data-op="+"]').click();
  await key(page, ['5', '0']);
  await page.locator('#q-save').click();
  const s = await stored(page);
  assert.deepStrictEqual([s.entries[2].type, s.entries[2].person, s.entries[2].amount], ['in', 'سامر', 100000]);
  assert.strictEqual(s.version, 1);
  assert.strictEqual(await page.locator('#entries').isVisible(), true);
});

test('available to spend holds back the recurring payments of the month', async (page) => {
  await page.clock.setFixedTime(new Date('2026-12-21T10:00:00'));
  await load(page, { version: 3, salaryFrom: { '2026-01': 1000000 }, salaries: {}, entries: [],
    recurring: [{ id: 'r', type: 'out', person: 'أجار', amount: 200000, freq: 'month', start: '2026-12-28', next: '2026-12-28', note: '' }] });
  await setMonth(page, '2026-12');
  await expectAmount(page, '#sum-remaining', '800.000');
  assert.match(await text(page, '#main-hint'), /محجوز للمتكررة 200\.000/);
  assert.match(await text(page, '#hero-day'), /72\.727/);
  assert.match(await text(page, '#due-list'), /أجار/);
});

test('optional widgets are off until turned on, and the screens fit 360px', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  assert.strictEqual(await page.locator('[data-widget="quick"]').isVisible(), false);
  await page.click('#menu-btn');
  await page.click('#menu [data-go="settings"]');
  await page.locator('#widgets-box summary').click();
  await page.getByRole('checkbox', { name: 'أزرار الإضافة السريعة' }).check();
  await tab(page, 'home');
  assert.strictEqual(await page.locator('[data-widget="quick"]').isVisible(), true);
  for (const tab of ['home', 'projects', 'people', 'reports', 'entries', 'settings']) {
    await goMenu(page, tab);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 360, tab);
  }
  await goMenu(page, 'home');
  await newMove(page);
  assert.strictEqual(await page.locator('#move-dialog').evaluate((d) => d.scrollWidth <= d.clientWidth), true);
  const save = await page.locator('#mv-save').boundingBox();
  assert.ok(save.y + save.height <= 740, 'save button below the screen');
});

test('customize screen: hidden on the web; on Android picks icon, color and name, and asks first', async (page) => {
  await page.click('#menu-btn');
  await page.click('#menu [data-go="settings"]');
  assert.strictEqual(await page.locator('#custom-row').isVisible(), false);
  await page.addInitScript(() => {
    window.calls = [];
    window.state = { icon: 'safi', color: 'blue', name: '' };
    window.AndroidApp = {
      getDisguise: () => JSON.stringify(window.state),
      setDisguise: (icon, color, name) => { window.state = { icon, color, name }; window.calls.push([icon, color, name]); },
      pinShortcut: () => window.calls.push('pin'), canAddTile: () => true, addTile: () => window.calls.push('tile')
    };
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.reload();
  const openScreen = async () => {
    await page.click('#menu-btn');
    await page.click('#menu [data-go="settings"]');
    await page.click('#custom-open');
  };
  await openScreen();
  assert.strictEqual(await page.locator('#custom-colors button').count(), 12);
  assert.ok(await page.locator('#custom-icons button').count() >= 21);
  assert.strictEqual(await page.locator('#custom-name').isDisabled(), true);
  assert.strictEqual(await page.locator('#custom-colors button').first().isDisabled(), true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 360);
  await page.getByRole('button', { name: 'الزهور', exact: true }).click();
  await page.getByRole('button', { name: 'اللون وردي' }).click();
  assert.strictEqual(await text(page, '#custom-preview-name'), 'الزهور');
  assert.match(await text(page, '#custom-drawer'), /قائمة التطبيقات تعرض «الزهور»/);
  await page.fill('#custom-name', 'حديقتي');
  assert.strictEqual(await text(page, '#custom-preview-name'), 'حديقتي');
  page.confirmAnswer = false;
  await page.click('#custom-apply');
  assert.deepStrictEqual(await page.evaluate(() => window.calls), []);
  assert.match(page.dialogs[0].message, /التطبيقات[\s\S]*اختصار باسم «حديقتي»[\s\S]*قفل التطبيق/);
  page.confirmAnswer = true;
  await page.click('#custom-apply');
  assert.deepStrictEqual(await page.evaluate(() => window.calls), [['flower', 'pink', 'حديقتي']]);
  await page.click('#custom-pin');
  // إلغاء يرجع للإعدادات بلا تغيير، وزر الرجوع كذلك
  await page.getByRole('button', { name: 'النجوم' }).click();
  await page.click('#custom-cancel');
  assert.strictEqual(await page.locator('#custom-open').isVisible(), true);
  await page.click('#custom-open');
  assert.strictEqual(await text(page, '#custom-preview-name'), 'حديقتي');
  await page.locator('details:has(#custom-tile) summary').click();
  await page.click('#custom-tile');
  await page.click('#custom-reset');
  assert.deepStrictEqual((await page.evaluate(() => window.calls)).slice(1), ['pin', 'tile', ['safi', 'blue', '']]);
  assert.strictEqual(await page.locator('#custom-pin').isVisible(), false);
  await page.evaluate(() => window.appBack());
  assert.strictEqual(await page.locator('#custom-open').isVisible(), true);
});

// ---------- أخطاء المراجعة ----------
const addExpense = async (page, amount) => {
  await newMove(page);
  await key(page, amount.split(''));
};
const hideAmounts = async (page) => {
  await page.evaluate((k) => localStorage.setItem(k + '-prefs', JSON.stringify({ hide: true })), KEY);
  await page.reload();
  await setMonth(page, MONTH);
};
const empty = { version: 4, salaryFrom: {}, salaries: {}, entries: [] };

test('add screen: a typed new project is not lost when saving without «إضافة»; Enter adds it', async (page) => {
  await addExpense(page, '12');
  await page.locator('#mv-projs button', { hasText: '+ مشروع' }).click();
  await page.locator('#mv-new').fill('بيت');
  await page.locator('#mv-save').click();
  let s = await stored(page);
  assert.deepStrictEqual(s.cats.map((c) => [c.name, c.group]), [['بيت', 'project']]);
  assert.strictEqual(s.moves[0].cat, s.cats[0].id);

  await addExpense(page, '5');
  await page.locator('#mv-projs button', { hasText: '+ مشروع' }).click();
  await page.locator('#mv-new').fill('محل');
  await page.locator('#mv-new').press('Enter');
  assert.strictEqual(await page.locator('#mv-projs [aria-pressed="true"]').textContent(), 'محل');
  assert.strictEqual(await page.locator('#mv-new-box').isVisible(), false);
  // اختيار رقاقة بعد الكتابة يلغي المكتوب
  await page.locator('#mv-projs button', { hasText: '+ مشروع' }).click();
  await page.locator('#mv-new').fill('متروك');
  await page.locator('#mv-projs button', { hasText: 'بيت' }).click();
  await page.locator('#mv-save').click();
  s = await stored(page);
  assert.deepStrictEqual(s.cats.map((c) => c.name), ['بيت', 'محل']);
  assert.strictEqual(s.moves[1].cat, s.cats[0].id);
});

test('add screen: Enter in the category field brings the keypad back', async (page) => {
  await newMove(page);
  await page.locator('#mv-cat').fill('دهان');
  assert.strictEqual(await page.locator('#keypad').isVisible(), false);
  await page.locator('#mv-cat').press('Enter');
  assert.strictEqual(await page.locator('#keypad').isVisible(), true);
});

test('add screen: a new category of type «مشروع» inside another project is refused', async (page) => {
  await load(page, { ...empty, cats: [{ id: 'p1', name: 'بيت', group: 'project' }] });
  await goMenu(page, 'projects');
  await page.locator('#proj-list .proj').click();
  await page.locator('#cat-add-expense').click();
  await key(page, ['7']);
  await page.locator('#mv-cat').fill('مخزن');
  await page.locator('#mv-types button', { hasText: 'اكتب نوع' }).click();
  await page.locator('#mv-type').fill('مشاريع');
  await page.locator('#mv-save').click();
  assert.match(await text(page, '#mv-error'), /اسم مشروع/);
  const s = await stored(page);
  assert.strictEqual(s.moves, undefined);
  assert.strictEqual(s.cats.length, 1);
});

test('same-named categories: saving an edit unchanged keeps the move where it was', async (page) => {
  const state = { ...empty, cats: [{ id: 'c1', name: 'وقود', group: 'general' }, { id: 'c2', name: 'وقود', group: 'general' }],
    moves: [{ id: 'm1', kind: 'expense', amount: 5000, date: `${MONTH}-03`, note: '', cat: 'c2' }] };
  await load(page, state);
  await page.locator('#w-recent .move').click();
  await page.locator('#mv-save').click();
  assert.strictEqual((await stored(page)).moves[0].cat, 'c2');
});

test('a new item is dated today even when another month is shown', async (page) => {
  await page.clock.setFixedTime(new Date('2026-12-21T10:00:00'));
  await load(page, empty);
  await newMove(page);
  assert.strictEqual(await page.inputValue('#mv-date'), '2026-12-21');
});

test('the hero names the month when it is not the current one', async (page) => {
  await page.clock.setFixedTime(new Date('2026-12-21T10:00:00'));
  await page.reload();
  const label = () => page.locator('#main-stat option[value="remaining"]').textContent();
  assert.strictEqual(await label(), 'المتاح للصرف هذا الشهر');
  await setMonth(page, '2026-02');
  assert.strictEqual(await label(), 'المتاح للصرف في شباط 2026');
  assert.match(await text(page, '#main-hint'), /لشهر شباط 2026/);
});

test('phone widget shows the same available amount as the hero', async (page) => {
  await page.clock.setFixedTime(new Date('2026-12-21T10:00:00'));
  await page.addInitScript(() => { window.AndroidApp = { setWidget: (a) => { window.widget = a; } }; });
  await load(page, { version: 3, salaryFrom: { '2026-01': 1000000 }, salaries: {}, entries: [],
    recurring: [{ id: 'r', type: 'out', person: 'أجار', amount: 200000, freq: 'month', start: '2026-12-28', next: '2026-12-28', note: '' }] });
  assert.strictEqual(await page.evaluate(() => window.widget), '800.000 دينار');
});

test('home recent list includes debts, by date, and a debt row opens the account', async (page) => {
  await load(page, { ...empty, entries: [{ id: 'a', type: 'out', person: 'سامر', amount: 30000, date: `${MONTH}-05`, note: '' }],
    moves: [{ id: 'm1', kind: 'expense', amount: 5000, date: `${MONTH}-03`, note: '', cat: '' },
      { id: 'm2', kind: 'income', amount: 7000, date: `${MONTH}-08`, note: '', cat: '' }] });
  const names = await page.locator('#w-recent .move .name').allTextContents();
  assert.deepStrictEqual(names, ['بدون فئة', 'سامر', 'بدون فئة']);
  await page.locator('#w-recent .move', { hasText: 'سامر' }).click();
  assert.strictEqual(await page.locator('#person-view').isVisible(), true);
  assert.strictEqual(await page.locator('#move-dialog').isVisible(), false);
});

test('large income and expense are not clipped at 360px', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const amount of [100000000, 123000000000]) {
    await load(page, { ...empty, moves: [{ id: 'm1', kind: 'expense', amount, date: `${MONTH}-03`, note: '', cat: '' },
      { id: 'm2', kind: 'income', amount, date: `${MONTH}-03`, note: '', cat: '' }] });
    for (const id of ['#w-income', '#w-expense']) {
      const fit = await page.locator(id).evaluate((e) => {
        const a = e.querySelector('bdi').getBoundingClientRect(), b = e.closest('.stat').getBoundingClientRect();
        return a.left >= b.left && a.right <= b.right && e.scrollWidth <= e.clientWidth;
      });
      assert.ok(fit, `${id} clipped at ${amount}`);
    }
  }
});

test('hidden amounts: salary, project and edit forms show nothing and keep the stored values', async (page) => {
  await load(page, { version: 5, salaryFrom: {}, salaries: { [MONTH]: 900000 }, entries: [
    { id: 'a', type: 'out', person: 'سامر', amount: 33000, date: `${MONTH}-05`, note: '' }],
    cats: [{ id: 'p1', name: 'بيت', group: 'project', budget: 5000000, contract: 6400000 }],
    moves: [{ id: 'm1', kind: 'expense', amount: 25000, date: `${MONTH}-03`, note: '', cat: 'p1' }] });
  await hideAmounts(page);

  assert.strictEqual(await page.inputValue('#salary-input'), '');
  assert.strictEqual(await text(page, '#salary-preview'), '');
  await page.click('#salary-save');
  assert.strictEqual((await stored(page)).salaries[MONTH], 900000);

  await page.locator('#w-recent .move', { hasText: 'بيت' }).click();
  assert.strictEqual(await page.inputValue('#mv-amount'), '');
  assert.strictEqual(await text(page, '#q-preview'), '');
  await page.locator('#mv-save').click();
  assert.strictEqual((await stored(page)).moves[0].amount, 25000);

  await goMenu(page, 'projects');
  await page.locator('#proj-list .proj').click();
  await page.locator('details:has(#e-save) summary').click();
  assert.strictEqual(await page.inputValue('#e-budget'), '');
  assert.strictEqual(await page.inputValue('#e-contract'), '');
  await page.click('#e-save');
  let cat = (await stored(page)).cats[0];
  assert.deepStrictEqual([cat.budget, cat.contract], [5000000, 6400000]);
  // زر العين يعيد القيم ثم يخفيها
  await toggleHide(page);
  assert.strictEqual(await page.inputValue('#e-budget'), '5000.000');
  await toggleHide(page);
  assert.strictEqual(await page.inputValue('#e-budget'), '');
  await page.fill('#e-budget', '10');
  await page.click('#e-save');
  cat = (await stored(page)).cats[0];
  assert.deepStrictEqual([cat.budget, cat.contract], [10000, 6400000]);

  await tab(page, 'people');
  await page.locator('#people .person').click();
  await page.locator('#entries .edit').click();
  assert.strictEqual(await page.inputValue('#f-amount'), '');
  await page.click('#f-submit');
  assert.strictEqual((await stored(page)).entries[0].amount, 33000);
});

// ---------- صفحة الفئات ----------
const openCats = async (page) => { await page.click('#menu-btn'); await page.click('#menu [data-go="cats"]'); };
const newCat = async (page, name, { flow, color, budget } = {}) => {
  await page.click('#cat-new');
  await page.fill('#c-name', name);
  if (flow) await page.locator(`#c-flow input[value="${flow}"]`).check({ force: true });
  if (color) await page.getByRole('radio', { name: color }).check({ force: true });
  if (budget) await page.fill('#c-budget', budget);
  await page.click('#cat-form [type="submit"]');
};
const catNames = (page) => page.locator('#cat-list .cat-item .name').allTextContents();

test('categories: a new user sees an empty state, then creates, filters and edits', async (page) => {
  await openCats(page);
  assert.strictEqual(await page.locator('#cat-list .cat-item').count(), 0);
  assert.match(await text(page, '#cat-list'), /لا توجد فئات بعد/);
  assert.strictEqual(await stored(page), null);

  await page.click('#cat-new');
  assert.strictEqual(await page.locator('#c-flow input[value="expense"]').isChecked(), true);
  assert.strictEqual(await page.locator('#c-color input').count(), 12);
  await page.click('#c-cancel');
  assert.strictEqual(await stored(page), null);

  await newCat(page, 'بقالة', { color: 'وردي', budget: '100' });
  await page.click('#cat-tabs [data-flow="income"]');
  await page.click('#cat-new');
  assert.strictEqual(await page.locator('#c-flow input[value="income"]').isChecked(), true);
  assert.strictEqual(await page.locator('#c-budget-row').isVisible(), false);
  await page.click('#c-cancel');
  await newCat(page, 'مبيعات');
  let s = await stored(page);
  assert.strictEqual(s.version, 5);
  assert.deepStrictEqual(s.cats.map((c) => [c.name, c.flow, c.color, c.budget]),
    [['بقالة', 'expense', 'pink', 100000], ['مبيعات', 'income', s.cats[1].color, undefined]]);
  assert.notStrictEqual(s.cats[1].color, 'pink');
  assert.deepStrictEqual(await catNames(page), ['مبيعات']);
  await page.click('#cat-tabs [data-flow="expense"]');
  assert.deepStrictEqual(await catNames(page), ['بقالة']);
  await page.click('#cat-tabs [data-flow="all"]');
  assert.strictEqual((await catNames(page)).length, 2);

  // زر «جديد» لا يغطي الصفوف
  const btn = await page.locator('#cat-new').boundingBox(), first = await page.locator('#cat-list .cat-item').first().boundingBox();
  assert.ok(btn.y + btn.height <= first.y);

  await page.locator('#cat-list .cat-item', { hasText: 'بقالة' }).click();
  await page.click('#cat-edit');
  assert.strictEqual(await page.getByRole('radio', { name: 'وردي' }).isChecked(), true);
  await page.fill('#c-name', 'دكان');
  await page.click('#cat-form [type="submit"]');
  assert.strictEqual(clean(await page.locator('#cat-title').textContent()), 'دكان');
  s = await stored(page);
  assert.deepStrictEqual([s.cats[0].name, s.cats[0].color, s.cats[0].budget], ['دكان', 'pink', 100000]);
  await page.click('#cat-edit');
  await page.click('#c-delete');
  assert.strictEqual((await stored(page)).cats.length, 1);
  assert.strictEqual(await page.locator('#cat-list').isVisible(), true);
});

test('categories: an old category shows under both tabs and editing it stores no color or flow', async (page) => {
  await load(page, { version: 4, salaryFrom: {}, salaries: {}, entries: [], cats: [{ id: 'c1', name: 'وقود', group: 'general' }],
    moves: [{ id: 'm1', kind: 'expense', amount: 5000, date: `${MONTH}-03`, note: '', cat: 'c1' },
      { id: 'm2', kind: 'expense', amount: 9000, date: `${OTHER}-03`, note: '', cat: 'c1' }] });
  await openCats(page);
  for (const tab of ['income', 'expense', 'all']) {
    await page.click(`#cat-tabs [data-flow="${tab}"]`);
    assert.deepStrictEqual(await catNames(page), ['وقود'], tab);
  }
  assert.match(await text(page, '#cat-list small'), /مصروف ودخل/);
  await expectAmount(page, '#cat-list .sums', '5.000');
  await page.locator('#cat-list .cat-item').click();
  await page.click('#cat-edit');
  assert.strictEqual(await page.locator('#c-flow input:checked').count(), 0);
  await page.click('#cat-form [type="submit"]');
  const s = await stored(page);
  assert.strictEqual(s.version, 4);
  assert.deepStrictEqual(s.cats, [{ id: 'c1', name: 'وقود', group: 'general' }]);
});

test('add screen: categories of the chosen kind come first, inline ones take it, names are reused', async (page) => {
  await load(page, { version: 5, salaryFrom: {}, salaries: {}, entries: [], cats: [
    { id: 'e1', name: 'مصروفي', group: 'general', flow: 'expense', color: 'red' },
    { id: 'i1', name: 'دخلي', group: 'general', flow: 'income' }] });
  const chips = () => page.locator('#mv-sugg .chips button bdi').allTextContents();
  await newMove(page);
  assert.deepStrictEqual(await chips(), ['مصروفي', 'دخلي']);
  assert.strictEqual(await page.locator('#mv-sugg .chips .cdot.k-red').count(), 1);
  await page.locator('#add-kind [data-kind="income"]').click();
  assert.deepStrictEqual(await chips(), ['دخلي', 'مصروفي']);
  await key(page, ['8']);
  await page.locator('#mv-cat').fill('إكرامية');
  await page.locator('#mv-save').click();
  let s = await stored(page);
  assert.deepStrictEqual([s.cats[2].name, s.cats[2].flow, s.cats[2].color], ['إكرامية', 'income', undefined]);
  await newMove(page);
  await page.locator('#add-kind [data-kind="income"]').click();
  await key(page, ['2']);
  await page.locator('#mv-cat').fill('مصروفي');
  await page.locator('#mv-save').click();
  s = await stored(page);
  assert.strictEqual(s.cats.length, 3);
  assert.deepStrictEqual([s.moves[1].cat, s.moves[1].kind, s.cats[0].flow], ['e1', 'income', 'expense']);
});

test('suggested categories: nothing without ticking; existing names are skipped', async (page) => {
  await load(page, { ...empty, cats: [{ id: 'c1', name: 'قهوة', group: 'general' }] });
  await openCats(page);
  await page.click('#cat-suggest');
  assert.strictEqual(await page.locator('#sug-dialog input:checked').count(), 0);
  const coffee = page.locator('#sug-dialog label', { hasText: 'قهوة' });
  assert.match(await coffee.textContent(), /موجودة/);
  assert.strictEqual(await coffee.locator('input').isDisabled(), true);
  assert.doesNotMatch(await text(page, '#sug-dialog'), /راتب|ديون|أجور|مواد بناء/);
  await page.click('#sug-add');
  assert.match(await text(page, '#sug-msg'), /ما اخترت/);
  await page.click('#sug-cancel');
  assert.strictEqual((await stored(page)).cats.length, 1);

  await page.click('#cat-suggest');
  await page.locator('#sug-dialog [data-all="sug-income"]').click();
  await page.locator('#sug-dialog label', { hasText: 'بقالة' }).locator('input').check();
  await page.click('#sug-add');
  const s = await stored(page);
  assert.deepStrictEqual(s.cats.map((c) => c.id), ['c1', 'sg-grocery', 'sg-freelance', 'sg-sales', 'sg-gifts-bonus', 'sg-other-income']);
  assert.strictEqual(await page.locator('#cat-list .cat-item').count(), 6);
});

test('categories page and dialogs fit 360px and hide amounts', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await load(page, { version: 5, salaryFrom: {}, salaries: {}, entries: [],
    cats: [{ id: 'c1', name: 'اسم فئة طويل جداً للتأكد من أنه لا يدفع المبلغ خارج الشاشة', group: 'نوع طويل أيضاً', budget: 123000000000, flow: 'expense' }],
    moves: [{ id: 'm1', kind: 'expense', amount: 123000000000, date: `${MONTH}-03`, note: '', cat: 'c1' }] });
  const fits = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open]')].every((e) => e.scrollWidth <= e.clientWidth));
  await openCats(page);
  assert.ok(await fits(), 'page');
  await page.click('#cat-new');
  assert.ok(await fits(), 'new dialog');
  await page.click('#c-cancel');
  await page.click('#cat-suggest');
  assert.ok(await fits(), 'suggestions');
  await page.click('#sug-cancel');
  await hideAmounts(page);
  await openCats(page);
  const size = await page.locator('#cat-list .money').first().evaluate((e) => getComputedStyle(e).fontSize);
  assert.strictEqual(size, '0px');
  await page.locator('#cat-list .cat-item').click();
  await page.click('#cat-edit');
  assert.strictEqual(await page.inputValue('#c-budget'), '');
  await page.click('#cat-form [type="submit"]');
  assert.strictEqual((await stored(page)).cats[0].budget, 123000000000);
});

// ---------- القوائم: أقسام وأشخاص وسجلاتهم ----------
async function newList(page, name) {
  await reveal(page.locator('#proj-list'));
  if (!(await page.locator('#proj-new').evaluate((d) => d.open))) await page.click('#proj-new > summary');
  await page.fill('#p-name', name);
  await page.click('#proj-form button[type=submit]');
}
async function addSection(page, name) {
  await page.click('#list-add-section');
  await page.fill('#sd-name', name);
  await page.click('#sec-form button[type=submit]');
}
async function addPerson(page, button, name, phone = '') {
  await page.click(button);
  await page.fill('#pd-name', name);
  await page.fill('#pd-phone', phone);
  await page.click('#person-form button[type=submit]');
}
async function addDue(page, act, amount, note = '') {
  await page.click(`#mb-actions [data-act=${act}], #mb-other [data-act=${act}]`);
  await page.fill('#due-amount', amount);
  await page.fill('#due-note', note);
  await page.click('#due-form button[type=submit]');
}
async function addPayment(page, act, amount) {
  await page.click(`#mb-actions [data-act=${act}], #mb-other [data-act=${act}]`);
  await page.fill('#mv-amount', amount);
  await page.click('#mv-save');
}
const shown = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-view]')).filter((s) => !s.hidden).map((s) => s.dataset.view).join());
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
// أندرويد وهمي: يسجل ما طُلب من الجسر
async function android(page, opts = {}) {
  await page.addInitScript((o) => {
    window.calls = [];
    const log = (...a) => window.calls.push(a);
    window.AndroidApp = {
      contactsGranted: () => !!o.granted,
      readContacts: () => { log('read'); setTimeout(() => window.onContacts(o.denied ? null : o.contacts || [], !!o.permanent), 10); },
      pickContact: () => { log('pick'); setTimeout(() => window.onContactPicked('من المنتقي', '0795555555'), 10); },
      sendSms: (...a) => log('sms', ...a),
      openChat: (...a) => log('chat', ...a),
      sendToWhatsApp: (name, type, data, phone, app) => log('file', name, type, data.length, phone, app),
    };
  }, opts);
  await page.reload();
}
const calls = (page) => page.evaluate(() => window.calls);

test('groups: a project opens like a group with members, totals and a member chat', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await tab(page, 'projects');
  await newList(page, 'عمارة');
  await addPerson(page, '#list-add-person', 'نجار');
  await addSection(page, 'كهرباء');
  await page.click('#proj-people .sec');
  await addPerson(page, '#sec-add-person', 'سباك');
  await page.click('#chat-back');
  // كل الأعضاء ظاهرون في المجموعة، ومنهم أعضاء الأقسام
  assert.strictEqual(await page.locator('#proj-people .mem').count(), 2);
  assert.match(await text(page, '#grp-names'), /عضوان/);
  await page.locator('#proj-people .mem').filter({ hasText: 'سباك' }).click();
  await page.click('#mb-actions [data-act=paid]');
  await page.fill('#mv-amount', '25');
  await page.click('#mv-save');
  await expectAmount(page, '#mb-balance', '25.000');
  assert.match(await text(page, '#mb-balance'), /باقي لي عنده/);
  assert.strictEqual(await page.locator('#mb-log .log.gave').count(), 1);
  await page.click('#mb-actions [data-act=got]');
  await page.fill('#mv-amount', '10');
  await page.click('#mv-save');
  await expectAmount(page, '#mb-balance', '15.000');
  assert.strictEqual(await page.locator('#mb-log .log.got').count(), 1);
  assert.ok(await fits(page), 'member chat fits 360px');
  await tab(page, 'projects');
  const group = page.locator('#proj-list .grp').filter({ hasText: 'عمارة' });
  assert.match(clean(await group.textContent()), /سباك: قبض 10\.000.*لي 15\.000/);
  await group.click();
  await expectAmount(page, '#grp-claim', '15.000');
  await expectAmount(page, '#grp-owe', '0.000');
  assert.ok(await fits(page), 'group fits 360px');
});

test('lists: section, person, bill then payment counts once, both directions, cash stays cash', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const month = await page.evaluate(() => new Date().toISOString().slice(0, 7));
  await setSalary(page, '1000', true);
  await newList(page, 'البيت');
  await addSection(page, 'السوبرماركت');
  await page.click('#proj-people .sec');
  assert.strictEqual(await shown(page), 'section');
  await addPerson(page, '#sec-add-person', 'أبو علي', '0791234567');
  await page.click('#sec-people .mem');
  assert.match(await text(page, '#mb-where'), /البيت › السوبرماركت/);
  assert.deepStrictEqual(await page.locator('#mb-actions button').allTextContents(), ['أعطيت', 'أخذت']);
  await addDue(page, 'theirs', '100', 'فاتورة');
  await expectAmount(page, '#mb-balance', '100.000');
  assert.strictEqual(await text(page, '#sum-remaining').then((t) => amounts(t)[0]), '1,000.000', 'a due is not cash');
  await addPayment(page, 'paid', '60');
  assert.strictEqual(await shown(page), 'member');
  await expectAmount(page, '#mb-balance', '40.000');
  assert.match(await text(page, '#mb-balance'), /باقي له/);
  assert.strictEqual(await page.locator('#mb-log .log').count(), 2);
  const state = await stored(page);
  assert.strictEqual(state.version, 5);
  assert.strictEqual(state.moves[0].mem, state.members[0].id);
  assert.strictEqual(state.moves[0].cat, state.cats[0].id);
  assert.ok(await fits(page), 'member page fits 360px');
  // الرجوع: الشخص ← القسم ← القائمة ← القوائم
  await page.evaluate(() => window.appBack());
  assert.strictEqual(await shown(page), 'section');
  await expectAmount(page, '#sec-roll', '100.000', 'cost is the larger of due and paid');
  await page.evaluate(() => window.appBack());
  assert.strictEqual(await shown(page), 'cat');
  await expectAmount(page, '#cat-expense', '60.000', 'cash spent');
  await expectAmount(page, '#grp-cost', '100.000', 'cost');
  assert.ok(await fits(page), 'list page fits 360px');
  // الاتجاه الآخر
  await addPerson(page, '#list-add-person', 'سامي');
  await page.locator('#proj-people .people-card .mem').click();
  await page.click('#mb-more');
  await addDue(page, 'mine', '30');
  assert.match(await text(page, '#mb-balance'), /باقي لي عنده/);
  assert.deepStrictEqual(await page.locator('#mb-actions button').allTextContents(), ['أعطيت', 'أخذت']);
  await addPayment(page, 'got', '30');
  assert.match(await text(page, '#mb-balance'), /مسدد/);
  await reveal(page.locator('#sum-remaining'));
  await expectAmount(page, '#sum-remaining', '970.000', `salary - paid + received in ${month}`);
});

test('lists: the add screen offers the sections and people of the chosen list; general debts stay and net together', async (page) => {
  await newList(page, 'العرس');
  await addSection(page, 'الأكل');
  await page.click('#proj-people .sec');
  await addPerson(page, '#sec-add-person', 'مطعم القدس');
  await reveal(page.locator('#entries'));
  await add(page, { type: 'in', person: 'مطعم القدس', amount: '20' });
  await newMove(page);
  assert.ok(!(await page.locator('#mv-who').isVisible()));
  await page.locator('#mv-projs button', { hasText: 'العرس' }).click();
  await page.locator('#mv-secs button', { hasText: 'الأكل' }).click();
  await page.locator('#mv-mems button', { hasText: 'مطعم القدس' }).click();
  await page.fill('#mv-amount', '15');
  await page.click('#mv-save');
  let state = await stored(page);
  assert.strictEqual(state.moves[0].mem, state.members[0].id);
  assert.strictEqual(state.entries.length, 1);
  await page.click('#menu-btn');
  await page.click('#menu [data-go=people]');
  const wrap = page.locator('#people .person-row').filter({ hasText: 'مطعم القدس' });
  assert.match(clean(await wrap.textContent()), /ديون عامة/);
  // له 20 (دين عام) - دفعت 15 من القائمة = له 5
  assert.match(clean(await wrap.locator('.net').textContent()), /الصافي: له 5\.000/);
  await wrap.locator('.memlink').click();
  assert.strictEqual(await shown(page), 'member');
  assert.match(await text(page, '#mb-total'), /5\.000/);
  // تغيير الاسم يشمل الدين العام والقائمة
  await page.click('#mb-more');
  await page.click('#mb-rename');
  await page.fill('#ask-input', 'مطعم يافا');
  await page.click('#ask-form [type=submit]');
  state = await stored(page);
  assert.deepStrictEqual([state.entries[0].person, state.members[0].name], ['مطعم يافا', 'مطعم يافا']);
  // إخفاء المبالغ يغطي السجل
  await toggleHide(page);
  assert.deepStrictEqual(await page.locator('#mb-log .money').evaluateAll((all) => [...new Set(all.map((e) => getComputedStyle(e).fontSize))]), ['0px']);
  await toggleHide(page);
  // حذف الشخص يبقي الدفعة
  await page.click('#mb-remove');
  state = await stored(page);
  assert.strictEqual(state.members, undefined);
  assert.strictEqual(state.moves.length, 1);
  assert.strictEqual(state.moves[0].mem, undefined);
});

test('lists: phone contacts with search and multi-select, asked on first use; same number and same name warn', async (page) => {
  await android(page, { contacts: [
    { name: 'خالد', phones: ['0791111111'] },
    { name: 'محمود', phones: ['079 222 2222', '+962783333333'] },
    { name: 'ليلى', phones: ['0794444444'] },
    { name: '<img src=x onerror=alert(1)>', phones: ['abc'] },
  ] });
  await newList(page, 'سفرة');
  await page.click('#list-add-person');
  await page.click('#pd-contacts');
  await page.locator('#contacts-dialog[open]').waitFor();
  assert.match(page.dialogs[0].message, /إذن جهات الاتصال/);
  assert.strictEqual(await page.locator('#cl-list .contact').count(), 4);
  assert.strictEqual(await page.locator('#cl-list img').count(), 0);
  await page.locator('#cl-list .contact').filter({ hasText: 'خالد' }).locator('input').check();
  await page.fill('#cl-filter', 'محمود');
  assert.strictEqual(await page.locator('#cl-list .contact').count(), 1);
  await page.locator('#cl-list input[type=checkbox]').check();
  await page.locator('#cl-list select').selectOption('962783333333');
  await page.click('#cl-add');
  let state = await stored(page);
  assert.deepStrictEqual(state.members.map((m) => m.name).sort(), ['خالد', 'محمود']);
  assert.deepStrictEqual(Object.values(state.contacts).map((c) => c.phone).sort(), ['962783333333', '962791111111']);
  // رقم محفوظ لغيره: استعمال صاحبه
  await addPerson(page, '#list-add-person', 'أبو محمود', '0783333333');
  assert.match(page.dialogs[page.dialogs.length - 1].message, /محفوظ باسم «محمود»/);
  assert.strictEqual((await stored(page)).members.length, 2);
  // الاسم نفسه برقم آخر: «لا» = لا يُضاف
  page.confirmAnswer = false;
  await addPerson(page, '#list-add-person', 'خالد', '0799999999');
  assert.match(await text(page, '#pd-msg'), /اسماً يميّزه/);
  page.confirmAnswer = true;
  await page.click('#pd-cancel');
  // الإكمال أثناء الكتابة من الهاتف بعد القراءة
  await page.click('#list-add-person');
  await page.fill('#pd-name', 'ليل');
  await page.locator('#pd-suggest button').click();
  assert.strictEqual(await page.inputValue('#pd-phone'), '+962794444444');
});

test('lists: contacts permission refused falls back to the one-contact picker', async (page) => {
  await android(page, { denied: true });
  await newList(page, 'سفرة');
  await page.click('#list-add-person');
  await page.click('#pd-contacts');
  await page.waitForFunction(() => document.querySelector('#pd-name').value === 'من المنتقي');
  assert.deepStrictEqual((await calls(page)).map((c) => c[0]), ['read', 'pick']);
  await page.click('#person-form button[type=submit]');
  assert.strictEqual((await stored(page)).members[0].name, 'من المنتقي');
});

test('lists: sending a statement by the saved channel and format holds only that person', async (page) => {
  await android(page, {});
  await newList(page, 'البيت');
  await addPerson(page, '#list-add-person', 'خالد', '0791111111');
  await addPerson(page, '#list-add-person', 'سرّي', '0792222222');
  await page.locator('#proj-people .mem').filter({ hasText: 'سرّي' }).click();
  await addDue(page, 'theirs', '777', 'ملاحظة سرية');
  await page.click('#chat-back');
  await page.locator('#proj-people .mem').filter({ hasText: 'خالد' }).click();
  await addDue(page, 'theirs', '50', 'ملاحظة خاصة');
  // أول مرة يفتح الاختيار
  await sendStatement(page);
  await page.locator('#send-dialog[open]').waitFor();
  await page.locator('#send-form .pills label', { hasText: 'رسالة نصية' }).click();
  assert.ok(await page.locator('input[name=fmt][value=pdf]').isDisabled());
  const preview = await text(page, '#send-preview');
  assert.match(preview, /خالد/);
  assert.match(preview, /50\.000/);
  assert.ok(!/سرّي|777|ملاحظة/.test(preview), preview);
  await page.click('#send-form button[type=submit]');
  let log = await calls(page);
  assert.strictEqual(log[0][0], 'sms');
  assert.strictEqual(log[0][1], '962791111111');
  assert.ok(log[0][2].length <= 300 && /لك عندي 50\.000/.test(clean(log[0][2])) && !/سرّي|777/.test(log[0][2]));
  await page.click('#send-cancel');
  // الزر الواحد يرسل مباشرة بالمحفوظ
  await sendStatement(page);
  assert.strictEqual((await calls(page)).length, 2);
  // «تغيير»: واتساب أعمال و PDF
  await page.click('#mb-change');
  await page.locator('#send-form .pills label', { hasText: 'واتساب الأعمال' }).click();
  await page.locator('#send-form .pills label', { hasText: 'PDF' }).click();
  await page.click('#send-form button[type=submit]');
  log = await calls(page);
  assert.deepStrictEqual([log[2][0], log[2][2], log[2][4], log[2][5]], ['file', 'application/pdf', '962791111111', 'wab']);
  assert.ok(log[2][3] > 1000);
  await page.locator('#send-form .pills label', { hasText: 'صورة' }).click();
  await page.click('#send-form button[type=submit]');
  assert.strictEqual((await calls(page))[3][2], 'image/png');
  await page.locator('#send-form .pills label', { hasText: /^نص$/ }).click();
  await page.click('#send-form button[type=submit]');
  log = await calls(page);
  assert.deepStrictEqual([log[4][0], log[4][1], log[4][2]], ['chat', '962791111111', 'wab']);
  assert.deepStrictEqual((await stored(page)).contacts['خالد'], { name: 'خالد', phone: '962791111111', app: 'wab', fmt: 'txt' });
});

// أجوبة متتالية لنوافذ التأكيد: true موافق، false إلغاء. تُرجع نصوص ما سُئل
function answer(page, ...answers) {
  const seen = [];
  page.removeAllListeners('dialog');
  page.on('dialog', (d) => { seen.push(d.message()); return answers.shift() ? d.accept() : d.dismiss(); });
  return seen;
}

test('lists: cancelling any question about a name or number changes nothing', async (page) => {
  await newList(page, 'البيت');
  await addPerson(page, '#list-add-person', 'خالد', '0791111111');
  const before = await stored(page);
  // الرقم محفوظ لغيره: «إلغاء» في السؤالين
  let seen = answer(page, false, false);
  await addPerson(page, '#list-add-person', 'أبو سامي', '0791111111');
  assert.strictEqual(seen.length, 2);
  assert.deepStrictEqual(await stored(page), before);
  await page.click('#pd-cancel');
  // الاسم نفسه برقم آخر: نعم هو، لا تغيّر الرقم، ثم إلغاء
  await newList(page, 'المحل');
  const mid = await stored(page);
  seen = answer(page, true, false, false);
  await addPerson(page, '#list-add-person', 'خالد', '0792222222');
  assert.strictEqual(seen.length, 3);
  assert.deepStrictEqual(await stored(page), mid);
});

test('cancelling "same person?" keeps the saved number', async (page) => {
  await load(page, linkedState({ entries: [] }));
  const seen = answer(page, false, false);
  await add(page, { person: 'خالد', amount: '5' });
  assert.strictEqual(seen.length, 2);
  assert.strictEqual((await contactsOf(page))[0].phone, '962791111111');
  assert.strictEqual(await entryCount(page), 0);
});

test('lists: rename is asked inside the page, never by prompt, and the lock covers it', async (page) => {
  await newList(page, 'البيت');
  await addPerson(page, '#list-add-person', 'خالد');
  await page.click('#proj-people .mem');
  await page.click('#mb-more');
  await page.click('#mb-rename');
  assert.strictEqual(await page.inputValue('#ask-input'), 'خالد');
  assert.strictEqual(page.dialogs.length, 0);
  await page.evaluate(() => {
    localStorage.setItem('debts-ledger-v1-lock', JSON.stringify({ type: 'pin', salt: '00', hash: '00', after: 0 }));
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.away });
    for (const away of [true, false]) { window.away = away; document.dispatchEvent(new Event('visibilitychange')); }
  });
  assert.ok(await page.locator('#lock-dialog[open]').count());
  assert.ok(!(await page.locator('#ask-input').isVisible()), 'hidden behind the lock');
});

test('lists: a permanent contacts refusal says how to allow it', async (page) => {
  await android(page, { denied: true, permanent: true });
  await newList(page, 'سفرة');
  await page.click('#list-add-person');
  await page.click('#pd-contacts');
  await page.waitForFunction(() => document.querySelector('#pd-name').value === 'من المنتقي');
  assert.match(await text(page, '#pd-msg'), /إعدادات الهاتف.*الأذونات.*جهات الاتصال/);
});

test('lists: contacts search takes any way of writing a number; skipped imports are reported', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await android(page, { granted: true, contacts: [
    { name: 'محمود', phones: ['079 222 2222'] },
    { name: 'ليلى', phones: ['0794444444'] },
  ] });
  await newList(page, 'سفرة');
  await addPerson(page, '#list-add-person', 'غيره', '0794444444');
  await page.click('#list-add-person');
  await page.click('#pd-contacts');
  await page.locator('#contacts-dialog[open]').waitFor();
  for (const q of ['079222', '00962 79 222', '+962-79-222', '\u0660\u0667\u0669\u0662\u0662\u0662', '079 (222) 2']) {
    await page.fill('#cl-filter', q);
    assert.strictEqual(await page.locator('#cl-list input[type=checkbox]').count(), 1, q);
    assert.match(await text(page, '#cl-list'), /محمود/, q);
  }
  await page.fill('#cl-filter', '');
  for (const box of await page.locator('#cl-list input[type=checkbox]').all()) await box.check();
  answer(page, false, false); // رقم ليلى محفوظ لغيرها: لا شيء
  await page.click('#cl-add');
  assert.match(await text(page, '#cl-msg'), /أُضيف 1.*لم يُضف 1.*ليلى/);
  assert.ok(await page.locator('#contacts-dialog[open]').count());
  assert.deepStrictEqual((await stored(page)).members.map((m) => m.name).sort(), ['غيره', 'محمود']);
});

test('lists: budget is measured by cost, people totals include lists, and an orphan stays linked', async (page) => {
  await newList(page, 'البيت');
  await page.click('#cat-edit-box > summary');
  await page.fill('#e-budget', '50');
  await page.click('#e-save');
  await addPerson(page, '#list-add-person', 'خالد');
  await page.click('#proj-people .mem');
  await addDue(page, 'theirs', '80');
  await addPayment(page, 'paid', '10');
  await page.click('#chat-back');
  assert.match(await text(page, '#cat-budget-box'), /تجاوزت الميزانية بـ .*30\.000/);
  await add(page, { type: 'in', person: 'سامي', amount: '5' });
  await page.click('#menu-btn');
  await page.click('#menu [data-go=people]');
  await expectAmount(page, '#sum-iowe', '75.000');
  assert.match(await text(page, '#people-split'), /ديون عامة.*5\.000.*المشاريع.*70\.000/);
  // حذف القائمة ثم تعديل الدفعة: تبقى على الشخص، ويمكن أن يُدفع له بعدها
  await goMenu(page, 'projects');
  await page.locator('#proj-list button', { hasText: 'البيت' }).first().click();
  await page.locator('#cat-edit-box').evaluate((d) => { d.open = true; });
  await page.click('#e-delete');
  await page.click('#menu-btn');
  await page.click('#menu [data-go=people]');
  await page.locator('#people .memlink').click();
  await page.locator('#mb-log button.edit[aria-label^="تعديل دفعت له"]').click();
  await page.fill('#mv-amount', '20');
  await page.click('#mv-save');
  let state = await stored(page);
  assert.strictEqual(state.moves[0].mem, state.members[0].id);
  await addPayment(page, 'paid', '60');
  state = await stored(page);
  assert.deepStrictEqual(state.moves.map((m) => m.mem), [state.members[0].id, state.members[0].id]);
  assert.match(await text(page, '#mb-balance'), /مسدد/);
});

test('lists: deleting a section or the list keeps the records', async (page) => {
  await newList(page, 'المحل');
  await addSection(page, 'الموردين');
  await page.click('#proj-people .sec');
  await addPerson(page, '#sec-add-person', 'مورد');
  await page.click('#sec-add-expense');
  await page.fill('#mv-amount', '9');
  await page.click('#mv-save');
  await page.click('#sec-people .mem');
  await addDue(page, 'theirs', '5');
  await page.click('#chat-back');
  await page.click('#sec-delete');
  assert.strictEqual(await shown(page), 'cat');
  let state = await stored(page);
  assert.strictEqual(state.sections, undefined);
  assert.strictEqual(state.members[0].sec, undefined);
  assert.strictEqual(state.moves[0].sec, undefined);
  await page.click('#cat-edit-box > summary');
  await page.click('#e-delete');
  state = await stored(page);
  assert.strictEqual(state.moves.length, 1);
  assert.strictEqual(state.dues.length, 1);
  assert.strictEqual(state.members[0].proj, undefined);
  await page.click('#menu-btn');
  await page.click('#menu [data-go=people]');
  await page.locator('#people .memlink').click();
  assert.match(await text(page, '#mb-where'), /مشروع محذوف/);
});

// ---------- الفاتورة ----------
const drawSpy = (page) => page.evaluate(() => {
  window.drawn = [];
  const fill = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.drawn.push(t); return fill.call(this, t, ...a); };
});
const drawnText = async (page) => clean(await page.evaluate(() => window.drawn.splice(0).join('|')));
const sent = async (page) => (await calls(page)).filter((c) => c[0] === 'file');
const invoiceState = (extra = {}) => sampleState({
  entries: [
    { id: 'k1', type: 'in', person: 'خالد', amount: 7000, date: `${MONTH}-05`, note: 'ملاحظة خاصة' },
    { id: 'k2', type: 'out', person: 'خالد', amount: 30000, date: `${MONTH}-06`, note: '' },
    { id: 'k3', type: 'in', person: 'خالد', amount: 12000, date: `${MONTH}-07`, note: '', cur: 'USD' },
    { id: 's1', type: 'in', person: 'سرّي', amount: 777000, date: `${MONTH}-05`, note: '' },
  ],
  contacts: { 'خالد': { name: 'خالد', phone: '962791111111', app: 'wab' } }, ...extra,
});

test('invoice: a person gets a PDF or an image on the saved WhatsApp, per currency, alone', async (page) => {
  await android(page, {});
  await load(page, invoiceState());
  await tab(page, 'people');
  await page.locator('#people [data-person="خالد"]').click();
  await drawSpy(page);
  await page.click('#inv-btn');
  assert.ok(await page.locator('#inv-number').isHidden());
  await page.click('#inv-form button[value=pdf]');
  const drawn = await drawnText(page);
  for (const want of ['فاتورة', 'خالد', 'المطلوب منك: 23.000 دينار', 'المطلوب لك (عليّ دفعه): 12.000 دولار']) assert.ok(drawn.includes(want), `${want}: ${drawn}`);
  for (const leak of ['سرّي', '777', 'ملاحظة', '962']) assert.ok(!drawn.includes(leak), `${leak}: ${drawn}`);
  await page.click('#inv-form button[value=png]');
  const files = await sent(page);
  assert.deepStrictEqual(files.map((c) => [c[2], c[4], c[5]]), [['application/pdf', '962791111111', 'wab'], ['image/png', '962791111111', 'wab']]);
  assert.match(files[0][1], /^fatura-خالد-.*\.pdf$/);
  assert.ok(files[0][3] > 1000 && files[1][3] > 1000);
});

test('invoice: a project member gets only his records in that project', async (page) => {
  await android(page, {});
  await newList(page, 'البيت');
  await addPerson(page, '#list-add-person', 'خالد', '0791111111');
  await addPerson(page, '#list-add-person', 'سرّي', '0792222222');
  await page.locator('#proj-people .mem').filter({ hasText: 'سرّي' }).click();
  await addDue(page, 'theirs', '777');
  await page.click('#chat-back');
  await page.locator('#proj-people .mem').filter({ hasText: 'خالد' }).click();
  await addDue(page, 'theirs', '50');
  await drawSpy(page);
  await page.click('#inv-btn');
  await page.click('#inv-form button[value=png]');
  const drawn = await drawnText(page);
  for (const want of ['خالد', 'البيت', 'المطلوب لك (عليّ دفعه): 50.000 دينار']) assert.ok(drawn.includes(want), `${want}: ${drawn}`);
  assert.ok(!/سرّي|777/.test(drawn), drawn);
  await page.click('#inv-form button[value=pdf]');
  assert.deepStrictEqual((await sent(page)).map((c) => [c[2], c[4], c[5]]),
    [['image/png', '962791111111', 'wa'], ['application/pdf', '962791111111', 'wa']]);
});

test('invoice: from the person chat it joins the general account with every project', async (page) => {
  await android(page, {});
  await newList(page, 'البيت');
  await addPerson(page, '#list-add-person', 'خالد', '0791111111');
  await page.locator('#proj-people .mem').filter({ hasText: 'خالد' }).click();
  await addDue(page, 'theirs', '50');
  await page.click('#chat-back');
  await add(page, { type: 'out', person: 'خالد', amount: '20' });
  await tab(page, 'people');
  await page.locator('#people [data-person="خالد"]').click();
  await drawSpy(page);
  await page.click('#inv-btn');
  await page.click('#inv-form button[value=png]');
  const drawn = await drawnText(page);
  for (const want of ['البيت', 'حساب عام', 'المطلوب لك (عليّ دفعه): 30.000 دينار']) assert.ok(drawn.includes(want), `${want}: ${drawn}`);
});

test('invoice: a huge running balance is squeezed, never broken across lines', async (page) => {
  await android(page, {});
  await load(page, invoiceState({ entries: [{ id: 'big1', type: 'out', person: 'خالد', amount: 999999999999, date: '2026-01-02', note: '' }] }));
  await tab(page, 'people');
  await page.locator('#people [data-person="خالد"]').click();
  await drawSpy(page);
  await page.click('#inv-btn');
  await page.click('#inv-form button[value=png]');
  const drawn = await drawnText(page);
  assert.ok(drawn.includes('عليك 999,999,999.999'), drawn);
});

test('invoice: without a number it takes one (typed or picked), saves it, then sends', async (page) => {
  await android(page, {});
  await load(page, invoiceState({ contacts: {} }));
  await tab(page, 'people');
  await page.locator('#people [data-person="خالد"]').click();
  await page.click('#inv-btn');
  assert.ok(await page.locator('#inv-number').isVisible());
  for (const typed of ['', '079']) {
    await page.fill('#inv-phone', typed);
    await page.click('#inv-form button[value=pdf]');
    assert.ok((await text(page, '#inv-msg')).length > 0);
  }
  assert.deepStrictEqual(await sent(page), []);
  await page.click('#inv-pick');
  await page.waitForFunction(() => document.querySelector('#inv-phone').value === '+962795555555');
  // الرقم من جهة اتصال باسم آخر: يُسأل قبل ربطه
  page.confirmAnswer = false;
  await page.click('#inv-form button[value=pdf]');
  assert.deepStrictEqual(await sent(page), []);
  assert.deepStrictEqual(await contactsOf(page), []);
  await page.fill('#inv-phone', '0781234567');
  await page.click('#inv-form button[value=png]');
  assert.strictEqual((await contactsOf(page))[0].phone, '962781234567');
  assert.strictEqual((await sent(page))[0][4], '962781234567');
});

test('agreement: popup on a new member, skip is remembered, auto total, remaining in chat, group and invoice', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await android(page, {});
  await newList(page, 'البيت');
  await addPerson(page, '#list-add-person', 'نجار', '0791111111');
  await addPerson(page, '#list-add-person', 'حداد');
  const open = page.locator('#agree-dialog[open]');
  const mem = (name) => page.locator('#proj-people .mem').filter({ hasText: name });
  await mem('حداد').click();
  await open.waitFor();
  await page.click('#ag-cancel');
  await page.click('#chat-back');
  await mem('حداد').click();
  assert.strictEqual(await open.count(), 0, 'no nagging after skip');
  await page.click('#chat-back');
  await mem('نجار').click();
  await open.waitFor();
  await page.fill('#ag-item', 'أبواب المطبخ');
  await page.fill('#ag-qty', '12.5');
  await page.fill('#ag-unit', 'متر');
  await page.fill('#ag-price', '40');
  assert.strictEqual(await page.inputValue('#ag-total'), '500.000');
  await page.locator('#ag-total:read-only').waitFor();
  await page.click('#agree-form button[type=submit]');
  assert.strictEqual(await open.count(), 0);
  await page.click('#mb-actions [data-act=paid]');
  await page.fill('#mv-amount', '200');
  await page.click('#mv-save');
  await expectAmount(page, '#mb-agree [data-agree=total]', '500.000');
  await expectAmount(page, '#mb-agree [data-agree=paid]', '200.000');
  await expectAmount(page, '#mb-agree [data-agree=left]', '300.000');
  // اتفاق ثانٍ مقطوع، ثم تعديل الأول
  await page.click('#mb-other [data-act=agree]');
  await page.fill('#ag-item', 'تركيب');
  await page.fill('#ag-total', '50');
  await page.click('#agree-form button[type=submit]');
  await expectAmount(page, '#mb-agree [data-agree=left]', '350.000');
  await page.locator('#mb-agree .agree-row').filter({ hasText: 'المطبخ' }).click();
  await page.fill('#ag-qty', '2');
  assert.strictEqual(await page.inputValue('#ag-total'), '80.000');
  await page.click('#agree-form button[type=submit]');
  await expectAmount(page, '#mb-agree [data-agree=left]', '70.000');
  assert.match(await text(page, '#mb-agree [data-agree=left]'), /لي عنده/);
  assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  const s = await stored(page);
  assert.strictEqual(s.version, 6);
  await drawSpy(page);
  await page.click('#inv-btn');
  await page.click('#inv-form button[value=png]');
  const drawn = await drawnText(page);
  for (const want of ['أبواب', 'سعر', '40.000', '80.000']) assert.ok(drawn.includes(want), `${want}: ${drawn}`);
  await page.click('#inv-close');
  await page.click('#chat-back');
  const row = clean(await mem('نجار').textContent());
  assert.match(row, /باقي لي عنده 70\.000/);
  await expectAmount(page, '#grp-claim', '70.000');
  await page.reload();
  assert.strictEqual((await stored(page)).dues.filter((d) => d.deal).length, 2);
});

// ---------- UX ----------
const sendStatement = async (page) => { await page.click('#menu-btn'); await page.locator('#menu-chat button', { hasText: 'إرسال كشف' }).click(); };
const agreeWith = async (page, total) => {
  await page.click('#mb-other [data-act=agree]');
  await page.fill('#ag-total', total);
  await page.click('#agree-form button[type=submit]');
};
const pay = async (page, amount) => {
  await page.click('#mb-actions [data-act=paid]');
  await page.fill('#mv-amount', amount);
  await page.click('#mv-save');
};
const carpenter = async (page, phone = '') => {
  await page.setViewportSize({ width: 360, height: 740 });
  await newList(page, 'البيت');
  await addPerson(page, '#list-add-person', 'نجار', phone);
  await page.locator('#proj-people .mem').click();
  await page.click('#ag-cancel');
};
// لا عنصر من المحدد يقصّ نصه أو يخرج عن الشاشة
const clipped = (page, sel) => page.locator(sel).evaluateAll((list) => list.filter((e) => e.offsetParent).filter((e) => {
  const r = e.getBoundingClientRect();
  return r.left < -0.5 || r.right > innerWidth + 0.5 || (e.clientWidth && e.scrollWidth > e.clientWidth + 1);
}).map((e) => e.textContent));

test('agreement ux: a member payment cannot drift into a nameless debt, and overpaying asks first', async (page) => {
  await carpenter(page);
  await agreeWith(page, '500');
  await page.click('#mb-actions [data-act=paid]');
  assert.strictEqual(await page.locator('#add-kind [data-kind=debt]').isDisabled(), true);
  assert.match(await text(page, '#move-title'), /دفعة إلى نجار/);
  await page.fill('#mv-amount', '600');
  page.confirmAnswer = false;
  await page.click('#mv-save');
  assert.match(page.dialogs.at(-1).message, /أكبر من الباقي له \(500\.000\)/);
  assert.strictEqual(((await stored(page)).moves || []).length, 0);
  page.confirmAnswer = true;
  await page.click('#mv-save');
  assert.strictEqual((await stored(page)).moves.length, 1);
  const asked = page.dialogs.length;
  page.confirmAnswer = false;
  await pay(page, '1');
  assert.strictEqual(page.dialogs.length, asked + 1, 'paying after it is settled asks too');
});

test('agreement ux: group row shows the agreed sum, paid badge clears, statement is in the menu, invoice names the number', async (page) => {
  await carpenter(page, '0791111111');
  await agreeWith(page, '500');
  await pay(page, '200');
  assert.strictEqual(await page.locator('#mb-log .due.paid-up').count(), 0);
  await pay(page, '300');
  assert.strictEqual(await page.locator('#mb-log .due.paid-up').count(), 1);
  assert.strictEqual(await page.locator('#mb-send').isVisible(), false);
  await page.click('#inv-btn');
  assert.match(await text(page, '#inv-to'), /\+962791111111/);
  await page.click('#inv-close');
  await sendStatement(page);
  await page.locator('#send-dialog[open]').waitFor();
  await page.evaluate(() => window.appBack());
  await page.click('#chat-back');
  assert.match(await text(page, '#proj-people .mem .last'), /اتفاق 500\.000 · وصله 500\.000/);
});

test('agreement ux: huge amounts never clip, and a short screen keeps the amount and save reachable', async (page) => {
  await carpenter(page);
  await page.setViewportSize({ width: 360, height: 380 });
  await page.click('#mb-other [data-act=agree]');
  await page.fill('#ag-total', '987654321.750');
  const save = await page.locator('#agree-form button[type=submit]').boundingBox();
  assert.ok(save.y >= 0 && save.y + save.height <= 380, 'agreement save on screen: ' + save.y);
  await page.click('#agree-form button[type=submit]');
  await page.click('#mb-actions [data-act=paid]');
  await page.fill('#mv-amount', '987654321.750');
  assert.deepStrictEqual(await clipped(page, '#mv-amount'), []);
  const amount = await page.locator('#mv-amount').boundingBox();
  const keys = await page.locator('#keypad').boundingBox();
  assert.ok(amount.y >= 0 && amount.y + amount.height <= keys.y + 1, `amount ${amount.y + amount.height} keypad ${keys.y}`);
  await page.click('#mv-close');
  assert.deepStrictEqual(await clipped(page, '.agree-sum > div'), []);
  const lines = await page.locator('.agree-sum bdi').evaluateAll((l) => l.map((e) => e.getClientRects().length));
  assert.deepStrictEqual(lines, [1, 1, 1], 'a number broke across lines');
  await page.click('#chat-back');
  for (const height of [740, 480]) {
    await page.setViewportSize({ width: 360, height });
    assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    assert.deepStrictEqual(await clipped(page, '.sumcard strong, .mem .bals, .mem .last'), []);
  }
});

test('agreement ux: list previews stay whole, no stray totals bar, and the add button never sits on an amount', async (page) => {
  await page.setViewportSize({ width: 360, height: 480 });
  const entries = Array.from({ length: 8 }, (_, i) => ({ id: 'u' + i, type: i % 2 ? 'in' : 'out', person: 'محل مواد البناء الحديثة رقم ' + i,
    amount: 987654321750, date: `${MONTH}-05`, note: '' }));
  await load(page, sampleState({ entries }));
  await newList(page, 'البيت');
  await addPerson(page, '#list-add-person', 'نجار');
  await tab(page, 'people');
  assert.strictEqual(await page.locator('#people-bar').isVisible(), false);
  assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  assert.deepStrictEqual(await clipped(page, '#people .last, #people .bals, .owes strong'), []);
  const fab = await page.locator('#tab-add').boundingBox();
  for (const b of await page.locator('#people .bals').all()) {
    const box = await b.boundingBox();
    assert.ok(box.x >= fab.x + fab.width || box.x + box.width <= fab.x, 'amount under the add button');
  }
  await tab(page, 'home');
  assert.strictEqual(await page.locator('#tab-add').isVisible(), false);
});

test('invoice: a number changed elsewhere is shown before anything is sent', async (page) => {
  await android(page, {});
  await load(page, sampleState({
    cats: [{ id: 'p1', name: 'البيت', group: 'project', phone: '962791111111', app: 'wa' }],
    moves: [{ id: 'm1', kind: 'income', amount: 900000, date: `${MONTH}-03`, note: '', cat: 'p1' }],
    version: 7,
  }));
  await tab(page, 'projects');
  await page.locator('#proj-list .proj').filter({ hasText: 'البيت' }).click();
  await drawSpy(page);
  await page.click('#inv-btn');
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k));
    s.cats[0].phone = '962792222222';
    localStorage.setItem(k, JSON.stringify(s));
  }, KEY);
  await page.click('#inv-form button[value=png]');
  assert.deepStrictEqual(await sent(page), []);
  assert.match(await text(page, '#inv-to'), /962792222222/);
  assert.match(await text(page, '#inv-msg'), /تغيّر الرقم/);
});

test('foreign project debts are shown, not zero', async (page) => {
  await load(page, sampleState({
    cats: [{ id: 'p1', name: 'البيت', group: 'project' }],
    members: [{ id: 'n', name: 'نجار', proj: 'p1' }],
    dues: [{ id: 'd1', mem: 'n', kind: 'expense', amount: 1000000, cur: 'USD', date: `${MONTH}-02`, note: '' }],
    version: 5,
  }));
  assert.match(await text(page, '#home-iowe'), /1,000\.000 دولار/);
  await tab(page, 'projects');
  assert.match(await text(page, '#proj-list'), /1,000\.000 دولار/);
  await page.locator('#proj-list .proj').filter({ hasText: 'البيت' }).click();
  assert.match(await text(page, '#grp-owe'), /1,000\.000 دولار/);
});

test('invoice: a project keeps its own number; «للزبون» by default leaks nothing, «كاملة» is asked for', async (page) => {
  await android(page, {});
  const id = 'p1';
  await load(page, sampleState({
    cats: [{ id, name: 'البيت', group: 'project' }],
    members: [{ id: 'n', name: 'نجار', proj: id }],
    dues: [{ id: 'd1', mem: 'n', kind: 'expense', amount: 500000, date: `${MONTH}-02`, note: '' }],
    moves: [{ id: 'm1', kind: 'income', amount: 900000, date: `${MONTH}-03`, note: 'ملاحظة سرية', cat: id },
      { id: 'm2', kind: 'expense', amount: 123000, date: `${MONTH}-04`, note: '', cat: '', proj: id, mem: 'n' }],
    version: 5,
  }));
  await tab(page, 'projects');
  await page.locator('#proj-list .proj').filter({ hasText: 'البيت' }).click();
  await drawSpy(page);
  await page.click('#inv-btn');
  assert.ok(await page.locator('input[name=kind][value=client]').isChecked());
  await page.click('#inv-form button[value=png]');
  assert.deepStrictEqual(await sent(page), []);
  await page.fill('#inv-phone', '0791234567');
  await page.click('#inv-form button[value=png]');
  let drawn = await drawnText(page);
  for (const want of ['البيت', 'دفعة مستلمة', 'مجموع المقبوض منك: 900.000 دينار']) assert.ok(drawn.includes(want), `${want}: ${drawn}`);
  for (const leak of ['نجار', '500.000', '123.000', 'سرية', 'مصروف', 'الصافي']) assert.ok(!drawn.includes(leak), `${leak}: ${drawn}`);
  let state = await stored(page);
  assert.deepStrictEqual([state.version, state.cats[0].phone, state.contacts], [7, '962791234567', undefined]);
  // تغيير الرقم والتطبيق لاحقاً
  await page.click('#inv-change');
  await page.fill('#inv-phone', '0781111111');
  await page.selectOption('#inv-app', 'wab');
  await page.click('#inv-save');
  assert.strictEqual((await stored(page)).cats[0].phone, '962781111111');
  await page.locator('#inv-kind label', { hasText: 'كاملة' }).click();
  page.confirmAnswer = false;
  await page.click('#inv-form button[value=pdf]');
  assert.strictEqual((await sent(page)).length, 1);
  page.confirmAnswer = true;
  await drawnText(page);
  await page.click('#inv-form button[value=pdf]');
  drawn = await drawnText(page);
  for (const want of ['نجار', '500.000', 'له 377.000', 'الصافي النقدي: 777.000 دينار']) assert.ok(drawn.includes(want), `${want}: ${drawn}`);
  assert.deepStrictEqual((await sent(page)).map((c) => [c[2], c[4], c[5]]),
    [['image/png', '962791234567', 'wa'], ['application/pdf', '962781111111', 'wab']]);
  await page.click('#inv-close');
  // تغيير اسم المشروع لا يضيّع رقمه
  await page.locator('#cat-edit-box').evaluate((d) => { d.open = true; });
  await page.fill('#e-name', 'القصر');
  await page.click('#e-save');
  state = await stored(page);
  assert.deepStrictEqual([state.cats[0].name, state.cats[0].phone], ['القصر', '962781111111']);
});

test('projects list: ⋮ pins to the top across restarts, and offers invoice, rename and delete', async (page) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await load(page, sampleState({
    cats: [{ id: 'p1', name: 'القديم', group: 'project' }, { id: 'p2', name: 'الجديد', group: 'project' }],
    moves: [{ id: 'm1', kind: 'expense', amount: 1000, date: `${MONTH}-01`, note: '', cat: 'p1' },
      { id: 'm2', kind: 'expense', amount: 2000, date: `${MONTH}-09`, note: '', cat: 'p2' }],
    version: 4,
  }));
  await tab(page, 'projects');
  const names = () => page.locator('#proj-list .proj .name').allTextContents();
  const menu = async (name) => { await page.locator(`#proj-list [aria-label="خيارات ${name}"]`).click(); await page.locator('#pm-dialog[open]').waitFor(); };
  assert.deepStrictEqual(await names(), ['الجديد', 'القديم']);
  const before = await stored(page);
  await menu('القديم');
  assert.strictEqual(await shown(page), 'projects', 'the menu must not open the project');
  await page.click('#pm-pin');
  assert.deepStrictEqual(await names(), ['القديم', 'الجديد']);
  assert.strictEqual(await page.locator('#proj-list .pin').count(), 1);
  assert.deepStrictEqual(await stored(page), before, 'pinning is a device pref, not data');
  assert.ok(await fits(page));
  await page.reload();
  await tab(page, 'projects');
  assert.deepStrictEqual(await names(), ['القديم', 'الجديد']);
  await menu('القديم');
  assert.strictEqual(await text(page, '#pm-pin'), 'إلغاء التثبيت');
  await page.click('#pm-pin');
  assert.deepStrictEqual(await names(), ['الجديد', 'القديم']);
  assert.strictEqual(await page.locator('#proj-list .pin').count(), 0);
  await menu('القديم');
  await page.click('#pm-invoice');
  assert.ok(await page.locator('#inv-dialog[open] #inv-kind').isVisible());
  assert.match(await text(page, '#inv-title'), /القديم/);
  await page.click('#inv-close');
  await menu('القديم');
  page.confirmAnswer = false;
  await page.click('#pm-delete');
  assert.strictEqual((await stored(page)).cats.length, 2);
  page.confirmAnswer = true;
  await menu('القديم');
  await page.click('#pm-delete');
  assert.deepStrictEqual((await stored(page)).cats.map((c) => c.id), ['p2']);
  assert.match(page.dialogs[page.dialogs.length - 1].message, /حذف المشروع «القديم»/);
  await menu('الجديد');
  await page.click('#pm-rename');
  assert.strictEqual(await shown(page), 'cat');
  assert.strictEqual(await page.inputValue('#e-name'), 'الجديد');
  assert.ok(await page.locator('#e-name').isVisible());
});

// ---------- runner ----------
(async () => {
  if (!fs.existsSync(INDEX)) { console.error(`missing ${INDEX}`); process.exit(2); }
  // بلا لغة UTF-8 يستبدل Chromium أسماء التنزيل العربية بكلمة download
  const browser = await chromium.launch({ env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  let failed = 0;
  for (const t of tests) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, locale: 'ar-JO' });
    const external = [];
    await context.route(/^(https?|wss?):/, (r) => r.abort());
    context.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
    const page = await context.newPage();
    autoNavigate(page);
    // نافذة الاتفاق تظهر لكل عضو جديد: نتخطاها، إلا في اختباراتها
    if (!t.name.startsWith('agreement')) {
      await page.addLocatorHandler(page.locator('#agree-dialog[open]'), () => page.locator('#ag-cancel').click());
    }
    page.setDefaultTimeout(4000);
    page.external = external;
    page.dialogs = [];
    page.confirmAnswer = true;
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', async (d) => {
      page.dialogs.push({ type: d.type(), message: d.message() });
      if (page.confirmAnswer) await d.accept(); else await d.dismiss();
    });
    try {
      await page.goto(URL_);
      await t.fn(page);
      assert.deepStrictEqual(errors, [], `page errors: ${errors.join('; ')}`);
      assert.deepStrictEqual(external, [], `external requests: ${external.join(', ')}`);
      console.log(`PASS  ${t.name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${t.name}\n      ${String(e.message).split('\n').slice(0, 8).join('\n      ')}`);
      if (errors.length) console.log(`      page errors: ${errors.join('; ')}`);
    }
    await context.close();
  }
  await browser.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
