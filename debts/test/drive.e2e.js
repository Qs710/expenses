// مزامنة Drive بين «هاتفين» مقابل Drive وهمي في الذاكرة: node test/drive.e2e.js
const assert = require('assert/strict');
const path = require('path');
const { chromium } = require('playwright');
const URL = 'file://' + path.join(__dirname, '..', 'index.html');

(async () => {
  const browser = await chromium.launch();
  let files = [], seq = 0, expired = false;
  const drive = async (route) => {
    const req = route.request(), url = new global.URL(req.url());
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,DELETE' };
    const reply = (status, body) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return reply(204, '');
    const token = (await req.headerValue('authorization')) || '';
    if (expired && token === 'Bearer old') return reply(401, {});
    if (url.pathname.startsWith('/upload/')) {
      const parts = req.postData().split(/\r\n--safi[\w-]+(?:--)?/);
      const name = JSON.parse(parts[0].split('\r\n\r\n')[1]).name;
      const made = { id: 'f' + (++seq), name, createdTime: new Date(Date.UTC(2026, 0, 1) + seq * 1000).toISOString(), data: parts[1].split('\r\n\r\n')[1] };
      files.push(made);
      return reply(200, { id: made.id });
    }
    const id = url.pathname.split('/files/')[1];
    if (id && req.method() === 'DELETE') { files = files.filter((f) => f.id !== id); return reply(204, ''); }
    if (id) return reply(200, files.find((f) => f.id === id).data);
    return reply(200, { files: files.map(({ id, name, createdTime }) => ({ id, name, createdTime })) });
  };
  const errors = [];
  async function phone(token) {
    const context = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: 'ar-JO' });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.route('https://www.googleapis.com/**', drive);
    await page.addInitScript((first) => {
      window.tokenCalls = [];
      window.AndroidApp = new Proxy({}, {
        get: (t, name) => {
          if (name === 'installUpdate' || name === 'setWidget') return undefined;
          if (name === 'drivePick') return () => setTimeout(() => window.onDriveAccount('Someone@gmail.com'), 0);
          if (name === 'driveToken') return (id, email, refresh) => {
            window.tokenCalls.push(refresh);
            setTimeout(() => window.onDriveToken(id, refresh ? 'new' : first, ''), 0);
          };
          return () => '';
        },
      });
    }, token);
    await page.goto(URL);
    return page;
  }
  const add = async (p, person, amount) => {
    await p.locator('#menu [data-go="form"]').evaluate((b) => b.click());
    await p.selectOption('#f-type', 'in');
    await p.fill('#f-person', person);
    await p.fill('#f-amount', amount);
    await p.click('#f-submit');
  };
  const openSync = (p) => p.locator('#menu [data-go="sync"]').evaluate((b) => b.click());
  const synced = (p) => p.waitForFunction(() => document.querySelector('#sync-status').textContent.startsWith('✓'), null, { timeout: 8000 });
  const people = async (p) => (await p.locator('#people [data-person]').evaluateAll((r) => r.map((x) => x.dataset.person))).sort();

  const a = await phone('old');
  await add(a, 'أحمد', '10');
  assert.equal(await a.locator('#menu [data-go="sync"]').evaluate((e) => e.hidden), false);
  await openSync(a);
  assert.equal(await a.locator('#sync-off').isVisible(), false, 'no link box on Android');
  await a.click('#drive-pick');
  await synced(a);
  assert.equal(await a.textContent('#drive-email'), 'Someone@gmail.com');
  assert.equal(files.length, 1);

  const b = await phone('old');
  await add(b, 'سامي', '7');
  await openSync(b);
  await b.click('#drive-pick');
  await b.locator('#link-merge').click();
  await synced(b);
  assert.deepEqual(await people(b), ['أحمد', 'سامي'].sort());

  // رمز منتهٍ: يُطلب غيره مرة واحدة وتنجح المزامنة
  expired = true;
  await a.click('#drive-now');
  await a.waitForFunction(() => document.querySelectorAll('#people [data-person]').length === 2, null, { timeout: 8000 });
  assert.ok((await a.evaluate(() => window.tokenCalls)).includes(true));

  // جهازان يرفعان معاً: لا يضيع شيء
  await Promise.all([add(a, 'ليلى', '1'), add(b, 'وليد', '2')]);
  await a.waitForTimeout(4000);
  for (const p of [a, b, a]) { await openSync(p); await p.click('#drive-now'); await synced(p); await p.waitForTimeout(500); }
  assert.equal((await people(a)).length, 4);
  assert.equal((await people(b)).length, 4);
  assert.ok(files.length <= 10, `old versions are pruned: ${files.length}`);
  assert.ok(!files.some((f) => f.data.includes('ليلى')), 'data is not stored as plain text');

  // فصل
  await openSync(a);
  await a.click('#drive-disconnect');
  await a.locator('#drive-off').waitFor({ state: 'visible' });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('drive e2e passed');
})().catch((e) => { console.error(e); process.exit(1); });
