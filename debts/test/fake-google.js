'use strict';
// نسخة وهمية من خدمات Apps Script تشغّل apps-script.gs نفسه
const fs = require('fs');
const path = require('path');
const vm = require('vm');

module.exports = function fakeGoogle() {
  const g = { props: {}, files: {}, trashed: {}, locks: 0, ids: 0 };
  let uuid = 0;
  const file = (id) => {
    if (!(id in g.files)) throw new Error('No item with the given ID could be found');
    return { getId: () => id, isTrashed: () => !!g.trashed[id], setContent: (c) => { g.files[id] = c; }, getBlob: () => ({ getDataAsString: () => g.files[id] }) };
  };
  const ctx = {
    LockService: { getScriptLock: () => ({ waitLock() { g.locks++; }, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => g.props[k] || null, setProperty: (k, v) => { g.props[k] = String(v); } }) },
    DriveApp: { getFileById: file, createFile: (n, c) => { const id = 'f' + (++g.ids); g.files[id] = c; return file(id); } },
    Utilities: { getUuid: () => 'uuid-' + (++uuid) },
    ContentService: { MimeType: { JSON: 'j' }, createTextOutput: (t) => ({ setMimeType: () => t }) },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script.gs'), 'utf8'), ctx);
  g.run = (body) => ctx.doPost({ postData: { contents: body } });
  return g;
};
