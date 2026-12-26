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

  /* ---------- Google Drive: مجلد التطبيق الخاص (appDataFolder) ---------- */
  // كل رفع ملف جديد safi-<رقم>. إن رفع جهازان نفس الرقم يفوز الأقدم إنشاءً ويعيد الآخر الدمج، فلا يضيع رفع.
  var tokens = null; // (email, refresh) => Promise<token>
  var DRIVE = 'https://www.googleapis.com/drive/v3/files';
  var NAME_RE = /^safi-(\d+)$/;
  var KEEP = 10;
  function setTokens(fn) { tokens = fn; }
  function driveCfg(email) { return { url: 'drive', email: email, secret: 'drive:' + email.toLowerCase() }; }

  function request(cfg, url, options, again) {
    var abort = new AbortController();
    var timer = setTimeout(function () { abort.abort(); }, 30000);
    return tokens(cfg.email, !!again).then(function (token) {
      var headers = Object.assign({ Authorization: 'Bearer ' + token }, options.headers || {});
      return fetch(url, Object.assign({}, options, { headers: headers, credentials: 'omit', signal: abort.signal }));
    }).then(function (r) {
      if (r.status === 401 && !again) return request(cfg, url, options, true);
      if (!r.ok) throw new Error('drive ' + r.status);
      return r;
    }).finally(function () { clearTimeout(timer); });
  }
  function listFiles(cfg, page, all) {
    var url = DRIVE + '?spaces=appDataFolder&pageSize=100&fields=nextPageToken,files(id,name,createdTime)' + (page ? '&pageToken=' + encodeURIComponent(page) : '');
    return request(cfg, url, {}).then(function (r) { return r.json(); }).then(function (j) {
      all = (all || []).concat((j.files || []).filter(function (f) { return NAME_RE.test(f.name); }).map(function (f) {
        return { id: f.id, rev: +NAME_RE.exec(f.name)[1], at: f.createdTime };
      }));
      return j.nextPageToken ? listFiles(cfg, j.nextPageToken, all) : all;
    });
  }
  // الأحدث رقماً، وبين المتساويين الأقدم إنشاءً
  function newest(files) {
    return files.slice().sort(function (a, b) {
      return b.rev - a.rev || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0) || (a.id < b.id ? -1 : 1);
    })[0];
  }
  function upload(cfg, name, data) {
    var edge = 'safi' + newSecret();
    var body = '--' + edge + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify({ name: name, parents: ['appDataFolder'] }) +
      '\r\n--' + edge + '\r\nContent-Type: text/plain\r\n\r\n' + data + '\r\n--' + edge + '--';
    return request(cfg, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + edge }, body: body
    }).then(function (r) { return r.json(); });
  }
  function remove(cfg, id) { return request(cfg, DRIVE + '/' + id, { method: 'DELETE' }).catch(function () { /* يبقى ملف زائد */ }); }

  function driveCall(cfg, body) {
    var store = cfg.email.toLowerCase();
    return listFiles(cfg).then(function (files) {
      var top = newest(files), rev = top ? top.rev : 0;
      if (body.action === 'get') {
        if (!top) return { rev: 0, store: store };
        return request(cfg, DRIVE + '/' + top.id + '?alt=media', {}).then(function (r) { return r.text(); })
          .then(function (data) { return { rev: rev, store: store, data: data }; });
      }
      if (body.rev !== rev) return { error: 'conflict' };
      return upload(cfg, 'safi-' + (rev + 1), body.data).then(function (made) {
        return listFiles(cfg).then(function (after) {
          var winner = newest(after.filter(function (f) { return f.rev === rev + 1; }));
          if (winner && winner.id !== made.id) return remove(cfg, made.id).then(function () { return { error: 'conflict' }; });
          return Promise.all(after.filter(function (f) { return f.rev <= rev + 1 - KEEP; }).map(function (f) { return remove(cfg, f.id); }))
            .then(function () { return { rev: rev + 1, store: store }; });
        });
      });
    });
  }

  function call(cfg, body) {
    if (cfg.url === 'drive') return driveCall(cfg, body);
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

  root.Sync = { setTokens: setTokens, driveCfg: driveCfg, parseCode: parseCode, encrypt: encrypt, decrypt: decrypt, call: call, tag: tag };
})(window);
