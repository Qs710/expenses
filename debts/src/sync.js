/* المزامنة: تشفير على الجهاز + نقل إلى Apps Script. بدون DOM. */
(function (root) {
  'use strict';
  var URL_RE = /^https:\/\/script\.google\.com\/(a\/macros\/[A-Za-z0-9.-]+|macros)\/s\/[A-Za-z0-9_-]+\/exec$/;
  var SECRET_RE = /^[A-Za-z0-9_-]{43}$/;

  function toB64(bytes) {
    var s = '', i;
    for (i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromB64(s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); }
  function digest(text) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)); }

  function newSecret() {
    return toB64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // النص الملصوق: رابط فقط (أول جهاز) أو رابط#مفتاح (باقي الأجهزة)
  function parseCode(text) {
    var parts = String(text).replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').split('#');
    if (parts.length > 2 || !URL_RE.test(parts[0])) return null;
    if (parts.length === 2 && !SECRET_RE.test(parts[1])) return null;
    return { url: parts[0], secret: parts[1] || newSecret() };
  }

  function aesKey(secret) {
    return digest('key:' + secret).then(function (h) {
      return crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
    });
  }

  function encrypt(secret, text) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return aesKey(secret).then(function (k) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(text));
    }).then(function (buf) { return toB64(iv) + '.' + toB64(new Uint8Array(buf)); });
  }

  function decrypt(secret, data) {
    var parts = String(data).split('.');
    return aesKey(secret).then(function (k) {
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(parts[0]) }, k, fromB64(parts[1]));
    }).then(function (buf) { return new TextDecoder().decode(buf); });
  }

  // بصمة الرمز: تُحفظ مع آخر نسخة مشتركة بدل الرمز نفسه
  function tag(secret) {
    return digest('base:' + secret).then(function (h) { return toB64(new Uint8Array(h)); });
  }

  function call(cfg, body) {
    var abort = new AbortController();
    var timer = setTimeout(function () { abort.abort(); }, 30000);
    return digest('id:' + cfg.secret).then(function (h) {
      body.id = Array.from(new Uint8Array(h), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
      // text/plain يبقي الطلب «بسيطاً» لأن Apps Script لا يرد على preflight
      return fetch(cfg.url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body), credentials: 'omit', signal: abort.signal
      });
    }).then(function (r) {
      return r.json();
    }).finally(function () { clearTimeout(timer); });
  }

  root.Sync = { parseCode: parseCode, encrypt: encrypt, decrypt: decrypt, call: call, tag: tag };
})(window);
