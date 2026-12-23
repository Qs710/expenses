# سجل الديون — SPEC

تطبيق ويب عربي RTL، موبايل أولاً، يعمل بدون إنترنت، بلا أي مكتبات أو طلبات خارجية. البيانات في localStorage فقط (المفتاح `debts-ledger-v1`).
مجلد `debts/` فقط. لا تلمس أي ملف خارجه. بدون git commit (المنسق يعمله).

## الملفات
- `src/ledger.js` منطق صرف بلا DOM. UMD: `module.exports` في node و `window.Ledger` في المتصفح.
- `src/app.js`, `src/style.css`, `src/template.html` (فيه `/*STYLE*/`, `/*LEDGER*/`, `/*SYNC*/`, `/*EXPORT*/`, `/*CONTACTS*/`, `/*APP*/`).
- `src/sync.js` تشفير ونقل المزامنة، و`apps-script.gs` الطرف السحابي (استثناء «بلا طلبات خارجية»: script.google.com فقط عند تفعيل المزامنة).
- `src/contacts.js` قراءة vCard وروابط واتساب (`parseVCard`, `canTargetApp`, `chatUrl`)، بلا DOM.
- `build.js` يدمج الكل في `index.html` واحد (يُفتح أيضاً من file://). `node build.js`.
- `manifest.json`, `sw.js`, أيقونات (انسخ `../icon-192.png`, `../icon-512.png`). تنبيه: `../sw.js` يحذف كل cache غير `ledger-v1`، وsw الديون يجب أن يحذف فقط caches تبدأ بـ `debts-`.

## المعنى
- `in` = حوالة أخذتها كدين (تزيد ما عليّ). `out` = حوالة أصدرتها لشخص (سداد أو دين له).
- رصيد الشخص = مجموع in − مجموع out. موجب: «عليّ له»، سالب: «إلي عنده»، صفر: «مسدد».
- ملخص الشهر: المتبقي = الراتب + in الشهر − out الشهر (قد يكون سالباً).
- كل المبالغ أعداد صحيحة بالفلس (الدينار = 1000 فلس).

## الحالة
`{version:1, salaryFrom:{"YYYY-MM":fils}, salaries:{"YYYY-MM":fils}, entries:[{id,type:'in'|'out',person,amount,date:'YYYY-MM-DD',note}]}` و`contacts` اختياري: `{nameKey:{name,phone,app:'wa'|'wab'}}` (الرقم دولي بلا +).

## API (كل الدوال نقية لا تعدل المدخل)
- `parseAmount(str)` → فلس أو null. يقبل الأرقام العربية ٠-٩ والفارسية، `.` أو `٫` للكسور، `,` أو `٬` للآلاف (بمواضع صحيحة فقط). حد 3 خانات. >0 و ≤ 1,000,000,000 دينار.
- `formatAmount(fils)` → `"1,234.500"` (مع `-` للسالب، أرقام لاتينية)
- `normalizeName(s)` → trim ودمج المسافات
- `emptyState()`
- `addEntry(state,{type,person,amount:string,date,note})`, `updateEntry(state,id,fields)` → `{ok,state,error}` (error نص عربي)
- `deleteEntry(state,id)` → state
- `setSalary(state,amountString,month,onwards)` → `{ok,state,error}` (onwards = من هذا الشهر وطالع؛ الأشهر السابقة لا تتغير؛ "0" مسموح)
- `nameKey(s)` → مفتاح توحيد الأسماء (أ/ا، ة/ه، ى/ي، الحركات)
- `salaryFor(state,month)` → فلس
- `personBalances(state)` → `[{person,in,out,balance}]`
- `totals(state)` → `{iOwe,owedToMe}`
- `monthSummary(state,month)` → `{salary,in,out,remaining}`
- `serialize(state)` → JSON ؛ `deserialize(text)` → `{ok,state,error}` بتحقق صارم (ملف غير موثوق)
- `toCSV(state)` مع BOM وحماية من حقن المعادلات

- `normalizePhone(s)` → أرقام دولية أو null ؛ `contactFor(state,person)` ؛ `setContact(state,person,phone,app)` → `{ok,state,error}` ؛ `removeContact(state,person)` → state
- `Export.statement(state,key,{asOf,notes})` كشف شخص واحد بصياغة المستلم (لا راتب ولا مجاميع ولا غيره)؛ `statementText(s)`.

## واتساب
`button.wa` بجانب كل شخص يفتح `#wa-dialog`. الملفات عبر `navigator.share` وإلا تنزيل + فتح المحادثة. لا يمكن لصفحة ويب إرفاق ملف لرقم محدد؛ تحديد تطبيق الأعمال فقط في Chrome أندرويد (intent://).

## الواجهة (ids ثابتة)
`#month` (input month) · ملخص: `#sum-salary #sum-in #sum-out #sum-remaining #sum-iowe #sum-owed`
الراتب: `#salary-input`, `#salary-default` (checkbox: من هذا الشهر وطالع), `#salary-save`
حركة: `#entry-form`, `#f-type` (select in/out), `#f-person` (+datalist), `#f-amount` (text inputmode=decimal), `#f-date`, `#f-note`, `#f-submit`, `#f-cancel`, `#form-error`
`#people` (صف لكل شخص `[data-person]`) · `#entries` (صف `[data-id]` فيه `button.edit` و `button.del`)، `#filter` بحث
نسخ احتياطي: `#export-json`, `#import-file`، وتقرير: `#export-scope`, `#export-pdf`, `#export-xlsx`, `#export-png` (`src/export.js`)
الحذف والاستيراد يطلبان تأكيداً بـ `confirm()`. لا innerHTML لبيانات المستخدم. CSP meta يمنع أي اتصال خارجي. بيانات تالفة في التخزين لا تُمسح أبداً: اعرض تنبيهاً واحتفظ بنسخة.
