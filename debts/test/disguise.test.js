const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { out, ICONS, COLORS } = require('../android/gen-disguise.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('ملفات التخصيص المولّدة محدّثة (node android/gen-disguise.js)', () => {
  for (const [file, text] of Object.entries(out)) assert.equal(read(file), text, file);
});

test('alias واحد مفعّل هو الأصلي، ولكل أيقونة ولون alias', () => {
  assert.ok(ICONS.length >= 20);
  assert.equal(COLORS.length, 12);
  const aliases = read('android/AndroidManifest.xml').match(/<activity-alias[^>]*>/g);
  assert.equal(aliases.length, ICONS.length * COLORS.length + 1);
  const on = aliases.filter((a) => a.includes('android:enabled="true"'));
  assert.equal(on.length, 1);
  assert.match(on[0], /android:name="\.MainActivity"/);
  // Disguise.current يفصل الاسم عند «_»
  for (const [key] of [...ICONS, ...COLORS]) assert.match(key, /^[a-z]+$/);
  assert.ok(!ICONS.some(([key]) => /pig|piggy/.test(key)));
});
