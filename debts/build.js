'use strict';
// يدمج القالب والأنماط والسكربتات في index.html واحد
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const read = f => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8').replace(/\r\n?/g, '\n');
const inline = (f, tag) => read(f).replace(new RegExp('</(' + tag + ')', 'gi'), '<\\/$1');
const hash = s => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";

const style = inline('style.css', 'style');
const ledger = inline('ledger.js', 'script');
const sync = inline('sync.js', 'script');
const exporter = inline('export.js', 'script');
const contacts = inline('contacts.js', 'script');
const lock = inline('lock.js', 'script');
const book = inline('book.js', 'script');
const custom = inline('custom.js', 'script');
const lists = inline('lists.js', 'script');
// رقم الإصدار من version.json: يُنشر مع الموقع ويقارن به زر «البحث عن تحديثات»
const version = JSON.parse(fs.readFileSync(path.join(__dirname, 'version.json'), 'utf8'));
const app = inline('app.js', 'script').replace('__VERSION_CODE__', String(Number(version.code)));

const parts = {
  '/*STYLE_HASH*/': hash(style),
  '/*SCRIPT_HASHES*/': hash(ledger) + ' ' + hash(sync) + ' ' + hash(exporter) + ' ' + hash(contacts) + ' ' + hash(lock) + ' ' + hash(book) + ' ' + hash(custom) + ' ' + hash(lists) + ' ' + hash(app),
  '/*STYLE*/': style,
  '/*LEDGER*/': ledger,
  '/*SYNC*/': sync,
  '/*EXPORT*/': exporter,
  '/*CONTACTS*/': contacts,
  '/*LOCK*/': lock,
  '/*BOOK*/': book,
  '/*CUSTOM*/': custom,
  '/*LISTS*/': lists,
  '/*APP*/': app
};
let html = read('template.html');
for (const key of Object.keys(parts)) {
  if (!html.includes(key)) throw new Error('missing placeholder ' + key);
}
html = html.replace(/\/\*(STYLE_HASH|SCRIPT_HASHES|STYLE|LEDGER|SYNC|EXPORT|CONTACTS|LOCK|BOOK|CUSTOM|LISTS|APP)\*\//g, m => parts[m]);
fs.writeFileSync(path.join(__dirname, 'index.html'), html);
console.log('index.html', Buffer.byteLength(html), 'bytes');
