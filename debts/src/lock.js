/* قفل التطبيق: رمز سري أو نمط، وبصمة على أندرويد.
   قفل شاشة فقط: لا يشفّر البيانات، ولا يدخل في المزامنة ولا النسخ الاحتياطية. */
(function () {
  'use strict';
  var KEY = 'debts-ledger-v1-lock';
  var MAX_TRIES = 5, WAIT = 30000, ROUNDS = 100000;
  var A = window.AndroidApp || null;
  var mode = '';      // '' | 'unlock' | 'verify' | 'set1' | 'set2'
  var kind = 'pin';
  var first = '';     // الإدخال الأول عند تعيين رمز
  var done = null;    // ما بعد التحقق
  var busy = false, asking = false, hiddenAt = 0, hiddenUp = 0;
  var dots = [], drawing = false, moved = false;

  function $(id) { return document.getElementById(id); }
  function config() {
    try {
      var c = JSON.parse(localStorage.getItem(KEY));
      return c && (c.type === 'pin' || c.type === 'pattern') && c.hash && c.salt ? c : null;
    } catch (e) { return null; }
  }
  function store(c) {
    try {
      if (c) localStorage.setItem(KEY, JSON.stringify(c));
      else localStorage.removeItem(KEY);
      if (window.onLockChange) window.onLockChange();
      return true;
    } catch (e) { return false; }
  }
  function hex(bytes) {
    return Array.prototype.map.call(new Uint8Array(bytes), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
  }
  function derive(secret, salt) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']).then(function (key) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: ROUNDS }, key, 256);
    }).then(hex);
  }
  function canBio() {
    try { return !!(A && A.canBiometric && A.canBiometric()); } catch (e) { return false; }
  }
  // ساعة لا تتأثر بتغيير وقت الهاتف
  function mono() { return A && A.uptime ? Number(A.uptime()) : performance.now(); }
  // ما تبقى من الانتظار بعد المحاولات الخاطئة، بالأشد من الساعتين
  function waitLeft(c) {
    var dur = c.dur || WAIT, wall = (c.until || 0) - Date.now(), up = (c.untilUp || 0) - mono();
    if (wall > dur) { wall = dur; c.until = Date.now() + dur; store(c); }
    if (!(up > 0 && up <= dur)) up = 0;
    return Math.max(wall, up, 0);
  }
  function clearFails(c) { c.fails = c.strikes = c.until = c.untilUp = c.dur = 0; store(c); }

  function message(text, isError) {
    $('lock-msg').textContent = text;
    $('lock-msg').classList.toggle('error', !!isError);
  }

  /* ---------- النمط ---------- */
  function drawPattern() {
    var nodes = $('lock-grid').querySelectorAll('button');
    Array.prototype.forEach.call(nodes, function (b) { b.classList.toggle('on', dots.indexOf(+b.dataset.dot) !== -1); });
    $('lock-line').setAttribute('points', dots.map(function (d) { return (d % 3 * 100 + 50) + ',' + (Math.floor(d / 3) * 100 + 50); }).join(' '));
  }
  function addDot(d) {
    if (dots.indexOf(d) !== -1) return false;
    var last = dots[dots.length - 1];
    // القفز فوق نقطة يضمها، مثل قفل الهاتف
    if (last !== undefined) {
      var r = last % 3 + d % 3, c = Math.floor(last / 3) + Math.floor(d / 3);
      var mid = c / 2 * 3 + r / 2;
      if (r % 2 === 0 && c % 2 === 0 && dots.indexOf(mid) === -1) dots.push(mid);
    }
    dots.push(d);
    drawPattern();
    return true;
  }
  function clearPattern() { dots = []; moved = false; drawPattern(); }
  function dotAt(ev) {
    var t = document.elementFromPoint(ev.clientX, ev.clientY);
    return t && t.dataset && t.dataset.dot !== undefined && $('lock-grid').contains(t) ? +t.dataset.dot : null;
  }

  /* ---------- النافذة ---------- */
  function show(newMode, newKind) {
    mode = newMode;
    kind = newKind;
    var unlock = mode === 'unlock';
    $('lock-title').textContent = unlock ? 'التطبيق مقفل' : mode === 'verify' ? 'أدخل القفل الحالي'
      : (mode === 'set1' ? '' : 'أعد ') + (kind === 'pin' ? (mode === 'set1' ? 'رمز جديد (4 إلى 8 أرقام)' : 'إدخال الرمز') : (mode === 'set1' ? 'ارسم نمطاً جديداً (4 نقاط أو أكثر)' : 'رسم النمط'));
    $('lock-pin-box').hidden = kind !== 'pin';
    $('lock-pattern-box').hidden = kind !== 'pattern';
    var c = config();
    $('lock-bio').hidden = !(unlock && c && c.bio && canBio());
    $('lock-cancel').hidden = unlock;
    $('lock-forgot').hidden = !unlock;
    $('lock-pin').value = '';
    clearPattern();
    message('');
    document.documentElement.classList.toggle('locked', unlock);
    if (!$('lock-dialog').open) $('lock-dialog').showModal();
    if (kind === 'pin') $('lock-pin').focus();
  }
  function hide() {
    mode = '';
    done = null;
    first = '';
    document.documentElement.classList.remove('locked');
    $('lock-pin').value = '';
    clearPattern();
    if ($('lock-dialog').open) $('lock-dialog').close();
  }

  // نافذة تُفتح بعد القفل تصعد فوقه، فنغلقها. المفتوحة قبله تبقى تحته كما هي
  new MutationObserver(function (list) {
    if (mode !== 'unlock') return;
    list.forEach(function (m) {
      var d = m.target;
      if (d.tagName === 'DIALOG' && d.id !== 'lock-dialog' && d.open) d.close('cancel');
    });
  }).observe(document.body, { attributes: true, attributeFilter: ['open'], subtree: true });
  var ask = window.confirm, askText = window.prompt;
  window.confirm = function (text) { return mode === 'unlock' ? false : ask.call(window, text); };
  window.prompt = function (text, value) { return mode === 'unlock' ? null : askText.call(window, text, value); };

  function lock() {
    var c = config();
    if (!c || mode === 'unlock') return;
    done = null;
    show('unlock', c.type);
    askBio();
  }

  function askBio() {
    var c = config();
    if (mode !== 'unlock' || !c || !c.bio || !canBio() || asking || document.hidden) return;
    asking = true;
    A.biometric();
  }
  window.onBiometric = function (ok) {
    if (!asking) return;
    asking = false;
    if (ok && mode === 'unlock') {
      var c = config();
      if (c) clearFails(c);
      hide();
    }
  };

  function check(secret) {
    var c = config();
    if (!c) { hide(); return; }
    var wait = Math.ceil(waitLeft(c) / 1000);
    if (wait > 0) { message('محاولات كثيرة. انتظر ' + wait + ' ثانية.', true); clearPattern(); return; }
    busy = true;
    derive(secret, c.salt).then(function (hash) {
      busy = false;
      if (!mode) return;
      if (hash === c.hash) {
        clearFails(c);
        var next = done;
        hide();
        if (next) next();
        return;
      }
      c.fails = (c.fails || 0) + 1;
      var blockedNow = c.fails >= MAX_TRIES;
      if (blockedNow) {
        c.fails = 0;
        c.strikes = (c.strikes || 0) + 1;
        c.dur = Math.min(WAIT * Math.pow(2, c.strikes - 1), 3600000);
        c.until = Date.now() + c.dur;
        c.untilUp = mono() + c.dur;
      }
      store(c);
      $('lock-pin').value = '';
      clearPattern();
      message(blockedNow ? 'محاولات كثيرة. انتظر ' + Math.ceil(c.dur / 1000) + ' ثانية.' : (kind === 'pin' ? 'الرمز غير صحيح.' : 'النمط غير صحيح.'), true);
    }, function () { busy = false; message('تعذّر التحقق على هذا المتصفح.', true); });
  }

  function save(secret) {
    var salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    var old = config();
    busy = true;
    derive(secret, salt).then(function (hash) {
      busy = false;
      if (mode !== 'set2') return;
      var ok = store({ type: kind, salt: salt, hash: hash, bio: !!(old && old.bio), after: old ? old.after : 60 });
      hide();
      render(ok ? 'تم تفعيل القفل. لا تنسَه.' : 'تعذّر الحفظ.');
    }, function () { busy = false; message('تعذّر الحفظ على هذا المتصفح.', true); });
  }

  function submit(secret) {
    if (busy || !mode) return;
    if (mode === 'unlock' || mode === 'verify') { check(secret); return; }
    var valid = kind === 'pin' ? /^\d{4,8}$/.test(secret) : secret.length >= 4;
    if (!valid) { clearPattern(); message(kind === 'pin' ? 'الرمز من 4 إلى 8 أرقام.' : 'صِل 4 نقاط على الأقل.', true); return; }
    if (mode === 'set1') { first = secret; show('set2', kind); return; }
    if (secret !== first) { show('set1', kind); message('لم يتطابق الإدخالان. ابدأ من جديد.', true); return; }
    save(secret);
  }

  function pinValue() {
    return $('lock-pin').value
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); });
  }

  // أي تغيير على قفل موجود يطلب القفل الحالي أولاً
  function guarded(action) {
    var c = config();
    if (!c) { action(); return; }
    show('verify', c.type);
    done = action;
  }

  /* ---------- شاشة الإعداد ---------- */
  function render(note) {
    var c = config();
    $('lock-state').textContent = c ? 'القفل مفعّل (' + (c.type === 'pin' ? 'رمز سري' : 'نمط') + (c.bio && canBio() ? ' + بصمة' : '') + ').' : 'القفل غير مفعّل.';
    $('lock-off').hidden = $('lock-now').hidden = $('lock-after-row').hidden = !c;
    $('lock-bio-row').hidden = !c || !canBio();
    $('lock-use-bio').checked = !!(c && c.bio);
    $('lock-after').value = String(c ? c.after : 60);
    $('lock-note').textContent = note || '';
  }

  $('lock-set-pin').addEventListener('click', function () { guarded(function () { show('set1', 'pin'); }); });
  $('lock-set-pattern').addEventListener('click', function () { guarded(function () { show('set1', 'pattern'); }); });
  $('lock-off').addEventListener('click', function () {
    guarded(function () { render(store(null) ? 'أُلغي القفل.' : 'تعذّر الحفظ.'); });
  });
  $('lock-now').addEventListener('click', lock);
  $('lock-use-bio').addEventListener('change', function () {
    var want = $('lock-use-bio').checked;
    render();
    guarded(function () {
      var c = config();
      if (!c) return;
      c.bio = want;
      store(c);
      render(want ? 'تم تفعيل البصمة.' : 'أُوقفت البصمة.');
    });
  });
  $('lock-after').addEventListener('change', function () {
    var value = +$('lock-after').value;
    render();
    guarded(function () {
      var c = config();
      if (!c) return;
      c.after = value;
      store(c);
      render('تم الحفظ.');
    });
  });

  $('lock-form').addEventListener('submit', function (e) { e.preventDefault(); submit(pinValue()); });
  $('lock-grid').addEventListener('pointerdown', function (e) {
    var d = dotAt(e);
    if (d === null || busy) return;
    e.preventDefault();
    drawing = true;
    moved = false;
    if (e.target.releasePointerCapture && e.target.hasPointerCapture(e.pointerId)) e.target.releasePointerCapture(e.pointerId);
    addDot(d);
  });
  document.addEventListener('pointermove', function (e) {
    if (!drawing) return;
    var d = dotAt(e);
    if (d !== null && addDot(d)) moved = true;
  });
  // السحب يُنهي النمط عند رفع الإصبع؛ النقر المتقطع ينتهي بزر «تم»
  document.addEventListener('pointerup', function () {
    if (!drawing) return;
    drawing = false;
    if (moved) submit(dots.join(''));
  });
  document.addEventListener('pointercancel', function () { drawing = false; });
  // لوحة المفاتيح وقارئ الشاشة (النقر بالمؤشر عولج في pointerdown)
  $('lock-grid').addEventListener('click', function (e) {
    if (e.detail === 0 && e.target.dataset.dot !== undefined) addDot(+e.target.dataset.dot);
  });
  $('lock-done').addEventListener('click', function () { submit(dots.join('')); });
  $('lock-clear').addEventListener('click', function () { clearPattern(); message(''); });
  $('lock-bio').addEventListener('click', function () { asking = false; askBio(); });
  $('lock-cancel').addEventListener('click', function () { hide(); render(); });
  $('lock-dialog').addEventListener('cancel', function (e) { if (mode === 'unlock') e.preventDefault(); });
  $('lock-dialog').addEventListener('close', function () {
    if ($('lock-dialog').open) return;
    if (mode === 'unlock') $('lock-dialog').showModal();
    else if (mode) { mode = ''; done = null; render(); }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); hiddenUp = mono(); return; }
    var c = config();
    if (c && hiddenAt) {
      var wall = Date.now() - hiddenAt;
      // وقت سالب يعني أن ساعة الهاتف أُرجعت
      if (wall < 0 || Math.max(wall, mono() - hiddenUp) >= (c.after || 0) * 1000) lock();
    }
    hiddenAt = 0;
    askBio();
  });

  window.Lock = { locked: function () { return mode === 'unlock'; } };
  render();
  lock();
})();
