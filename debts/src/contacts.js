/* جهات الاتصال: قراءة ملف vCard (غير موثوق) وروابط المحادثة. بدون DOM. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ledger.js'));
  else root.Contacts = factory(root.Ledger);
})(typeof window !== 'undefined' ? window : this, function (L) {
  'use strict';

  var MAX_CONTACTS = 2000;
  var MAX_PHONES = 10;
  var MAX_PHONE_TEXT = 40;
  var QP = /;\s*(ENCODING=)?QUOTED-PRINTABLE(?=[;:])/i;

  // يضم الأسطر المطوية (تبدأ بمسافة) وأسطر quoted-printable المنتهية بـ =
  function unfold(text) {
    var out = [], cur = null, soft = false;
    text.split(/\r\n|\r|\n/).forEach(function (line) {
      var qp = false;
      if (cur && soft) {
        cur.push(line);
        qp = true;
      } else if (cur && /^[ \t]/.test(line)) {
        cur.push(line.slice(1));
        qp = cur.qp;
      } else {
        cur = [line];
        cur.qp = qp = QP.test(line.slice(0, 200));
        out.push(cur);
      }
      soft = qp && cur.qp && line.slice(-1) === '=';
      if (soft) cur[cur.length - 1] = cur[cur.length - 1].slice(0, -1);
    });
    return out.map(function (parts) { return parts.join(''); });
  }

  // أول «:» خارج علامات التنصيص يفصل الاسم ومعاملاته عن القيمة
  function split(line) {
    var quoted = false;
    for (var i = 0; i < line.length && i < 500; i++) {
      if (line[i] === '"') quoted = !quoted;
      else if (line[i] === ':' && !quoted) {
        var params = line.slice(0, i).split(';');
        return { name: params[0].replace(/^[^.]*\./, '').trim().toUpperCase(), params: params.slice(1).join(';'), value: line.slice(i + 1) };
      }
    }
    return null;
  }

  function decodeQp(value, charset) {
    var bytes = [];
    value.replace(/=([0-9A-Fa-f]{2})|([\s\S])/g, function (m, hex, ch) {
      if (hex) bytes.push(parseInt(hex, 16));
      else new TextEncoder().encode(ch).forEach(function (b) { bytes.push(b); });
      return '';
    });
    var decoder;
    try { decoder = new TextDecoder(charset); } catch (e) { decoder = new TextDecoder(); }
    return decoder.decode(new Uint8Array(bytes));
  }

  function fieldsOf(value) {
    return value.split(/(?<!\\);/).map(function (v) {
      return v.replace(/\\([\\,;nN])/g, function (m, c) { return c === 'n' || c === 'N' ? ' ' : c; });
    });
  }

  function cleanName(s) { return L.normalizeName(s.replace(/[\u0000-\u001F\u007F]/g, ' ')).slice(0, 100).trim(); }

  // يعيد [{name, phones}] ولا يرمي خطأ مهما كان الملف
  function parseVCard(text) {
    var list = [], card = null;
    if (typeof text !== 'string') return list;
    var lines = unfold(text);
    for (var i = 0; i < lines.length && list.length < MAX_CONTACTS; i++) {
      var p = split(lines[i]);
      if (!p) continue;
      var mark = p.value.trim().toUpperCase();
      if (p.name === 'BEGIN' && mark === 'VCARD') { card = { fn: '', n: '', phones: [] }; continue; }
      if (!card) continue;
      if (p.name === 'END' && mark === 'VCARD') {
        var name = cleanName(card.fn || card.n);
        if (name || card.phones.length) list.push({ name: name, phones: card.phones });
        card = null;
        continue;
      }
      if (p.name !== 'FN' && p.name !== 'N' && p.name !== 'TEL') continue;
      var value = p.value.slice(0, 3000);
      if (QP.test(';' + p.params + ':')) {
        var charset = /CHARSET="?([A-Za-z0-9_-]+)/i.exec(p.params);
        value = decodeQp(value, charset ? charset[1] : 'utf-8');
      }
      if (p.name === 'TEL') {
        var phone = L.normalizeName(value.replace(/^tel:/i, '').replace(/;.*$/, ''));
        if (phone && phone.length <= MAX_PHONE_TEXT && card.phones.length < MAX_PHONES && card.phones.indexOf(phone) === -1) card.phones.push(phone);
      } else if (p.name === 'FN') {
        card.fn = fieldsOf(value).join(';');
      } else {
        var f = fieldsOf(value);
        card.n = [f[3], f[1], f[2], f[0], f[4]].filter(Boolean).join(' ');
      }
    }
    return list;
  }

  // فقط Chrome على أندرويد (ومشتقاته) يسمح بتحديد التطبيق عبر intent://
  function canTargetApp(ua) {
    return /Android/.test(ua) && /Chrome\/\d/.test(ua) && !/; wv\)/.test(ua);
  }

  function chatUrl(phone, app, text, android) {
    if (!/^[1-9]\d{7,14}$/.test(phone)) return null;
    var q = encodeURIComponent(text);
    if (!android) return 'https://wa.me/' + phone + '?text=' + q;
    return 'intent://send/?phone=' + phone + '&text=' + q + '#Intent;scheme=whatsapp;package=' +
      (app === 'wab' ? 'com.whatsapp.w4b' : 'com.whatsapp') + ';end';
  }

  return { parseVCard: parseVCard, canTargetApp: canTargetApp, chatUrl: chatUrl, MAX_CONTACTS: MAX_CONTACTS };
});
