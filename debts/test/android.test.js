'use strict';
// لا محاكي هنا: فحص لمصدر جافا على ما لا تغطيه اختبارات الصفحة
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const java = fs.readFileSync(path.join(__dirname, '../android/java/AppActivity.java'), 'utf8');
const handler = (name) => java.slice(java.indexOf(`boolean ${name}(`), java.indexOf(`boolean ${name}(`) + 900);

test('page dialogs are tracked and refused once the app has stopped', () => {
  for (const name of ['onJsConfirm', 'onJsAlert', 'onJsPrompt']) {
    assert.ok(java.includes(`boolean ${name}(`), name);
    assert.match(handler(name), /if \(stopped\) \{\s*result\.(cancel|confirm)\(\);[\s\S]*?track\(/, name);
  }
  assert.match(java, /onStart\(\) \{\s*super\.onStart\(\);\s*stopped = false;/);
  assert.match(java, /onStop\(\) \{\s*super\.onStop\(\);\s*stopped = true;/);
});

test('cached statements are cleared on startup and after a failed save', () => {
  assert.match(java, /cleanCache\(pendingSave\);/);
  assert.match(java, /new Thread\([\s\S]{0,300}"shared"/);
  assert.match(java, /clearPending\(\);\s*toast\("تعذّر تجهيز الملف"\)/);
});

test('a permanent contacts refusal is reported to the page', () => {
  assert.match(java, /shouldShowRequestPermissionRationale\(android\.Manifest\.permission\.READ_CONTACTS\)/);
});
