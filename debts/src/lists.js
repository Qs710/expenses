/* واجهة القوائم: الأقسام والأشخاص وسجل كل شخص وإرسال كشفه (docs/design-lists.md). المنطق في ledger.js */
window.Lists = function (c) {
  'use strict';
  var L = c.L, X = c.X, A = c.A, C = c.C, $ = c.$, el = c.el, num = c.num;

  var listId = null;
  var shown = '';      // سجل الشخص المعروض وعدد حركاته   // قائمة شاشة القسم
  var secId = null;    // القسم المفتوح
  var memId = null;    // سجل الشخص المفتوح
  var more = false;    // «المزيد» في سجل الشخص

  var MAX_SHOWN = 100, MAX_PHONE_CONTACTS = 5000;
  var SMS_MAX = 260, TEXT_MAX = 2000;
  var TYPES = { theirs: 'له عليّ', paid: 'دفعت له', mine: 'لي عليه', got: 'قبضت منه' };

  function list(key) { return c.state()[key] || []; }
  function byId(key, id) { return list(key).filter(function (x) { return x.id === id; })[0]; }
  function cat(id) { return byId('cats', id); }
  function button(cls, text, fn, label) {
    var b = el('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', fn);
    return b;
  }
  function empty(box, text) { box.append(el('p', 'empty', text)); }
  function apply(res) {
    if (!res.ok) return res.error;
    var err = c.save(res.state);
    if (!err) c.render();
    return err;
  }
  function changed(state) { return apply({ ok: true, state: state }); }
  function say(id, text, isError) {
    $(id).textContent = text || '';
    $(id).classList.toggle('error', !!isError);
  }

  // «باقي له 40.000» / «باقي لي عنده» / «مسدد»
  function balanceNode(balance, cur) {
    var node = el('span', 'bal ' + (balance > 0 ? 'owe-t' : balance < 0 ? 'owed-t' : 'zero-t'));
    if (!balance) node.textContent = 'مسدد';
    else {
      node.append(balance > 0 ? 'باقي له ' : 'باقي لي عنده ', num(Math.abs(balance)));
      if (cur && cur !== 'JOD') node.append(' ' + L.CURRENCIES[cur]);
    }
    return node;
  }
  function balancesNode(cur) {
    var box = el('span', 'bals');
    var keys = Object.keys(cur).filter(function (k) { return cur[k].balance; });
    if (!keys.length) box.append(balanceNode(0));
    keys.forEach(function (k) { box.append(balanceNode(cur[k].balance, k)); });
    return box;
  }
  function personRow(m, fn) {
    var row = button('person mem', '', fn);
    row.dataset.member = m.id;
    row.dataset.initial = Array.from(m.name)[0];
    var stats = L.memberStats(c.state(), m.id);
    c.setAvatar(row, m.name);
    var who = el('span', 'who');
    who.append(el('bdi', 'name', m.name));
    var records = L.memberRecords(c.state(), m.id), last = records[records.length - 1];
    var line = el('small', 'last');
    var agreed = {};
    records.forEach(function (r) { if (r.deal) agreed[r.cur] = (agreed[r.cur] || 0) + r.amount; });
    if (Object.keys(agreed).length) {
      Object.keys(agreed).forEach(function (cur, i) {
        line.append((i ? ' · ' : '') + 'اتفاق ', num(agreed[cur]), ' · وصله ', num(stats.cur[cur].paid));
        if (cur !== 'JOD') line.append(' ' + L.CURRENCIES[cur]);
      });
    } else if (last) {
      line.append((last.deal ? 'اتفاق' : TYPES[last.type]) + ' ', num(last.amount));
      if (last.cur !== 'JOD') line.append(' ' + L.CURRENCIES[last.cur]);
    } else line.textContent = 'لا حركات بعد';
    if (stats.cost && !Object.keys(agreed).length) line.append(' · الكلفة ', num(stats.cost));
    if (m.client) line.prepend('زبون · ');
    who.append(line);
    row.append(who, balancesNode(stats.cur));
    return row;
  }
  function totalsLine(roll) {
    var line = el('small', 'roll');
    line.append('الكلفة ', num(roll.cost));
    Object.keys(roll.foreignCost).forEach(function (k) { line.append(' · الكلفة ', num(roll.foreignCost[k]), ' ' + L.CURRENCIES[k]); });
    if (roll.owe) line.append(' · باقي للناس ', num(roll.owe, 'owe-t'));
    if (roll.claim) line.append(' · باقي لي ', num(roll.claim, 'owed-t'));
    Object.keys(roll.foreign).forEach(function (k) {
      var f = roll.foreign[k];
      if (f.owe) line.append(' · باقي للناس ', num(f.owe, 'owe-t'), ' ' + L.CURRENCIES[k]);
      if (f.claim) line.append(' · باقي لي ', num(f.claim, 'owed-t'), ' ' + L.CURRENCIES[k]);
    });
    return line;
  }
  function peopleCount(n) { return n === 1 ? 'شخص واحد' : n === 2 ? 'شخصان' : n + (n <= 10 ? ' أشخاص' : ' شخصاً'); }

  /* ---------- داخل صفحة القائمة ---------- */
  function renderList(id) {
    listId = id;
    var state = c.state(), box = $('proj-people');
    var sections = list('sections').filter(function (x) { return x.proj === id; });
    var members = list('members').filter(function (x) { return x.proj === id; });
    box.replaceChildren();
    $('proj-count').textContent = members.length || '';
    // «عليك للعمال» في البطاقة، و«باقي لك» والكلفة في التفاصيل
    var roll = L.listRoll(state, id);
    [['grp-owe', roll.owe, 'owe-t'], ['grp-claim', roll.claim, 'owed-t']].forEach(function (x) {
      $(x[0]).className = x[1] ? x[2] : 'zero-t';
      $(x[0]).replaceChildren(num(x[1]));
    });
    $('grp-claim-row').hidden = !roll.claim;
    // ديون العملات الأخرى تظهر مع رقمها، لا «0.000» وحده
    Object.keys(roll.foreign).forEach(function (cur) {
      [['grp-owe', roll.foreign[cur].owe], ['grp-claim', roll.foreign[cur].claim]].forEach(function (x) {
        if (!x[1]) return;
        var line = el('small', 'fx');
        line.append(c.num(x[1]), ' ' + L.CURRENCIES[cur]);
        $(x[0]).append(line);
        if (x[0] === 'grp-claim') $('grp-claim-row').hidden = false;
      });
    });
    var foreign = Object.keys(roll.foreignCost).length || Object.keys(roll.foreign).length;
    // الأرصدة بالدينار ظاهرة أعلاه، فلا تتكرر هنا
    $('grp-cost').replaceChildren(roll.cost || foreign ? totalsLine({ cost: roll.cost, foreignCost: roll.foreignCost, owe: 0, claim: 0, foreign: roll.foreign }) : '');
    sections.forEach(function (s) {
      var r = L.sectionRoll(state, s.id);
      var card = button('proj sec', '', function () { openSection(s.id); });
      card.dataset.section = s.id;
      var head = el('b');
      // قسم فارغ: سطر واحد بلا أصفار
      var bare = !r.people && !r.cost && !r.owe && !r.claim && !Object.keys(r.foreignCost).length && !Object.keys(r.foreign).length;
      head.append(el('bdi', 'name', s.name), el('span', 'count', r.people ? peopleCount(r.people) : 'لا أشخاص بعد'));
      card.append(head);
      if (!bare) card.append(totalsLine(r));
      box.append(card);
      var inside = members.filter(function (m) { return m.sec === s.id; });
      if (inside.length) {
        var group = el('div', 'card sec-members');
        inside.forEach(function (m) { group.append(personRow(m, function () { openMember(m.id); })); });
        box.append(group);
      }
    });
    var loose = members.filter(function (m) { return !m.sec; });
    if (loose.length) {
      var wrap = el('div', 'card people-card');
      if (sections.length) wrap.append(el('small', 'cap', 'بلا قسم'));
      loose.forEach(function (m) { wrap.append(personRow(m, function () { openMember(m.id); })); });
      box.append(wrap);
    }
  }

  /* ---------- صفحة القسم ---------- */
  function openSection(id) {
    var s = byId('sections', id);
    if (!s) return;
    secId = id;
    listId = s.proj;
    renderSection();
    c.go('section');
  }
  function renderSection() {
    if (!secId) return;
    var s = byId('sections', secId);
    if (!s) {
      secId = null;
      if (c.view() === 'section') back();
      return;
    }
    listId = s.proj;
    var state = c.state(), parent = cat(s.proj);
    $('sec-back-text').textContent = parent ? parent.name : 'المشروع';
    $('sec-title').textContent = s.name;
    $('sec-roll').replaceChildren(totalsLine(L.sectionRoll(state, s.id)));
    var box = $('sec-people');
    box.replaceChildren();
    var members = list('members').filter(function (m) { return m.sec === s.id; });
    members.forEach(function (m) { box.append(personRow(m, function () { openMember(m.id); })); });
    if (!members.length) empty(box, 'أضف أشخاصاً أو محلات لهذا القسم.');
    var loose = list('moves').filter(function (m) { return !m.mem && m.sec === s.id; });
    var moves = $('sec-moves');
    moves.replaceChildren();
    L.movesList(state).filter(function (m) { return !m.mem && m.sec === s.id; }).forEach(function (m) { moves.append(c.moveRow(m, s.proj)); });
    $('sec-moves-box').hidden = !loose.length;
  }
  $('sec-back').addEventListener('click', function () { back(); });
  $('sec-add-person').addEventListener('click', function () { openPerson(listId, secId); });
  $('sec-add-expense').addEventListener('click', function () { c.add('expense', { cat: listId, sec: secId }); });
  $('sec-rename').addEventListener('click', function () { openSecDialog(secId); });
  $('sec-delete').addEventListener('click', function () {
    var s = byId('sections', secId);
    if (!s || !confirm('حذف القسم «' + s.name + '»؟ أشخاصه ومصاريفه تبقى في المشروع بلا قسم.')) return;
    c.sync();
    var gone = secId;
    secId = null;
    if (changed(L.removeSection(c.state(), gone))) secId = gone;
    else c.openList(s.proj);
  });

  /* ---------- اسم القسم ---------- */
  var secEdit = '';
  function openSecDialog(id) {
    var s = id && byId('sections', id);
    secEdit = s ? s.id : '';
    $('sd-title').textContent = s ? 'تغيير اسم القسم' : 'قسم جديد';
    $('sd-name').value = s ? s.name : '';
    say('sd-msg', '');
    $('sec-dialog').showModal();
    c.guard();
    $('sd-name').focus();
  }
  $('list-add-section').addEventListener('click', function () { c.sync(); listId = c.currentList(); openSecDialog(); });
  $('list-add-person').addEventListener('click', function () { openPerson(c.currentList(), ''); });
  $('sd-cancel').addEventListener('click', function () { $('sec-dialog').close(); });
  $('sec-form').addEventListener('submit', function (e) {
    e.preventDefault();
    c.sync();
    var res = L.saveSection(c.state(), { id: secEdit || undefined, proj: listId, name: $('sd-name').value });
    var err = apply(res);
    if (err) { say('sd-msg', err, true); return; }
    $('sec-dialog').close();
  });

  /* ---------- جهات الهاتف ---------- */
  var cache = null;    // تبقى في الذاكرة فقط
  var waiting = null;
  var android = !!(A && A.readContacts && A.contactsGranted);
  var webPicker = !A && !!(navigator.contacts && navigator.contacts.select);

  // ما يأتي من الهاتف غير موثوق: أطوال وأنواع محدودة
  function cleanContacts(raw) {
    var out = [];
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length && out.length < MAX_PHONE_CONTACTS; i++) {
      var x = raw[i] || {};
      var name = typeof x.name === 'string' ? L.cut(L.normalizeName(x.name.replace(/[\u0000-\u001F\u007F]/g, ' ')), 100).trim() : '';
      if (!L.nameKey(name)) continue;
      var phones = [];
      (Array.isArray(x.phones) ? x.phones : []).slice(0, 10).forEach(function (p) {
        if (typeof p !== 'string' || p.length > 40) return;
        var n = L.inputPhone(p);
        if (n && phones.indexOf(n) === -1) phones.push(n);
      });
      out.push({ name: name, phones: phones, key: L.nameKey(name) });
    }
    return out.sort(function (a, b) { return a.name.localeCompare(b.name, 'ar'); });
  }
  var blocked = false; // رفض نهائي: أندرويد لن يسأل من جديد
  window.onContacts = function (json, permanent) {
    var done = waiting;
    waiting = null;
    // وصلت والتطبيق مقفل: لا نعرض شيئاً
    if (window.Lock && window.Lock.locked()) return;
    var parsed = null;
    try { parsed = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { parsed = null; }
    cache = Array.isArray(parsed) ? cleanContacts(parsed) : null;
    if (done) done(cache, permanent === true);
  };
  function loadContacts(done) {
    waiting = done;
    A.readContacts();
  }
  // منتقي جهة واحدة، لا يحتاج إذناً
  function pickOne(msgId) {
    if (!A || !A.pickContact) { say(msgId, 'اكتب الاسم والرقم يدوياً.'); return; }
    window.onContactPicked = function (name, phone) {
      if (window.Lock && window.Lock.locked()) return;
      var one = cleanContacts([{ name: name, phones: [phone] }])[0];
      if (!one) return;
      $('pd-name').value = one.name;
      $('pd-phone').value = one.phones[0] ? '+' + one.phones[0] : '';
      if (!$('person-dialog').open) $('person-dialog').showModal();
    };
    A.pickContact();
  }

  // ما يُكتب من رقم بأي صيغة (07…، 00962…، +962، أرقام عربية، فواصل) كما يُحفظ دولياً
  function phoneQuery(text) {
    var d = String(text).replace(/[\u0660-\u0669\u06F0-\u06F9]/g, function (ch) { return String(ch.charCodeAt(0) & 15); })
      .replace(/[\s()+.\/\-\u2010-\u2015\u2212\u200B-\u200F\u2066-\u2069]/g, '');
    if (!/^\d+$/.test(d)) return [];
    if (d.slice(0, 2) === '00') return d.length > 2 ? [d.slice(2)] : [];
    return d[0] === '0' && d.length > 1 ? [d, '962' + d.slice(1)] : [d];
  }
  var chosen = new Map(); // فهرس الجهة -> الرقم المختار
  var shownContacts = [];
  function openContacts(contacts) {
    shownContacts = contacts;
    chosen = new Map();
    $('cl-filter').value = '';
    say('cl-msg', '');
    drawContacts();
    $('contacts-dialog').showModal();
    c.guard();
  }
  function drawContacts() {
    var q = L.nameKey($('cl-filter').value), digits = phoneQuery($('cl-filter').value);
    var found = [];
    shownContacts.forEach(function (x, i) {
      if (!q || x.key.indexOf(q) !== -1 || x.phones.some(function (p) { return digits.some(function (d) { return p.indexOf(d) !== -1; }); })) found.push(i);
    });
    $('cl-more').textContent = !shownContacts.length ? 'لم نجد جهات اتصال.' : !found.length ? 'لا نتائج.'
      : found.length > MAX_SHOWN ? 'يظهر أول ' + MAX_SHOWN + ' من ' + found.length + '. استعمل البحث.' : '';
    $('cl-list').replaceChildren.apply($('cl-list'), found.slice(0, MAX_SHOWN).map(function (i) {
      var x = shownContacts[i], row = el('div', 'contact'), label = el('label', 'check'), box = el('input');
      box.type = 'checkbox';
      box.checked = chosen.has(i);
      var text = el('span', 'who');
      text.append(el('bdi', 'name', x.name));
      if (x.phones.length < 2) {
        var small = el('small');
        small.append(x.phones[0] ? c.ltr('+' + x.phones[0]) : 'بدون رقم صالح');
        text.append(small);
      }
      label.append(box, text);
      row.append(label);
      var select = null;
      if (x.phones.length > 1) {
        select = el('select');
        select.setAttribute('aria-label', 'رقم ' + x.name);
        x.phones.forEach(function (p) { select.append(new Option('\u2066+' + p + '\u2069', p)); });
        if (chosen.get(i)) select.value = chosen.get(i);
        select.addEventListener('change', function () { if (box.checked) chosen.set(i, select.value); });
        row.append(select);
      }
      box.addEventListener('change', function () {
        if (box.checked) chosen.set(i, select ? select.value : x.phones[0] || '');
        else chosen.delete(i);
        countChosen();
      });
      return row;
    }));
    countChosen();
  }
  function countChosen() {
    $('cl-add').textContent = chosen.size ? 'أضف المحدد (' + chosen.size + ')' : 'أضف المحدد';
    $('cl-add').disabled = !chosen.size;
  }
  $('cl-filter').addEventListener('input', drawContacts);
  $('cl-cancel').addEventListener('click', function () { $('contacts-dialog').close(); });
  $('cl-add').addEventListener('click', function () {
    c.sync();
    var state = c.state(), added = [], skipped = [];
    Array.from(chosen.keys()).forEach(function (i) {
      var res = addPerson(state, target.proj, target.sec, shownContacts[i].name, chosen.get(i) ? '+' + chosen.get(i) : '');
      if (res.ok) { state = res.state; added.push(i); }
      else skipped.push(res.error);
    });
    var err = added.length ? changed(state) : '';
    if (err) { say('cl-msg', err, true); return; }
    if (!skipped.length) {
      $('contacts-dialog').close();
      $('person-dialog').close();
      return;
    }
    // من لم يُضف يبقى محدداً ومذكوراً بسببه
    added.forEach(function (i) { chosen.delete(i); });
    drawContacts();
    say('cl-msg', (added.length ? 'أُضيف ' + added.length + '. ' : '') + 'لم يُضف ' + skipped.length + ': ' + skipped.join(' '), true);
  });

  $('pd-contacts').hidden = !(android || webPicker || (A && A.pickContact));
  $('pd-contacts').addEventListener('click', function () {
    say('pd-msg', '');
    if (android) {
      if (!A.contactsGranted() && !blocked && !confirm('لاختيار الأشخاص من هاتفك سيطلب «Wallet» إذن جهات الاتصال. تُقرأ الأسماء والأرقام على هاتفك فقط، ولا يُحفظ إلا من تختاره، ولا تُرفع القائمة لأي مكان.')) return;
      loadContacts(function (contacts, permanent) {
        blocked = permanent;
        if (contacts) { openContacts(contacts); return; }
        say('pd-msg', permanent ? 'إذن جهات الاتصال مرفوض نهائياً ولن يظهر السؤال. لتفعيله: إعدادات الهاتف ← التطبيقات ← هذا التطبيق ← الأذونات ← جهات الاتصال. وإلى حينها اختر شخصاً واحداً أو اكتبه.'
          : 'بدون إذن جهات الاتصال: اختر شخصاً واحداً أو اكتب الاسم.');
        pickOne('pd-msg');
      });
    } else if (webPicker) {
      navigator.contacts.select(['name', 'tel'], { multiple: true }).then(function (got) {
        if (got.length) openContacts(cleanContacts(got.map(function (x) { return { name: (x.name || [])[0], phones: x.tel }; })));
      }).catch(function () { say('pd-msg', 'تعذّر فتح جهات الاتصال. اكتب الاسم يدوياً.', true); });
    } else pickOne('pd-msg');
  });

  /* ---------- إضافة شخص ---------- */
  var target = { proj: '', sec: '' };
  // يضيف الشخص ورقمه على نسخة من الحالة، ويسأل عند تضارب الأرقام
  function addPerson(state, proj, sec, name, phone) {
    var check = L.checkPerson(state, name, phone);
    if (phone && !check.phone) return { ok: false, error: 'رقم غير صحيح (أردني: 07XXXXXXXX، غيره: + ثم رمز الدولة).' };
    if (check.owner) {
      // «إلغاء» لا يضيف شيئاً؛ كل بديل بموافقة صريحة
      if (confirm('هذا الرقم محفوظ باسم «' + check.owner + '»، استعمله؟')) name = check.owner;
      else if (!confirm('إضافة «' + name + '» بدون رقم؟')) return { ok: false, error: 'لم يُضف «' + name + '»: الرقم محفوظ باسم «' + check.owner + '».' };
      phone = '';
      check = L.checkPerson(state, name, '');
    } else if (check.other) {
      if (!confirm('«' + name + '» محفوظ له الرقم \u2066+' + check.other + '\u2069. هل هو نفس الشخص؟ («إلغاء»: اكتب اسماً يميّزه)')) {
        return { ok: false, error: 'اكتب اسماً يميّزه، مثل اسم العائلة: «' + name + '».' };
      }
      if (!confirm('تغيير رقمه إلى \u2066+' + check.phone + '\u2069؟')) {
        if (!confirm('إضافة «' + name + '» مع إبقاء رقمه \u2066+' + check.other + '\u2069؟')) return { ok: false, error: 'لم يُضف «' + name + '».' };
        phone = '';
      }
    }
    var res = L.addMember(state, { proj: proj, sec: sec, name: name });
    if (res.ok && $('pd-client').checked && proj) {
      var marked = L.setClient(res.state, res.id, true);
      res = marked.ok ? { ok: true, state: marked.state, id: res.id } : marked;
    }
    if (!res.ok || !phone) return res;
    var old = L.contactFor(res.state, name);
    var linked = L.setContact(res.state, byName(res.state, res.id), phone, old ? old.app : 'wa');
    return linked.ok ? { ok: true, state: linked.state, id: res.id } : linked;
  }
  function byName(state, id) { return (state.members || []).filter(function (x) { return x.id === id; })[0].name; }

  function openPerson(proj, sec) {
    c.sync();
    target = { proj: proj, sec: sec || '' };
    var s = sec && byId('sections', sec), p = cat(proj);
    $('pd-where').textContent = [p && p.name, s && s.name].filter(Boolean).join(' › ');
    $('pd-name').value = $('pd-phone').value = '';
    $('pd-client').checked = false;
    $('pd-client-row').hidden = !proj;
    $('pd-suggest').replaceChildren();
    say('pd-msg', '');
    $('person-dialog').showModal();
    c.guard();
    $('pd-name').focus();
    // إن كان الإذن ممنوحاً من قبل نحمّل الجهات للإكمال، دون طلب جديد
    if (android && !cache && A.contactsGranted()) loadContacts(suggest);
    suggest();
  }
  function suggest() {
    var key = L.nameKey($('pd-name').value), box = $('pd-suggest');
    box.replaceChildren();
    if (!key) return;
    var found = [], seen = {};
    L.people(c.state()).forEach(function (p) {
      if (p.key.indexOf(key) === -1) return;
      var contact = L.contactFor(c.state(), p.person);
      seen[p.key] = true;
      found.push({ name: p.person, phone: contact ? contact.phone : '', from: '' });
    });
    (cache || []).forEach(function (x) {
      if (found.length > 20 || seen[x.key] || x.key.indexOf(key) === -1) return;
      (x.phones.length ? x.phones : ['']).forEach(function (p) { found.push({ name: x.name, phone: p, from: 'الهاتف' }); });
    });
    found.slice(0, 5).forEach(function (x) {
      var b = button('', '', function () {
        $('pd-name').value = x.name;
        $('pd-phone').value = x.phone ? '+' + x.phone : '';
        box.replaceChildren();
      });
      b.append(el('bdi', '', x.name));
      if (x.phone && x.from) b.append(' ', c.ltr('+' + x.phone));
      box.append(b);
    });
  }
  $('pd-name').addEventListener('input', suggest);
  $('pd-cancel').addEventListener('click', function () { $('person-dialog').close(); });
  $('person-form').addEventListener('submit', function (e) {
    e.preventDefault();
    c.sync();
    var res = addPerson(c.state(), target.proj, target.sec, $('pd-name').value, $('pd-phone').value.trim());
    var err = res.ok ? changed(res.state) : res.error;
    if (err) { say('pd-msg', err, true); return; }
    $('person-dialog').close();
  });

  /* ---------- سجل الشخص ---------- */
  function openMember(id) {
    if (!byId('members', id)) return;
    memId = id;
    more = false;
    say('mb-msg', '');
    renderMember();
    c.go('member');
    toLatest();
    // أول فتح لعضو بلا حركات: نعرض الاتفاق، ومن تخطّاه لا نعيده في هذه الجلسة
    if (!skipped.has(id) && !byId('members', id).client && !L.memberRecords(c.state(), id).length) openAgree(null, true);
  }
  // كالمحادثة: الأحدث في الأسفل
  function toLatest() { window.scrollTo(0, document.documentElement.scrollHeight); }
  function act(type) {
    c.sync();
    var m = byId('members', memId);
    if (!m) return;
    if (type === 'agree') openAgree();
    else if (type === 'theirs' || type === 'mine') openDue(null, type === 'theirs' ? 'expense' : 'income');
    // ومن حُذفت قائمته تُسجَّل دفعته باسمه بلا قائمة
    else c.add(type === 'paid' ? 'expense' : 'income', { cat: m.proj || '', mem: m.id });
  }
  function renderMember() {
    if (!memId) return;
    var m = byId('members', memId);
    if (!m) {
      memId = null;
      if (c.view() === 'member') back();
      return;
    }
    var state = c.state(), stats = L.memberStats(state, m.id), records = L.memberRecords(state, m.id);
    var parent = m.proj && cat(m.proj), section = m.sec && byId('sections', m.sec);
    $('mb-back-text').textContent = section ? section.name : parent ? parent.name : 'الناس';
    $('mb-title').textContent = m.name;
    $('mb-where').textContent = parent ? [parent.name, section && section.name].filter(Boolean).join(' › ') : 'مشروع محذوف';
    $('mb-balance').replaceChildren(balancesNode(stats.cur));
    var sumBox = $('mb-sums');
    sumBox.replaceChildren();
    Object.keys(stats.cur).forEach(function (cur) {
      var t = stats.cur[cur], line = el('div', 'line');
      var suffix = cur === 'JOD' ? '' : ' ' + L.CURRENCIES[cur];
      ['theirs', 'paid', 'mine', 'got'].forEach(function (k) {
        if (!t[k]) return;
        var item = el('span', '', TYPES[k] + ' ');
        item.append(num(t[k]), suffix);
        line.append(item);
      });
      sumBox.append(line);
    });
    // الرقم الإجمالي للشخص حين يكون له أكثر من سجل
    var person = L.people(state).filter(function (p) { return p.key === L.nameKey(m.name); })[0];
    var total = $('mb-total');
    total.replaceChildren();
    if (person && (person.members.length > 1 || person.general)) {
      var keys = Object.keys(person.net).filter(function (k) { return person.net[k]; });
      total.append('مع كل مشاريعه' + (person.general ? ' وديونه العامة' : '') + ': ');
      if (!keys.length) total.append(balanceNode(0));
      keys.forEach(function (k, i) { if (i) total.append(' · '); total.append(balanceNode(person.net[k], k)); });
    }
    var fill = function (box, buttons) {
      box.replaceChildren.apply(box, buttons.map(function (x) {
        var b = button(x[2], x[1], function () { act(x[0]); });
        b.dataset.act = x[0];
        return b;
      }));
    };
    fill($('mb-actions'), [['paid', 'أعطيت', 'act gave'], ['got', 'أخذت', 'act took']]);
    fill($('mb-other'), [['theirs', '+ له عليّ', 'btn ghost wide'], ['mine', '+ لي عليه', 'btn ghost wide'], ['agree', 'اتفاق', 'btn ghost wide']]);
    renderAgreement(stats, records);
    $('mb-face').textContent = Array.from(m.name)[0];
    $('mb-face').className = 'face ' + c.avatarClass(m.name);
    $('mb-other-box').hidden = !more;
    $('mb-client-row').hidden = !parent;
    $('mb-client').checked = !!m.client;
    $('mb-more').setAttribute('aria-expanded', String(more));
    var move = $('mb-section');
    var sections = list('sections').filter(function (s) { return s.proj === m.proj; });
    $('mb-section-row').hidden = !sections.length;
    move.replaceChildren.apply(move, [new Option('بلا قسم', '')].concat(sections.map(function (s) { return new Option(s.name, s.id); })));
    move.value = m.sec || '';

    var contact = L.contactFor(state, m.name), sending = L.sendingFor(state, m.name);
    var info = $('mb-phone');
    info.replaceChildren();
    if (contact) {
      var channel = { wa: 'واتساب', wab: 'واتساب الأعمال', sms: 'رسالة نصية' }[sending.channel];
      info.append(c.ltr('+' + contact.phone), ' · ' + channel + ' · ' + { pdf: 'PDF', png: 'صورة', txt: 'نص' }[sending.fmt]);
    } else info.textContent = 'لم يُربط رقم جوال بعد.';

    var log = $('mb-log');
    log.replaceChildren();
    var running = {};
    var rows = records.map(function (r) {
      running[r.cur] = (running[r.cur] || 0) + (r.type === 'theirs' || r.type === 'got' ? 1 : -1) * r.amount;
      var after = running[r.cur];
      // الزبون: الزيادة المقبوضة منه لا تظهر «له»
      if (m.client) {
        var theirs = records.slice(0, records.indexOf(r) + 1).reduce(function (n, x) { return n + (x.type === 'theirs' && x.cur === r.cur ? x.amount : 0); }, 0);
        after = Math.min(after, theirs);
      }
      return { r: r, after: after };
    });
    rows.reverse().slice(0, 300).forEach(function (x, i, all) {
      var bubble = logRow(x.r, x.after), left = stats.cur[x.r.cur].balance;
      if (x.r.source === 'due' && (x.r.type === 'theirs' ? left <= 0 : left >= 0)) bubble.classList.add('paid-up');
      log.append(bubble);
      if (i === all.length - 1 || all[i + 1].r.date !== x.r.date) log.append(el('div', 'day-sep', c.dayLabel(x.r.date)));
    });
    if (!rows.length) empty(log, 'لا حركات بعد. سجّل ما له أو ما دفعت له.');
    // حركة جديدة في المحادثة المفتوحة: ننزل إليها
    var now = m.id + ':' + rows.length, added = shown.split(':')[0] === m.id && shown !== now;
    shown = now;
    if (added && c.view() === 'member') toLatest();
  }
  function logRow(r, after) {
    var row = el('div', 'move log ' + (r.type === 'paid' || r.type === 'mine' ? 'gave' : 'got') + (r.source === 'due' ? ' due' : '')), info = el('div', 'info'), date = el('bdi', '', r.date), meta = el('small');
    row.dataset.type = r.type;
    date.dir = 'ltr';
    meta.append(date);
    date.className = 'd';
      if (r.deal) {
      var deal = el('span', 'note');
      if (r.deal.item) deal.append(c.masked(L.cut(r.deal.item, 80)), ' · ');
      deal.append(dealLine(r.deal));
      meta.append(el('span', 'sep', ' · '), deal);
    } else if (r.note) meta.append(el('span', 'sep', ' · '), el('span', 'note', c.masked(L.cut(r.note, 80))));
    info.append(el('span', 'name', r.deal ? 'اتفاق' : TYPES[r.type]), meta);
    var side = el('div', 'sum-side');
    var sum = el('span', 'amt ' + (r.type === 'theirs' || r.type === 'mine' ? '' : r.type === 'paid' ? 'owed-t' : 'owe-t'));
    sum.append(num(r.amount));
    if (r.cur !== 'JOD') sum.append(' ' + L.CURRENCIES[r.cur]);
    var then = el('small', 'running');
    then.append(balanceNode(after, r.cur));
    side.append(sum, then);
    var acts = el('span', 'acts'), what = TYPES[r.type] + ' ' + r.date;
    acts.append(button('edit', '✎', function () {
      if (r.deal) openAgree(r.item.id);
      else if (r.source === 'due') openDue(r.item.id);
      else c.add(r.item.kind, { move: r.item });
    }, 'تعديل ' + what), button('del owe-t', '✕', function () {
      if (!confirm('حذف ' + what + '؟')) return;
      c.sync();
      changed(r.source === 'due' ? L.removeDue(c.state(), r.item.id) : L.removeMove(c.state(), r.item.id));
    }, 'حذف ' + what));
    row.append(info, side, acts);
    return row;
  }
  $('mb-back').addEventListener('click', function () { back(); });
  $('mb-more').addEventListener('click', function () { more = !more; renderMember(); });
  $('mb-section').addEventListener('change', function () {
    c.sync();
    var err = apply(L.saveMember(c.state(), memId, $('mb-section').value));
    say('mb-msg', err, !!err);
    if (err) renderMember();
  });
  $('mb-client').addEventListener('change', function () {
    c.sync();
    var err = apply(L.setClient(c.state(), memId, $('mb-client').checked));
    say('mb-msg', err, !!err);
    if (err) renderMember();
  });
  $('mb-rename').addEventListener('click', function () {
    c.sync();
    var m = byId('members', memId);
    if (!m) return;
    c.ask('الاسم الجديد (يتغير في كل المشاريع والديون):', m.name, function (to) { rename(m.id, to); });
  });
  function rename(id, to) {
    c.sync();
    var m = byId('members', id);
    if (!m || L.normalizeName(to) === m.name) return;
    var other = L.people(c.state()).filter(function (p) { return p.key === L.nameKey(to) && p.key !== L.nameKey(m.name); })[0];
    if (other && !confirm('«' + other.person + '» موجود. دمج «' + m.name + '» معه في شخص واحد؟')) return;
    var place = { proj: m.proj, sec: m.sec, key: L.nameKey(to) };
    var err = apply(L.renamePerson(c.state(), m.name, to));
    // قد يندمج سجله مع سجل الاسم الآخر في المكان نفسه
    if (!err && !byId('members', id)) {
      var into = list('members').filter(function (x) { return x.proj === place.proj && x.sec === place.sec && L.nameKey(x.name) === place.key; })[0];
      if (into) openMember(into.id);
    }
    say('mb-msg', err, !!err);
  }
  $('mb-remove').addEventListener('click', function () {
    var m = byId('members', memId);
    if (!m) return;
    var dues = list('dues').filter(function (d) { return d.mem === m.id; }).length;
    var moves = list('moves').filter(function (x) { return x.mem === m.id; }).length;
    var text = 'حذف «' + m.name + '» من هنا؟';
    if (dues) text += ' تُحذف مستحقاته (' + dues + ') نهائياً.';
    if (moves) text += ' دفعاتك له (' + moves + ') تبقى في المصاريف والدخل بلا اسم شخص.';
    if (!confirm(text)) return;
    c.sync();
    var gone = memId, proj = m.proj, sec = m.sec;
    memId = null;
    if (changed(L.removeMember(c.state(), gone))) memId = gone;
    else if (sec) openSection(sec);
    else if (proj) c.openList(proj);
    else c.go('people');
  });

  function back() {
    var view = c.view();
    if (view === 'member') {
      var m = byId('members', memId);
      if (m && m.sec) openSection(m.sec);
      else if (m && m.proj) c.openList(m.proj);
      else if (!m && secId && byId('sections', secId)) openSection(secId);
      else if (!m && listId && cat(listId)) c.openList(listId);
      else c.go('people');
    } else if (listId && cat(listId)) c.openList(listId);
    else c.go('projects');
  }

  /* ---------- الاتفاق ---------- */
  function dealLine(deal) {
    var line = el('span', 'deal-line');
    if (deal.qty) line.append(el('bdi', '', String(deal.qty / 1000)), deal.unit ? ' ' + deal.unit : '');
    if (deal.price) line.append(' × ', num(deal.price));
    else line.append(deal.qty ? ' · مقطوع' : 'مبلغ مقطوع');
    return line;
  }
  // بطاقة التفاصيل والملخص: الاتفاق، وصله، باقي له (لكل عملة)
  function renderAgreement(stats, records) {
    var box = $('mb-agree'), deals = records.filter(function (r) { return r.deal; });
    box.replaceChildren();
    box.hidden = !deals.length;
    if (!deals.length) return;
    box.append(el('h3', '', deals.length > 1 ? 'الاتفاقات' : 'الاتفاق'));
    deals.forEach(function (r) {
      var row = button('agree-row', '', function () { openAgree(r.item.id); });
      var what = el('span', 'who');
      what.append(el('bdi', 'name', r.deal.item || 'اتفاق'), dealLine(r.deal));
      var total = el('strong');
      total.append(num(r.amount));
      if (r.cur !== 'JOD') total.append(' ' + L.CURRENCIES[r.cur]);
      row.append(what, total, el('span', 'sr', 'تعديل'));
      box.append(row);
    });
    Object.keys(stats.cur).forEach(function (cur) {
      var t = stats.cur[cur];
      var agreed = deals.reduce(function (sum, r) { return sum + (r.cur === cur ? r.amount : 0); }, 0);
      if (!agreed) return;
      var cells = el('div', 'agree-sum');
      var cell = function (label, value, cls) {
        var item = el('div');
        item.dataset.agree = cls;
        item.append(el('small', '', label + (cur === 'JOD' ? '' : ' (' + L.CURRENCIES[cur] + ')')), value);
        cells.append(item);
      };
      cell('الاتفاق', num(agreed), 'total');
      cell('وصله', num(t.paid), 'paid');
      cell(t.balance < 0 ? 'لي عنده' : 'باقي له', num(Math.abs(t.balance), t.balance > 0 ? 'owe-t' : t.balance < 0 ? 'owed-t' : ''), 'left');
      box.append(cells);
      // ما يفسّر الفرق إن وُجد غير الاتفاق والدفعات
      var rest = [['له غير الاتفاق', t.theirs - agreed], ['لي عليه', t.mine], ['قبضت منه', t.got]].filter(function (x) { return x[1]; });
      if (!rest.length) return;
      var note = el('p', 'hint');
      rest.forEach(function (x, i) { note.append((i ? ' · ' : '') + x[0] + ' ', num(x[1])); });
      box.append(note);
    });
  }

  var skipped = new Set(), agreeEdit = '', agreeSnapshot = '', agreeMem = '', agreeAuto = false;
  function openAgree(id, intro) {
    var d = id && byId('dues', id), m = byId('members', memId);
    if (!m || (id && !d)) return;
    var deal = (d && d.deal) || {};
    agreeEdit = d ? d.id : '';
    agreeSnapshot = d ? JSON.stringify(d) : '';
    agreeMem = m.id;
    $('ag-title').textContent = (d ? 'تعديل الاتفاق — ' : 'اتفاق مع ') + m.name;
    $('ag-item').value = deal.item || '';
    $('ag-qty').value = deal.qty ? String(deal.qty / 1000) : '';
    $('ag-unit').value = deal.unit || '';
    c.fillAmount($('ag-price'), deal.price || 0);
    c.fillAmount($('ag-total'), d ? d.amount : 0);
    $('ag-date').value = d ? d.date : c.today();
    $('ag-cur').value = (d && d.cur) || 'JOD';
    $('ag-cancel').textContent = intro ? 'تخطي' : 'إلغاء';
    agreeAuto = !!deal.price;
    $('ag-total').readOnly = agreeAuto;
    say('ag-msg', '');
    $('agree-dialog').showModal();
    c.guard();
    $(intro || !d ? 'ag-item' : 'ag-qty').focus();
  }
  // الإجمالي يُحسب وحده حين تُكتب الكمية وسعر الوحدة
  function agreeTotal() {
    var qty = L.parseAmount($('ag-qty').value), price = L.parseAmount(c.amountOf($('ag-price')));
    var total = qty && price ? L.dealTotal(qty, price) : null;
    var auto = !!(qty && price);
    if (auto) c.fillAmount($('ag-total'), total || 0);
    else if (agreeAuto) c.fillAmount($('ag-total'), 0);
    agreeAuto = auto;
    $('ag-total').readOnly = auto;
  }
  $('ag-qty').addEventListener('input', agreeTotal);
  $('ag-price').addEventListener('input', agreeTotal);
  $('ag-cancel').addEventListener('click', function () { $('agree-dialog').close(); });
  // التخطي والإلغاء وزر الرجوع سواء
  $('agree-dialog').addEventListener('close', function () { skipped.add(agreeMem); });
  $('agree-form').addEventListener('submit', function (e) {
    e.preventDefault();
    c.sync();
    if (agreeEdit && JSON.stringify(byId('dues', agreeEdit) || null) !== agreeSnapshot) {
      say('ag-msg', 'تغيّر السجل من جهاز أو نافذة ثانية. أغلق وافتحه من جديد.', true);
      return;
    }
    var price = c.amountOf($('ag-price')), total = c.amountOf($('ag-total')), cur = $('ag-cur').value;
    var res = L.saveDue(c.state(), { id: agreeEdit || undefined, mem: agreeMem, kind: 'expense', amount: total,
      date: $('ag-date').value, cur: cur, note: agreeEdit ? byId('dues', agreeEdit).note : '',
      deal: { item: $('ag-item').value, qty: $('ag-qty').value, unit: $('ag-unit').value, price: price } });
    if (res.ok && !c.confirmThousands(agreeAuto ? price : total, cur)) return;
    var err = apply(res);
    if (err) { say('ag-msg', err, true); return; }
    $('agree-dialog').close();
  });

  /* ---------- «له عليّ» و«لي عليه» ---------- */
  var dueEdit = '', dueKind = 'expense', dueSnapshot = '';
  function openDue(id, kind) {
    var d = id && byId('dues', id);
    if (id && !d) return;
    dueEdit = d ? d.id : '';
    dueKind = d ? d.kind : kind;
    dueSnapshot = d ? JSON.stringify(d) : '';
    var m = byId('members', memId);
    $('due-title').textContent = (d ? 'تعديل: ' : '') + (dueKind === 'expense' ? 'له عليّ' : 'لي عليه') + ' — ' + m.name;
    $('due-hint').textContent = dueKind === 'expense' ? 'استحق له ولم تدفع بعد. لا يُخصم من مالك.' : 'استحق لك ولم تقبض بعد. لا يُضاف لمالك.';
    c.fillAmount($('due-amount'), d ? d.amount : 0);
    $('due-date').value = d ? d.date : c.today();
    $('due-cur').value = (d && d.cur) || 'JOD';
    $('due-note').value = d ? d.note : '';
    say('due-msg', '');
    $('due-dialog').dataset.kind = dueKind;
    $('due-dialog').showModal();
    c.guard();
    $('due-amount').focus();
  }
  $('due-cancel').addEventListener('click', function () { $('due-dialog').close(); });
  $('due-form').addEventListener('submit', function (e) {
    e.preventDefault();
    c.sync();
    if (dueEdit && JSON.stringify(byId('dues', dueEdit) || null) !== dueSnapshot) {
      say('due-msg', 'تغيّر السجل من جهاز أو نافذة ثانية. أغلق وافتحه من جديد.', true);
      return;
    }
    var amount = c.isKept($('due-amount')) ? c.amountOf($('due-amount')) : $('due-amount').value;
    var res = L.saveDue(c.state(), { id: dueEdit || undefined, mem: memId, kind: dueKind, amount: amount,
      date: $('due-date').value, cur: $('due-cur').value, note: $('due-note').value });
    if (res.ok && !c.confirmThousands(amount, $('due-cur').value)) return;
    var err = apply(res);
    if (err) { say('due-msg', err, true); return; }
    $('due-dialog').close();
  });

  /* ---------- إرسال الكشف ---------- */
  function radio(name) {
    var on = $('send-form').querySelector('input[name=' + name + ']:checked');
    return on ? on.value : '';
  }
  function check(name, value) {
    Array.prototype.forEach.call($('send-form').querySelectorAll('input[name=' + name + ']'), function (r) { r.checked = r.value === value; });
  }
  function periodFrom(value) {
    var today = c.today(), y = +today.slice(0, 4), m = +today.slice(5, 7);
    if (value === 'month') return today.slice(0, 7) + '-01';
    if (value !== 'quarter') return '';
    m -= 2;
    if (m < 1) { m += 12; y--; }
    return y + '-' + (m < 10 ? '0' : '') + m + '-01';
  }
  function options() {
    var m = byId('members', memId);
    var all = $('send-scope').value === 'all' || !m.proj;
    return { asOf: c.today(), notes: $('send-notes').checked, proj: all ? '' : m.proj, general: all, from: periodFrom($('send-period').value) };
  }
  function statement() {
    var m = byId('members', memId);
    return X.personStatement(c.state(), L.nameKey(m.name), options());
  }
  function defaults() {
    $('send-scope').value = 'list';
    $('send-period').value = 'all';
    $('send-notes').checked = false;
  }
  function refreshSend() {
    var sms = radio('channel') === 'sms';
    Array.prototype.forEach.call($('send-form').querySelectorAll('input[name=fmt]'), function (r) {
      r.disabled = sms && r.value !== 'txt';
    });
    if (sms) check('fmt', 'txt');
    $('send-sms-hint').hidden = !sms;
    var s = statement();
    var text = s ? X.logText(s, sms ? SMS_MAX : TEXT_MAX) : 'لا حركات في هذا النطاق.';
    $('send-preview').textContent = c.masked(text);
    $('send-length').textContent = sms ? 'طول الرسالة ' + text.length + ' حرفاً (نحو ' + Math.ceil(text.length / 67) + ' رسائل).' : '';
  }
  function openSend() {
    c.sync();
    var m = byId('members', memId);
    if (!m) return;
    var sending = L.sendingFor(c.state(), m.name);
    $('send-title').replaceChildren('إرسال كشف — ', el('bdi', '', m.name));
    $('send-phone').value = sending ? '+' + sending.phone : '';
    check('channel', sending ? sending.channel : 'wa');
    check('fmt', sending ? sending.fmt : 'pdf');
    defaults();
    $('send-scope').options[0].disabled = !m.proj;
    if (!m.proj) $('send-scope').value = 'all';
    say('send-msg', '');
    refreshSend();
    $('send-dialog').showModal();
    c.guard();
  }
  // يحفظ الرقم والقناة والصيغة إن كتب رقماً
  function remember(name) {
    var raw = $('send-phone').value.trim();
    if (!raw) {
      if (L.contactFor(c.state(), name)) return 'خانة الرقم فارغة. أعد كتابة الرقم.';
      return radio('channel') === 'sms' ? 'اكتب رقم الجوال للرسالة النصية.' : '';
    }
    var old = L.contactFor(c.state(), name), phone = L.inputPhone(raw);
    var channel = radio('channel'), app = channel === 'sms' ? (old ? old.app : 'wa') : channel;
    var res = L.setContact(c.state(), name, raw, app);
    if (!res.ok) return res.error;
    var check = L.checkPerson(c.state(), name, raw);
    if (check.owner && (!old || old.phone !== phone) && !confirm('الرقم \u2066+' + phone + '\u2069 مربوط بـ«' + check.owner + '». تربطه بـ«' + name + '» أيضاً؟')) return 'لم يتغير الرقم.';
    if (old && old.phone !== phone && !confirm('«' + name + '» مربوط بالرقم \u2066+' + old.phone + '\u2069. تغييره إلى \u2066+' + phone + '\u2069؟')) return 'لم يتغير الرقم.';
    res = L.setSending(res.state, name, channel, radio('fmt'));
    if (!res.ok) return res.error;
    if (L.sameData(c.state(), res.state)) return '';
    return apply(res);
  }
  // يرسل بالقناة والصيغة الحاليتين؛ لا شيء يُرسل دون ضغطة المستخدم في واتساب أو الرسائل
  function send(msgId, channel, fmt) {
    var m = byId('members', memId), s = statement();
    if (!m || !s) { say(msgId, 'لا حركات في هذا النطاق.', true); return; }
    var contact = L.contactFor(c.state(), m.name), phone = contact ? contact.phone : '';
    if (channel === 'sms') {
      if (!phone) { say(msgId, 'اربط رقم الجوال أولاً.', true); return; }
      var body = X.logText(s, SMS_MAX);
      if (A && A.sendSms) A.sendSms(phone, body);
      else follow('sms:+' + phone + '?body=' + encodeURIComponent(body), '_self');
      say(msgId, 'راجع الرسالة واضغط إرسال في تطبيق الرسائل.');
      return;
    }
    if (fmt === 'txt') {
      var text = X.logText(s, TEXT_MAX);
      if (A && A.openChat && phone) A.openChat(phone, channel, text);
      else {
        var web = C.canTargetApp(navigator.userAgent);
        follow(phone ? C.chatUrl(phone, channel, text, web) : 'https://wa.me/?text=' + encodeURIComponent(text), web && phone ? '_self' : '_blank');
      }
      say(msgId, 'تأكد أن المحادثة لـ«' + m.name + '» ثم اضغط إرسال.');
      return;
    }
    var data = (fmt === 'png' ? X.png : X.reportPdf)(c.decorate(s));
    if (!data) { say(msgId, 'الكشف أطول من أن يكون صورة. اختر PDF.', true); return; }
    c.sendFile(c.statementName(m.name, fmt), fmt === 'png' ? 'image/png' : 'application/pdf', data, phone, channel, m.name,
      function (text, isError) { say(msgId, text, isError); });
  }
  function follow(url, target) {
    var a = el('a');
    a.href = url;
    a.target = target;
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
  }
  $('mb-send').addEventListener('click', function () {
    c.sync();
    var m = byId('members', memId), sending = m && L.sendingFor(c.state(), m.name);
    var saved = m && (L.contactFor(c.state(), m.name) || {}).fmt;
    // أول مرة: يختار القناة والصيغة
    if (!sending || !saved) { openSend(); return; }
    defaults();
    if (!m.proj) $('send-scope').value = 'all';
    send('mb-msg', sending.channel, sending.fmt);
  });
  $('mb-change').addEventListener('click', openSend);
  $('send-form').addEventListener('change', refreshSend);
  $('send-cancel').addEventListener('click', function () { $('send-dialog').close(); });
  $('send-save').addEventListener('click', function () {
    c.sync();
    var m = byId('members', memId);
    if (!m) return;
    var err = remember(m.name);
    say('send-msg', err || 'حُفظ.', !!err);
    if (!err) renderMember();
  });
  $('send-form').addEventListener('submit', function (e) {
    e.preventDefault();
    c.sync();
    var m = byId('members', memId);
    if (!m) return;
    var channel = radio('channel'), fmt = radio('fmt');
    var err = remember(m.name);
    if (err) { say('send-msg', err, true); return; }
    send('send-msg', channel, fmt);
  });

  /* ---------- صفحة الناس ---------- */
  // روابط سجلات الشخص في القوائم تحت صفّه
  function memberLinks(person) {
    var box = el('div', 'links');
    person.members.forEach(function (m) {
      var parent = m.proj && cat(m.proj), section = m.sec && byId('sections', m.sec);
      var b = button('memlink', '', function () { openMember(m.id); });
      b.append(el('bdi', '', parent ? [parent.name, section && section.name].filter(Boolean).join(' › ') : 'مشروع محذوف'),
        balancesNode(L.memberStats(c.state(), m.id).cur));
      box.append(b);
    });
    return box;
  }

  return {
    renderList: renderList,
    openSection: openSection,
    openMember: openMember,
    memberLinks: memberLinks,
    back: back,
    currentMember: function () { return byId('members', memId); },
    refill: function () { ['due-amount', 'ag-price', 'ag-total'].forEach(function (id) { c.refill($(id)); }); },
    render: function () {
      renderSection();
      renderMember();
      if ($('send-dialog').open) {
        if (byId('members', memId)) refreshSend();
        else $('send-dialog').close();
      }
    }
  };
};
