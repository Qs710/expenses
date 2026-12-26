'use strict';
// مولّد أيقونات «التخصيص»: هنا المصدر الوحيد للأيقونات والألوان. بعد أي تعديل: node android/gen-disguise.js
// لا تحذف مفتاح أيقونة أو لون ولا تغيّره بعد النشر: اسم alias المفعّل على هاتف المستخدم مبني عليهما،
// وحذفه يترك التطبيق بلا أيقونة بعد التحديث.
const fs = require('fs');
const path = require('path');

// دائرة كمسار
const c = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 -${2 * r} 0z`;
const f = d => ({ d });                 // تعبئة (evenOdd: الأشكال الداخلية فراغات)
const s = (d, w = 2) => ({ d, w });     // خط

// رسومات أصلية على شبكة 24×24. [المفتاح، الاسم الافتراضي المحايد، المسارات]
const ICONS = [
  ['folder', 'مجلدي', [f('M3 5h6l2 2h10v13H3z' + c(12, 12.5, 2) + 'M11 14h2l.8 3.5h-3.6z')]],
  ['briefcase', 'الأعمال', [s('M9 8V5h6v3'), f('M3 8h18v5H3zM3 14.5h7V16h4v-1.500h7V20H3z')]],
  ['document', 'المستندات', [f('M5 3h9l5 5v13H5zM8 11h8v1.6H8zM8 14.500h8v1.600H8zM8 18h5v1.500H8z')]],
  ['chat', 'الرسائل', [f('M4 4h16v12h-9l-5 4.500V16H4z' + c(8, 10, 1.3) + c(12, 10, 1.3) + c(16, 10, 1.3))]],
  ['photo', 'الصور', [s('M4 4.500h16v15H4z'), f('M5.500 17.500l4.500-6 3 3.800 2.200-2.500 3.300 4.700z' + c(15.5, 8.5, 1.8))]],
  ['flower', 'الزهور', [f(c(12, 6, 3.2)), f(c(18, 10.4, 3.2)), f(c(15.7, 17.4, 3.2)), f(c(8.3, 17.4, 3.2)), f(c(6, 10.4, 3.2)), f(c(12, 12.3, 2.6))]],
  ['bicycle', 'الدراجة', [s(c(6, 16, 4), 1.7), s(c(18, 16, 4), 1.7), s('M6 16l4-7h6l2 7M10 9l3 7H6M8 6.500h3.500M16 9l-1-3h3', 1.6)]],
  ['dog', 'أليفي', [f('M7 3.500C3.500 4 1.800 9 2.500 13.500c2 .5 3.500-1 4-3.500z'), f('M17 3.500c3.500.5 5.200 5.500 4.500 10-2 .5-3.500-1-4-3.500z'),
    f('M12 4c4 0 6 3.200 6 8 0 5-2.500 9-6 9s-6-4-6-9c0-4.800 2-8 6-8z' + c(9.6, 11, 1.1) + c(14.4, 11, 1.1) + c(12, 16, 1.8))]],
  ['heart', 'المفضلة', [f('M12 20.500C5 15.500 3 12.500 3 9a4.800 4.800 0 0 1 9-2.300A4.800 4.800 0 0 1 21 9c0 3.500-2 6.500-9 11.500z')]],
  ['star', 'النجوم', [f('M12 2.500l2.800 6 6.500.8-4.800 4.500 1.300 6.500-5.800-3.300-5.800 3.300 1.300-6.500-4.800-4.500 6.500-.8z')]],
  ['cloud', 'السحابة', [f('M7 19a5 5 0 0 1-.6-9.950A6 6 0 0 1 18 10.100 4.500 4.500 0 0 1 17.500 19z')]],
  ['car', 'السيارة', [f('M6.500 5h11l2.200 6H21v7h-2v2.500h-3V18H8v2.500H5V18H3v-7h1.300zM7.700 7l-1.300 4h11.200l-1.300-4z' + c(7, 14.5, 1.4) + c(17, 14.5, 1.4))]],
  ['palette', 'الرسم', [f('M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.600-2.200-.5-1.500.4-2.800 2-2.800H18a3 3 0 0 0 3-3c0-5.500-4-10-9-10z' + c(7.5, 11, 1.4) + c(10, 7, 1.4) + c(14.5, 7, 1.4) + c(17.3, 10.8, 1.4))]],
  ['key', 'المفاتيح', [f(c(7.5, 12, 4.8) + c(6.8, 12, 1.7)), f('M11.500 10.800H21V16h-2.400v-2.800h-1.800V15h-2.400v-1.800h-2.900z')]],
  ['basket', 'المشتريات', [s('M7.500 10l3-6M16.500 10l-3-6'), f('M2.500 9.500h19V12h-1.200L18.500 20h-13L3.700 12H2.500zM8 13v5h1.600v-5zM11.200 13v5h1.600v-5zM14.400 13v5H16v-5z')]],
  ['cup', 'القهوة', [f('M5 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z'), s('M16 11h1.500a2.500 2.500 0 0 1 0 5H16', 1.7), s('M8 3v3.500M11 3v3.500M14 3v3.500', 1.4)]],
  ['buildings', 'المدينة', [f('M3 21V7h8v14zM5 9v2h1.500V9zM7.500 9v2H9V9zM5 13v2h1.500v-2zM7.500 13v2H9v-2zM13 21V3h8v18zM15 5.500v2h1.500v-2zM17.500 5.500v2H19v-2zM15 9.500v2h1.500v-2zM17.500 9.500v2H19v-2zM15 13.500v2h1.500v-2zM17.500 13.500v2H19v-2z')]],
  ['glasses', 'القراءة', [s(c(6.5, 14, 3.8), 1.8), s(c(17.5, 14, 3.8), 1.8), s('M10.300 13.500q1.700-1.600 3.400 0M2.700 14l1.800-7h2M21.300 14l-1.800-7h-2', 1.6)]],
  ['wallet', 'المحفظة', [s('M5 7l11-3.500V7'), f('M3 7h18v13H3zM15 11.500v4h6v-4z' + c(17, 13.5, 0.9))]],
  ['letter', 'أبجد', [s('M12.600 11.500L12 21.500', 2.800), s('M14.200 3.400c-1.700-1.200-4.200 0-3.700 1.700.3 1 1.700 1.200 3.400.7L9.500 7.800', 1.600)]],
  ['calculator', 'آلة حاسبة', [f('M5 2.500h14v19H5zM7.500 5v4h9V5zM7.500 11.500v2h2v-2zM11 11.500v2h2v-2zM14.500 11.500v2h2v-2zM7.500 15v2h2v-2zM11 15v2h2v-2zM14.500 15v5h2v-5zM7.500 18.500V20h2v-1.500zM11 18.500V20h2v-1.500z')]],
  ['notes', 'الملاحظات', [s('M5 4h14v16H5z'), s('M8 9h8M8 12.500h8M8 16h5', 1.6), f('M7.500 2h2v4h-2zM11 2h2v4h-2zM14.500 2h2v4h-2z')]]
];
// [المفتاح، اللون، اسمه]
const COLORS = [
  ['red', '#c0392b', 'أحمر'], ['orange', '#d35400', 'برتقالي'], ['amber', '#a86f12', 'عسلي'], ['green', '#2e7d32', 'أخضر'],
  ['teal', '#00796b', 'فيروزي'], ['sky', '#0277a8', 'سماوي'], ['blue', '#1e5bb8', 'أزرق'], ['navy', '#243b6b', 'كحلي'],
  ['purple', '#6a3ea1', 'بنفسجي'], ['pink', '#b0306f', 'وردي'], ['brown', '#795548', 'بني'], ['slate', '#455a64', 'رمادي']
];

const root = path.join(__dirname, '..');
const out = {};   // مسار نسبي => المحتوى
const XML = '<?xml version="1.0" encoding="utf-8"?>\n<!-- مولَّد من android/gen-disguise.js: لا تعدّله يدوياً -->\n';
const NS = 'xmlns:android="http://schemas.android.com/apk/res/android"';
const vector = paths => XML + `<vector ${NS} android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">\n` +
  paths.map(p => p.w
    ? `    <path android:pathData="${p.d}" android:strokeColor="#ffffff" android:strokeWidth="${p.w}" android:strokeLineCap="round" android:strokeLineJoin="round" />\n`
    : `    <path android:pathData="${p.d}" android:fillColor="#ffffff" android:fillType="evenOdd" />\n`).join('') + '</vector>\n';

for (const [key, , paths] of ICONS) {
  out[`android/res/drawable/t_${key}.xml`] = vector(paths);
  // مقدمة الأيقونة المتكيّفة: الرسم داخل المنطقة الآمنة
  out[`android/res/drawable/g_${key}.xml`] = XML + `<inset ${NS} android:drawable="@drawable/t_${key}" android:inset="29%" />\n`;
  for (const [color] of COLORS) {
    out[`android/res/mipmap-anydpi-v26/d_${key}_${color}.xml`] = XML + `<adaptive-icon ${NS}>\n` +
      `    <background android:drawable="@color/c_${color}" />\n    <foreground android:drawable="@drawable/g_${key}" />\n</adaptive-icon>\n`;
  }
}
out['android/res/values/disguise.xml'] = XML + '<resources>\n' +
  COLORS.map(([k, hex]) => `    <color name="c_${k}">${hex}</color>\n`).join('') +
  ICONS.map(([k, name]) => `    <string name="dn_${k}">${name}</string>\n`).join('') + '</resources>\n';

const list = a => a.map(x => `"${x}"`).join(', ');
out['android/java/DisguiseList.java'] = `package io.github.qs710.debts;

// مولَّد من android/gen-disguise.js: لا تعدّله يدوياً
final class DisguiseList {
    static final String[] ICONS = { ${list(ICONS.map(i => i[0]))} };
    static final String[] NAMES = { ${list(ICONS.map(i => i[1]))} };
    static final String[] COLORS = { ${list(COLORS.map(x => x[0]))} };
}
`;

// يستبدل ما بين علامتين في ملف مكتوب يدوياً
function between(file, open, close, body) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const a = text.indexOf(open), b = text.indexOf(close);
  if (a < 0 || b < a) throw new Error('markers missing in ' + file);
  out[file] = text.slice(0, a + open.length) + '\n' + body + text.slice(b);
}
const aliases = ICONS.map(([k]) => COLORS.map(([color]) =>
  `        <activity-alias android:name=".Alias_${k}_${color}" android:targetActivity=".AppActivity" android:exported="true"\n` +
  `            android:enabled="false" android:label="@string/dn_${k}" android:icon="@mipmap/d_${k}_${color}">\n` +
  '            <intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter>\n' +
  '        </activity-alias>\n').join('')).join('');
between('android/AndroidManifest.xml', '<!-- gen:aliases -->', '        <!-- /gen:aliases -->', aliases);
between('src/custom.js', '/* gen:data */', '  /* /gen:data */',
  '  var ICONS = [\n' + ICONS.map(([k, name, paths]) => '    ' + JSON.stringify([k, name, paths.map(p => p.w ? [p.d, p.w] : [p.d])])).join(',\n') + '\n  ];\n' +
  '  var COLORS = ' + JSON.stringify(COLORS) + ';\n');

module.exports = { out, ICONS, COLORS };
if (require.main === module) {
  for (const [file, text] of Object.entries(out)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  console.log(ICONS.length, 'icons x', COLORS.length, 'colors');
}
