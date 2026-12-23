'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fakeGoogle = require('./fake-google.js');

const ME = 'a'.repeat(64), OTHER = 'b'.repeat(64);
const call = (g, body) => JSON.parse(g.run(typeof body === 'string' ? body : JSON.stringify(body)));
const put = (g, rev, data = 'x', id = ME) => call(g, { id, action: 'put', rev, data });
const get = (g, id = ME) => call(g, { id, action: 'get' });

test('put/get keeps a stable random store id', () => {
  const g = fakeGoogle();
  const first = put(g, 0);
  assert.equal(first.rev, 1);
  assert.ok(first.store);
  assert.deepEqual(put(g, 1, 'y'), { rev: 2, store: first.store });
  assert.deepEqual(get(g), { store: first.store, rev: 2, data: 'y' });
  assert.deepEqual(put(g, 1), { error: 'conflict' });
});

test('a file rolled back in Drive gets a new store id', () => {
  const g = fakeGoogle();
  const { store } = put(g, 0);
  const old = g.files.f1;
  put(g, 1, 'y');
  g.files.f1 = old;
  const r = get(g);
  assert.equal(r.rev, 1);
  assert.notEqual(r.store, store);
  assert.equal(get(g).store, r.store);
});

test('trashed or deleted file is replaced by a new one with a new store', () => {
  for (const kill of [(g) => { g.trashed.f1 = true; }, (g) => { delete g.files.f1; }]) {
    const g = fakeGoogle();
    const { store } = put(g, 0);
    kill(g);
    assert.deepEqual(get(g), { rev: 0, data: null });
    const r = put(g, 0, 'z');
    assert.equal(r.rev, 1);
    assert.notEqual(r.store, store);
    assert.equal(g.props.file, 'f2');
    assert.equal(get(g).data, 'z');
    assert.deepEqual(get(g, OTHER), { error: 'forbidden' });
  }
});

test('too big data gets its own error', () => {
  const g = fakeGoogle();
  assert.deepEqual(put(g, 0, 'x'.repeat(5000001)), { error: 'too-big' });
  assert.deepEqual(put(g, 0, 'x'.repeat(6000000)), { error: 'too-big' });
  assert.equal(put(g, 0, 'x'.repeat(5000000)).rev, 1);
});

test('bad or foreign requests never take the lock', () => {
  const g = fakeGoogle();
  put(g, 0);
  g.locks = 0;
  for (const bad of ['junk', 'null', '{"id":"x"}', { id: ME, action: 'nope' }, { id: ME, action: 'put', rev: 0 },
    { id: ME, action: 'put', rev: '1', data: 'x' }, 'x'.repeat(6000000)]) assert.ok(call(g, bad).error);
  assert.deepEqual(get(g, OTHER), { error: 'forbidden' });
  assert.equal(g.locks, 0);
});

test('owner is checked again inside the lock', () => {
  const g = fakeGoogle();
  let reads = 0;
  // المالك يظهر بين الفحصين (جهاز آخر سبقنا)
  Object.defineProperty(g.props, 'owner', { get: () => (++reads > 1 ? OTHER : undefined), set() {} });
  assert.deepEqual(put(g, 0), { error: 'forbidden' });
  assert.equal(Object.keys(g.files).length, 0);
});
