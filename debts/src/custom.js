// شاشة «تخصيص الأيقونة والاسم» (أندرويد فقط)
window.Custom = function (app) {
  'use strict';
  var A = app.A, $ = app.$;
  if (!(A && A.getDisguise && A.setDisguise)) return { open: function () {} };
  /* gen:data */
  var ICONS = [
    ["folder","مجلدي",[["M3 5h6l2 2h10v13H3zM10 12.5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0zM11 14h2l.8 3.5h-3.6z"]]],
    ["briefcase","الأعمال",[["M9 8V5h6v3",2],["M3 8h18v5H3zM3 14.5h7V16h4v-1.500h7V20H3z"]]],
    ["document","المستندات",[["M5 3h9l5 5v13H5zM8 11h8v1.6H8zM8 14.500h8v1.600H8zM8 18h5v1.500H8z"]]],
    ["chat","الرسائل",[["M4 4h16v12h-9l-5 4.500V16H4zM6.7 10a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0zM10.7 10a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0zM14.7 10a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0z"]]],
    ["photo","الصور",[["M4 4.500h16v15H4z",2],["M5.500 17.500l4.500-6 3 3.800 2.200-2.500 3.300 4.700zM13.7 8.5a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0z"]]],
    ["flower","الزهور",[["M8.8 6a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0z"],["M14.8 10.4a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0z"],["M12.5 17.4a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0z"],["M5.1000000000000005 17.4a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0z"],["M2.8 10.4a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0z"],["M9.4 12.3a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0z"]]],
    ["bicycle","الدراجة",[["M2 16a4 4 0 1 0 8 0a4 4 0 1 0 -8 0z",1.7],["M14 16a4 4 0 1 0 8 0a4 4 0 1 0 -8 0z",1.7],["M6 16l4-7h6l2 7M10 9l3 7H6M8 6.500h3.500M16 9l-1-3h3",1.6]]],
    ["dog","أليفي",[["M7 3.500C3.500 4 1.800 9 2.500 13.500c2 .5 3.500-1 4-3.500z"],["M17 3.500c3.500.5 5.200 5.500 4.500 10-2 .5-3.500-1-4-3.500z"],["M12 4c4 0 6 3.200 6 8 0 5-2.500 9-6 9s-6-4-6-9c0-4.800 2-8 6-8zM8.5 11a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0zM13.3 11a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0zM10.2 16a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0z"]]],
    ["heart","المفضلة",[["M12 20.500C5 15.500 3 12.500 3 9a4.800 4.800 0 0 1 9-2.300A4.800 4.800 0 0 1 21 9c0 3.500-2 6.500-9 11.500z"]]],
    ["star","النجوم",[["M12 2.500l2.800 6 6.500.8-4.800 4.500 1.300 6.500-5.800-3.300-5.800 3.300 1.300-6.500-4.800-4.500 6.500-.8z"]]],
    ["cloud","السحابة",[["M7 19a5 5 0 0 1-.6-9.950A6 6 0 0 1 18 10.100 4.500 4.500 0 0 1 17.500 19z"]]],
    ["car","السيارة",[["M6.500 5h11l2.200 6H21v7h-2v2.500h-3V18H8v2.500H5V18H3v-7h1.300zM7.700 7l-1.300 4h11.200l-1.300-4zM5.6 14.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0zM15.6 14.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0z"]]],
    ["palette","الرسم",[["M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.600-2.200-.5-1.500.4-2.800 2-2.800H18a3 3 0 0 0 3-3c0-5.500-4-10-9-10zM6.1 11a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0zM8.6 7a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0zM13.1 7a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0zM15.9 10.8a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0z"]]],
    ["key","المفاتيح",[["M2.7 12a4.8 4.8 0 1 0 9.6 0a4.8 4.8 0 1 0 -9.6 0zM5.1 12a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0z"],["M11.500 10.800H21V16h-2.400v-2.800h-1.800V15h-2.400v-1.800h-2.900z"]]],
    ["basket","المشتريات",[["M7.500 10l3-6M16.500 10l-3-6",2],["M2.500 9.500h19V12h-1.200L18.500 20h-13L3.700 12H2.500zM8 13v5h1.600v-5zM11.200 13v5h1.600v-5zM14.400 13v5H16v-5z"]]],
    ["cup","القهوة",[["M5 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"],["M16 11h1.500a2.500 2.500 0 0 1 0 5H16",1.7],["M8 3v3.500M11 3v3.500M14 3v3.500",1.4]]],
    ["buildings","المدينة",[["M3 21V7h8v14zM5 9v2h1.500V9zM7.500 9v2H9V9zM5 13v2h1.500v-2zM7.500 13v2H9v-2zM13 21V3h8v18zM15 5.500v2h1.500v-2zM17.500 5.500v2H19v-2zM15 9.500v2h1.500v-2zM17.500 9.500v2H19v-2zM15 13.500v2h1.500v-2zM17.500 13.500v2H19v-2z"]]],
    ["glasses","القراءة",[["M2.7 14a3.8 3.8 0 1 0 7.6 0a3.8 3.8 0 1 0 -7.6 0z",1.8],["M13.7 14a3.8 3.8 0 1 0 7.6 0a3.8 3.8 0 1 0 -7.6 0z",1.8],["M10.300 13.500q1.700-1.600 3.400 0M2.700 14l1.800-7h2M21.300 14l-1.800-7h-2",1.6]]],
    ["wallet","المحفظة",[["M5 7l11-3.500V7",2],["M3 7h18v13H3zM15 11.500v4h6v-4zM16.1 13.5a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0z"]]],
    ["letter","أبجد",[["M12.600 11.500L12 21.500",2.8],["M14.200 3.400c-1.700-1.200-4.200 0-3.700 1.700.3 1 1.700 1.200 3.400.7L9.500 7.800",1.6]]],
    ["calculator","آلة حاسبة",[["M5 2.500h14v19H5zM7.500 5v4h9V5zM7.500 11.500v2h2v-2zM11 11.500v2h2v-2zM14.500 11.500v2h2v-2zM7.500 15v2h2v-2zM11 15v2h2v-2zM14.500 15v5h2v-5zM7.500 18.500V20h2v-1.500zM11 18.500V20h2v-1.500z"]]],
    ["notes","الملاحظات",[["M5 4h14v16H5z",2],["M8 9h8M8 12.500h8M8 16h5",1.6],["M7.500 2h2v4h-2zM11 2h2v4h-2zM14.500 2h2v4h-2z"]]]
  ];
  var COLORS = [["red","#c0392b","أحمر"],["orange","#d35400","برتقالي"],["amber","#a86f12","عسلي"],["green","#2e7d32","أخضر"],["teal","#00796b","فيروزي"],["sky","#0277a8","سماوي"],["blue","#1e5bb8","أزرق"],["navy","#243b6b","كحلي"],["purple","#6a3ea1","بنفسجي"],["pink","#b0306f","وردي"],["brown","#795548","بني"],["slate","#455a64","رمادي"]];
  /* /gen:data */
  var SAFI = ['safi', 'Wallet', ICONS.filter(function (i) { return i[0] === 'wallet'; })[0][2]];
  // الأيقونة الأصلية (نفس رسم icon-512.png)
  var LOGO = [["M150 196L332 114q12-5 17 7l33 75z","#f6f0e2"],["M174 196L334 134q10-4 14 6l22 56z","#8fc4bd"],["M140 156h216a34 34 0 0 1 34 34v22a34 34 0 0 1 -34 34h-216a34 34 0 0 1 -34 -34v-22a34 34 0 0 1 34 -34z","#c8973c"],["M142 190h226a36 36 0 0 1 36 36v136a36 36 0 0 1 -36 36h-226a36 36 0 0 1 -36 -36v-136a36 36 0 0 1 36 -36z","#ebbd5a"],["M106 248L170 306L109 372Q106 366 106 362z","#d7a443"],["M142 224H278V262L212 328H278V364H136V326L200 262H142z","#0f6466"],["M322 260h78a14 14 0 0 1 14 14v48a14 14 0 0 1 -14 14h-78a38 38 0 0 1 0 -76z","#f4cd74","#b98a30",6],["M311 298a15 15 0 1 0 30 0a15 15 0 1 0 -30 0z","#0f6466"],["M148 379h14M176 379h14M204 379h14M232 379h14M260 379h14M288 379h14M316 379h14M344 379h14",null,"#a97c2a",6]];
  var current = { icon: 'safi', color: 'blue', name: '' };
  var pick = { icon: 'safi', color: 'blue' };

  function icon(key) { return ICONS.filter(function (i) { return i[0] === key; })[0] || SAFI; }
  function hex(key) { return (COLORS.filter(function (c) { return c[0] === key; })[0] || COLORS[0])[1]; }
  function svg(tag, attrs) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  // مربع الأيقونة كما يظهر على الهاتف تقريباً
  function tile(key, color) {
    var safi = key === 'safi';
    var s = svg('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true' });
    if (safi) {
      s.setAttribute('viewBox', '0 0 512 512');
      s.append(svg('rect', { width: 512, height: 512, rx: 116, fill: '#0f6466' }));
      LOGO.forEach(function (p) {
        s.append(svg('path', p[2] ? { d: p[0], fill: p[1] || 'none', stroke: p[2], 'stroke-width': p[3], 'stroke-linecap': 'round' } : { d: p[0], fill: p[1] }));
      });
      return s;
    }
    s.append(svg('rect', { width: 48, height: 48, rx: 13, fill: hex(color) }));
    var g = svg('g', { transform: 'translate(9 9) scale(1.25)' });
    icon(key)[2].forEach(function (p) {
      var ink = '#fff';
      g.append(svg('path', p[1] ? { d: p[0], fill: 'none', stroke: ink, 'stroke-width': p[1], 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
        : { d: p[0], fill: ink, 'fill-rule': 'evenodd' }));
    });
    s.append(g);
    return s;
  }
  function button(cls, label, on, click) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', click);
    return b;
  }
  function typed() { return $('custom-name').value.replace(/\s+/g, ' ').trim(); }
  function shownName() { return pick.icon === 'safi' ? 'Wallet' : typed() || icon(pick.icon)[1]; }

  function preview() {
    var safi = pick.icon === 'safi';
    $('custom-preview').replaceChildren(tile(pick.icon, pick.color));
    $('custom-preview-name').textContent = shownName();
    $('custom-name').disabled = safi;
    $('custom-name').placeholder = safi ? 'اختر أيقونة أولاً' : icon(pick.icon)[1];
    $('custom-drawer').hidden = safi;
    $('custom-drawer').textContent = safi ? '' : 'قائمة التطبيقات تعرض «' + icon(pick.icon)[1] +
      '»؛ الاسم الذي تكتبه يظهر على اختصار تضيفه للشاشة الرئيسية، وقد تظهر عليه شارة صغيرة بأيقونة Wallet.';
  }
  function paint() {
    var safi = pick.icon === 'safi';
    $('custom-colors').replaceChildren.apply($('custom-colors'), COLORS.map(function (c) {
      var b = button('swatch', 'اللون ' + c[2], !safi && pick.color === c[0], function () { pick.color = c[0]; repaint('custom-colors', c[0]); });
      b.dataset.key = c[0];
      b.disabled = safi;
      var s = svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' });
      s.append(svg('circle', { cx: 16, cy: 16, r: 15, fill: c[1] }), svg('path', { class: 'tick', d: 'M9 16.5l5 5 9-10', fill: 'none', stroke: '#fff', 'stroke-width': 3 }));
      b.append(s);
      return b;
    }));
    $('custom-icons').replaceChildren.apply($('custom-icons'), [SAFI].concat(ICONS).map(function (i) {
      var key = i[0];
      var b = button('glyph', key === 'safi' ? 'Wallet (الأصلية)' : i[1], pick.icon === key, function () { pick.icon = key; repaint('custom-icons', key); });
      b.dataset.key = key;
      b.append(tile(key, pick.color));
      return b;
    }));
    preview();
  }
  // إعادة الرسم تحافظ على التركيز لمستخدم لوحة المفاتيح وقارئ الشاشة
  function repaint(box, key) {
    paint();
    var b = $(box).querySelector('[data-key="' + key + '"]');
    if (b) b.focus({ preventScroll: true });
  }

  function read() {
    try { current = JSON.parse(A.getDisguise()) || current; } catch (e) { /* يبقى آخر ما قرأناه */ }
  }
  function open() {
    read();
    pick = { icon: current.icon, color: current.color };
    $('custom-name').value = current.name;
    $('custom-pin').hidden = !current.name;
    $('custom-tile-how').hidden = !!(A.canAddTile && A.canAddTile());
    $('custom-tile').hidden = !$('custom-tile-how').hidden;
    paint();
  }
  function apply() {
    var name = pick.icon === 'safi' || typed() === icon(pick.icon)[1] ? '' : typed();
    var same = pick.icon === current.icon && (pick.icon === 'safi' || (pick.color === current.color && name === current.name));
    if (same) return app.go('settings');
    if (!confirm((pick.icon === 'safi' ? 'إرجاع اسم «Wallet» وأيقونته؟' : 'إظهار التطبيق على الهاتف باسم «' + (name || icon(pick.icon)[1]) + '» وأيقونة جديدة؟') +
      '\n• الاسم الحقيقي يبقى ظاهراً في إعدادات الهاتف ← التطبيقات، وقائمة الأدوات (Widgets)، وشاشة تثبيت التحديث.' +
      '\n• قد تتأخر الأيقونة بضع ثوانٍ أو تختفي من الشاشة الرئيسية: أضفها من جديد من قائمة التطبيقات. وغالباً سيُغلق التطبيق: افتحه من الأيقونة الجديدة.' +
      '\n• احذف أي اختصار قديم أضفته بالضغط المطوّل على الأيقونة، فقد يتوقف.' +
      (name ? '\n• سيطلب الهاتف إذنك لإضافة اختصار باسم «' + name + '».' : '') +
      (pick.icon === 'safi' ? '' : '\n• للحماية فعّل «قفل التطبيق».'))) return;
    A.setDisguise(pick.icon, pick.color, name);
    current = { icon: pick.icon, color: pick.color, name: name };
    $('custom-pin').hidden = !name;
  }

  $('custom-name').addEventListener('input', preview);
  $('custom-apply').addEventListener('click', apply);
  $('custom-cancel').addEventListener('click', function () { app.go('settings'); });
  $('custom-reset').addEventListener('click', function () {
    pick = { icon: 'safi', color: 'blue' };
    $('custom-name').value = '';
    paint();
    apply();
  });
  $('custom-pin').addEventListener('click', function () { if (A.pinShortcut) A.pinShortcut(); });
  $('custom-tile').addEventListener('click', function () { A.addTile(); });
  $('custom-open').addEventListener('click', function () { app.go('custom'); });
  return { open: open };
};
