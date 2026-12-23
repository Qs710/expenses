#!/usr/bin/env node
// End-to-end checks for debts/index.html. Run: node debts/test/e2e.js
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');

const INDEX = path.resolve(__dirname, '..', 'index.html');
const URL_ = pathToFileURL(INDEX).href;
const KEY = 'debts-ledger-v1';
const MONTH = '2026-03';
const OTHER = '2026-04';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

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
  for (const r of await rows(page).all()) if (await r.isVisible()) n++;
  return n;
};
const stored = async (page) => JSON.parse(await page.evaluate((k) => localStorage.getItem(k), KEY) || 'null');
const entryCount = async (page) => { const s = await stored(page); return s ? s.entries.length : 0; };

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
test('all spec ids exist, RTL Arabic, CSP meta', async (page) => {
  const ids = ['month', 'sum-salary', 'sum-in', 'sum-out', 'sum-remaining', 'sum-iowe', 'sum-owed', 'salary-input',
    'salary-default', 'salary-save', 'entry-form', 'f-type', 'f-person', 'f-amount', 'f-date', 'f-note', 'f-submit',
    'f-cancel', 'form-error', 'people', 'entries', 'filter', 'export-json', 'export-csv', 'import-file'];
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
  await page.click('#person-clear');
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

test('export JSON and CSV (BOM, formula injection)', async (page) => {
  await setMonth(page, MONTH);
  await setSalary(page, '600', true);
  await add(page, { person: '=HYPERLINK("http://evil.example")', amount: '5', note: '+1+1' });
  await add(page, { person: '@cmd', amount: '6', note: '-2+3' });
  const json = await download(page, '#export-json');
  assert.ok(/\.json$/i.test(json.name), json.name);
  assert.deepStrictEqual(JSON.parse(json.body.replace(/^\uFEFF/, '')), await stored(page));
  const csv = await download(page, '#export-csv');
  assert.ok(/\.csv$/i.test(csv.name), csv.name);
  assert.strictEqual(csv.body.charCodeAt(0), 0xfeff, 'CSV has no BOM');
  const dangerous = csv.body.slice(1).split(/\r?\n/).flatMap((l) => l.match(/(?:^|,)"?[=+@][^,]*|(?:^|,)"?-(?!\d)[^,]*|(?:^|,)"?-\d+[+*\/-][^,]*/g) || []);
  assert.deepStrictEqual(dangerous, [], `unescaped formula cells: ${dangerous.join(' | ')}`);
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

// ---------- runner ----------
(async () => {
  if (!fs.existsSync(INDEX)) { console.error(`missing ${INDEX}`); process.exit(2); }
  const browser = await chromium.launch();
  let failed = 0;
  for (const t of tests) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, locale: 'ar-JO' });
    const external = [];
    await context.route(/^(https?|wss?):/, (r) => r.abort());
    context.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
    const page = await context.newPage();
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
