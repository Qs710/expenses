package io.github.qs710.debts;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.database.Cursor;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.hardware.fingerprint.FingerprintManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.provider.ContactsContract;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class AppActivity extends Activity {
    // أصل وهمي ثابت: يبقى التخزين نفسه بين التحديثات، ولا يخرج أي طلب له إلى الشبكة
    private static final String HOST = "appassets.androidplatform.net";
    private static final int REQ_FILE = 1, REQ_CONTACT = 2, REQ_SAVE = 3, REQ_AUTO = 4, REQ_SMS = 5, REQ_CONTACTS = 6, REQ_ACCOUNT = 7;
    private static final int MAX_CONTACTS = 5000, MAX_PHONES = 10, MAX_TEXT = 4000, MAX_FILE = 30 * 1024 * 1024;
    private String shortcut; // مصروف/دخل من ودجت أو اختصار، ينتظر تحميل الصفحة
    private int smsDays = 31;
    // خيط واحد: الكتابات تصل للملف بترتيبها
    private static final ExecutorService AUTO_WRITER = Executors.newSingleThreadExecutor();

    private WebView web;
    private boolean pageReady, exportedPending;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingSave; // اسم ملف في cache/pending ينتظر أن يختار المستخدم مكان حفظه

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) pendingSave = state.getString("pendingSave");
        cleanCache(pendingSave);
        applySecure(getSharedPreferences("screen", MODE_PRIVATE).getBoolean("secure", false));
        web = new WebView(this);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF008069);
        frame = root;
        applyColor(getSharedPreferences("screen", MODE_PRIVATE).getString("color", "#008069"));
        root.addView(web);
        setContentView(root);
        describeTask();
        // أندرويد 15 يرسم تحت أشرطة النظام؛ نترك لها مساحة وللوحة المفاتيح
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "AndroidApp");

        // عند إعادة إنشاء الشاشة لا نكرر الاختصار
        if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) readShortcut(getIntent());

        web.setWebViewClient(new WebViewClient() {
            // ذاكرة قليلة قد تقتل محرك الصفحة؛ نعيد إنشاء الشاشة بدل انهيار التطبيق
            @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
                ((android.view.ViewGroup) v.getParent()).removeView(v);
                v.destroy();
                recreate();
                return true;
            }

            // إذا أُعيد إنشاء الشاشة، ننتظر تحميل الصفحة قبل إبلاغها بنجاح الحفظ
            @Override public void onPageFinished(WebView v, String url) {
                pageReady = true;
                runShortcut();
                if (exportedPending) exported();
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                try {
                    if ("/index.html".equals(u.getPath())) {
                        return new WebResourceResponse("text/html", "utf-8", getAssets().open("index.html"));
                    }
                } catch (IOException ignored) { }
                return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
            }

            // لا تنقل داخل التطبيق لغير صفحتنا، حتى لا يصل موقع آخر للجسر
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (HOST.equals(r.getUrl().getHost())) return false;
                start(new Intent(Intent.ACTION_VIEW, r.getUrl()));
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onJsConfirm(WebView v, String url, String message, JsResult result) {
                if (stopped) {
                    result.cancel();
                    return true;
                }
                track(new AlertDialog.Builder(AppActivity.this).setMessage(message)
                    .setPositiveButton("موافق", (d, w) -> result.confirm())
                    .setNegativeButton("إلغاء", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show());
                return true;
            }

            @Override public boolean onJsAlert(WebView v, String url, String message, JsResult result) {
                if (stopped) {
                    result.confirm();
                    return true;
                }
                track(new AlertDialog.Builder(AppActivity.this).setMessage(message)
                    .setPositiveButton("موافق", (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.confirm()).show());
                return true;
            }

            // الصفحة لا تستعمل prompt، لكن النافذة الافتراضية لا يغلقها القفل، فنستبدلها بنافذة متتبَّعة
            @Override public boolean onJsPrompt(WebView v, String url, String message, String value, android.webkit.JsPromptResult result) {
                if (stopped) {
                    result.cancel();
                    return true;
                }
                android.widget.EditText input = new android.widget.EditText(AppActivity.this);
                input.setText(value);
                track(new AlertDialog.Builder(AppActivity.this).setMessage(message).setView(input)
                    .setPositiveButton("موافق", (d, w) -> result.confirm(input.getText().toString()))
                    .setNegativeButton("إلغاء", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show());
                return true;
            }

            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try {
                    startActivityForResult(i, REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        web.loadUrl("https://" + HOST + "/index.html");
    }

    private final java.util.List<AlertDialog> dialogs = new java.util.ArrayList<>();

    // بعد الخروج من التطبيق لا تُفتح نافذة: ما يبقى من أسئلة الصفحة يُلغى (والإلغاء لا يغيّر شيئاً)
    private boolean stopped;

    @Override protected void onStart() {
        super.onStart();
        stopped = false;
    }

    private void track(AlertDialog d) {
        dialogs.add(d);
    }

    @Override protected void onStop() {
        super.onStop();
        stopped = true;
        for (AlertDialog d : dialogs) if (d.isShowing()) d.cancel();
        dialogs.clear();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("pendingSave", pendingSave);
    }

    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        web.getSettings().setTextZoom(Math.round(c.fontScale * 100));
    }

    private View frame;

    // اسم التطبيق وأيقونته في «الأخيرة» يتبعان التخفي
    @SuppressWarnings("deprecation")
    private void describeTask() {
        setTitle(Disguise.label(this));
        setTaskDescription(new android.app.ActivityManager.TaskDescription(Disguise.label(this), Disguise.bitmap(this)));
    }

    private void applyColor(String hex) {
        if (hex == null || !hex.matches("#[0-9a-fA-F]{6}")) return;
        // ألوان الإصدارات السابقة المحفوظة على الجهاز تتحول لألوان «Wallet»
        String[][] old = { { "#0f5e61", "#008069" }, { "#0f766e", "#0d3b32" }, { "#1d4ed8", "#14286b" }, { "#6d28d9", "#3b1670" }, { "#92400e", "#4a2c0a" }, { "#334155", "#1f2937" } };
        for (String[] pair : old) if (pair[0].equalsIgnoreCase(hex)) hex = pair[1];
        int color = android.graphics.Color.parseColor(hex);
        frame.setBackgroundColor(color);
        getWindow().setStatusBarColor(color);
    }

    // الرابط ثابت هنا ولا يأتي من الصفحة
    private static final String UPDATE_URL = "https://qs710.github.io/expenses/debts/debts.apk";
    private volatile boolean updating;

    private void updateState(String state, int percent) {
        runOnUiThread(() -> web.evaluateJavascript("window.onUpdate && window.onUpdate('" + state + "'," + percent + ")", null));
    }

    private void downloadUpdate() {
        File shared = new File(getCacheDir(), "shared");
        deleteOlderThan(shared, System.currentTimeMillis() - 24L * 60 * 60 * 1000);
        String id = randomId();
        File dir = new File(shared, id);
        File apk = new File(dir, "debts-update.apk");
        javax.net.ssl.HttpsURLConnection c = null;
        try {
            if (!dir.mkdirs()) throw new IOException("mkdirs");
            c = (javax.net.ssl.HttpsURLConnection) new java.net.URL(UPDATE_URL + "?t=" + System.currentTimeMillis()).openConnection();
            c.setConnectTimeout(20000);
            c.setReadTimeout(20000);
            if (c.getResponseCode() != 200) throw new IOException("http");
            long total = c.getContentLength(), done = 0;
            int shown = -1;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                byte[] buf = new byte[32768];
                for (int n; (n = in.read(buf)) > 0; ) {
                    done += n;
                    if (done > 30L * 1024 * 1024) throw new IOException("too big");
                    out.write(buf, 0, n);
                    int percent = total > 0 ? (int) (done * 100 / total) : 0;
                    if (percent != shown) updateState("downloading", shown = percent);
                }
            }
            // نثبّت فقط تحديثاً لهذا التطبيق وأحدث من الحالي
            android.content.pm.PackageInfo next = getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
            android.content.pm.PackageInfo now = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (next == null || !getPackageName().equals(next.packageName) || next.versionCode <= now.versionCode) {
                apk.delete();
                updateState("bad", 0);
                return;
            }
            Uri uri = new Uri.Builder().scheme("content").authority(getPackageName() + ".files")
                .appendPath(id).appendPath(apk.getName()).build();
            Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            // لا يُفتح المثبّت والتطبيق في الخلفية؛ ننتظر العودة
            runOnUiThread(() -> { pendingInstall = i; runInstall(); });
        } catch (Exception e) {
            apk.delete();
            updateState("failed", 0);
        } finally {
            if (c != null) c.disconnect();
            updating = false;
        }
    }

    private void readShortcut(Intent i) {
        String a = i == null ? null : i.getAction();
        if ((getPackageName() + ".EXPENSE").equals(a)) shortcut = "expense";
        else if ((getPackageName() + ".INCOME").equals(a)) shortcut = "income";
    }

    private void runShortcut() {
        if (!pageReady || shortcut == null) return;
        web.evaluateJavascript("window.onShortcut && window.onShortcut('" + shortcut + "')", null);
        shortcut = null;
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        readShortcut(intent);
        runShortcut();
    }

    private void sendSms(String json) {
        runOnUiThread(() -> web.evaluateJavascript("window.onSms && window.onSms(" + json + ")", null));
    }

    // رسائل الوارد التي فيها رقم فقط؛ التحليل والمراجعة في الصفحة
    private void loadSms() {
        int days = smsDays;
        new Thread(() -> {
            org.json.JSONArray list = new org.json.JSONArray();
            long since = System.currentTimeMillis() - days * 24L * 60 * 60 * 1000;
            try (Cursor c = getContentResolver().query(Uri.parse("content://sms/inbox"), new String[] { "body", "date", "address" },
                    "date > ?", new String[] { String.valueOf(since) }, "date DESC")) {
                java.text.SimpleDateFormat day = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US);
                while (c != null && c.moveToNext() && list.length() < 2000) {
                    String body = c.getString(0);
                    if (body == null || body.length() > 1000 || !body.matches("(?s).*[0-9\u0660-\u0669].*")) continue;
                    list.put(new JSONObject().put("body", body).put("date", day.format(new java.util.Date(c.getLong(1))))
                        .put("from", c.getString(2) == null ? "" : c.getString(2))
                        .put("ts", c.getLong(1)));
                }
            } catch (Exception e) {
                sendSms("null");
                return;
            }
            // JSON صالح كجافاسكربت بعد تهريب فاصلي الأسطر
            sendSms(list.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"));
        }).start();
    }

    @Override public void onRequestPermissionsResult(int req, String[] permissions, int[] results) {
        boolean ok = results.length > 0 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
        if (req == REQ_SMS) {
            if (ok) loadSms();
            else sendSms("null");
        } else if (req == REQ_CONTACTS) {
            if (ok) loadContacts();
            // بلا «سبب» بعد الرفض = لن يسأل أندرويد من جديد. النتيجة الفارغة (انقطاع) ليست رفضاً
            else sendContacts(results.length > 0 && !shouldShowRequestPermissionRationale(android.Manifest.permission.READ_CONTACTS)
                ? "null,true" : "null");
        }
    }

    private boolean contactsAllowed() {
        return checkSelfPermission(android.Manifest.permission.READ_CONTACTS) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    private void sendContacts(String json) {
        runOnUiThread(() -> web.evaluateJavascript("window.onContacts && window.onContacts(" + json + ")", null));
    }

    // الأسماء والأرقام فقط، تُعطى للصفحة لتختار منها؛ لا تُحفظ هنا ولا تُرسل
    private void loadContacts() {
        new Thread(() -> {
            java.util.LinkedHashMap<Long, JSONObject> found = new java.util.LinkedHashMap<>();
            String[] columns = { ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER };
            try (Cursor c = getContentResolver().query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI, columns, null, null,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC")) {
                while (c != null && c.moveToNext()) {
                    String name = c.getString(1), number = c.getString(2);
                    if (name == null || number == null || number.length() > 40) continue;
                    JSONObject item = found.get(c.getLong(0));
                    if (item == null) {
                        if (found.size() >= MAX_CONTACTS) continue;
                        item = new JSONObject().put("name", name.length() > 200 ? name.substring(0, 200) : name)
                            .put("phones", new org.json.JSONArray());
                        found.put(c.getLong(0), item);
                    }
                    org.json.JSONArray phones = item.getJSONArray("phones");
                    if (phones.length() < MAX_PHONES) phones.put(number);
                }
            } catch (Exception e) {
                sendContacts("null");
                return;
            }
            sendContacts(new org.json.JSONArray(found.values()).toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"));
        }).start();
    }

    private Intent pendingInstall;
    private boolean resumed;

    private void runInstall() {
        if (!resumed || pendingInstall == null) return;
        Intent i = pendingInstall;
        pendingInstall = null;
        updateState(start(i) ? "ready" : "failed", 100);
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        runInstall();
    }

    @Override protected void onPause() {
        resumed = false;
        super.onPause();
    }

    private void applySecure(boolean on) {
        if (on) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
    }

    private void biometricResult(boolean ok) {
        web.evaluateJavascript("window.onBiometric && window.onBiometric(" + ok + ")", null);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.appBack && window.appBack())", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    private static final String DRIVE_SCOPE = "oauth2:https://www.googleapis.com/auth/drive.appdata";

    private void askDriveToken(final int id, final String email, final boolean refresh) {
        final android.accounts.AccountManager manager = android.accounts.AccountManager.get(this);
        final android.accounts.Account account = new android.accounts.Account(email, "com.google");
        manager.getAuthToken(account, DRIVE_SCOPE, null, this, new android.accounts.AccountManagerCallback<android.os.Bundle>() {
            @Override public void run(android.accounts.AccountManagerFuture<android.os.Bundle> future) {
                String token = null, error = "";
                try {
                    token = future.getResult().getString(android.accounts.AccountManager.KEY_AUTHTOKEN);
                } catch (Exception e) {
                    error = String.valueOf(e.getMessage());
                }
                // رمز منتهٍ: نبطله ونطلب غيره مرة واحدة
                if (refresh && token != null) {
                    manager.invalidateAuthToken("com.google", token);
                    askDriveToken(id, email, false);
                    return;
                }
                web.evaluateJavascript("window.onDriveToken && window.onDriveToken(" + id + ","
                    + (token == null ? "null" : JSONObject.quote(token)) + "," + JSONObject.quote(error) + ")", null);
            }
        }, null);
    }

    @Override protected void onActivityResult(int req, int code, Intent data) {
        Uri uri = code == RESULT_OK && data != null ? data.getData() : null;
        if (req == REQ_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(uri == null ? null : new Uri[] { uri });
            fileCallback = null;
        } else if (req == REQ_CONTACT && uri != null) {
            String[] cols = { ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER };
            try (Cursor c = getContentResolver().query(uri, cols, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    web.evaluateJavascript("window.onContactPicked && window.onContactPicked("
                        + JSONObject.quote(String.valueOf(c.getString(0))) + "," + JSONObject.quote(String.valueOf(c.getString(1))) + ")", null);
                }
            }
        } else if (req == REQ_ACCOUNT) {
            String name = code == RESULT_OK && data != null ? data.getStringExtra(android.accounts.AccountManager.KEY_ACCOUNT_NAME) : null;
            if (name != null) web.evaluateJavascript("window.onDriveAccount && window.onDriveAccount(" + JSONObject.quote(name) + ")", null);
        } else if (req == REQ_AUTO) {
            if (uri != null) keepAutoBackup(uri);
            web.evaluateJavascript("window.onAutoBackupPicked && window.onAutoBackupPicked()", null);
        } else if (req == REQ_SAVE) {
            if (uri != null) finishSave(uri);
            clearPending();
        }
    }

    private SharedPreferences autoPrefs() {
        return getSharedPreferences("auto-backup", MODE_PRIVATE);
    }

    private void keepAutoBackup(Uri uri) {
        try {
            getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException e) {
            return; // بدون إذن دائم لا ينفع النسخ التلقائي
        }
        String name = "debts-backup-auto.json";
        try (Cursor c = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) name = c.getString(0);
        } catch (Exception ignored) { }
        stopAutoBackup();
        autoPrefs().edit().putString("uri", uri.toString()).putString("name", name).apply();
    }

    private void stopAutoBackup() {
        String old = autoPrefs().getString("uri", null);
        if (old != null) {
            try {
                getContentResolver().releasePersistableUriPermission(Uri.parse(old), Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            } catch (SecurityException ignored) { }
        }
        autoPrefs().edit().clear().apply();
    }

    // كشوف ونسخ بقيت من مرات سابقة لا تبقى في الذاكرة المؤقتة. الملف المنتظر حفظه يبقى
    private void cleanCache(String keep) {
        long started = System.currentTimeMillis();
        new Thread(() -> {
            // ساعة: قد يكون تطبيق المراسلة ما زال يقرأ كشفاً شورك للتو
            deleteOlderThan(new File(getCacheDir(), "shared"), started - 60L * 60 * 1000);
            File[] old = pendingDir().listFiles();
            if (old != null) for (File f : old) {
                if (!f.getName().equals(keep) && f.lastModified() < started) f.delete();
            }
        }).start();
    }

    private File pendingDir() {
        return new File(getCacheDir(), "pending");
    }

    private void clearPending() {
        File[] old = pendingDir().listFiles();
        if (old != null) for (File f : old) f.delete();
        pendingSave = null;
    }

    private void finishSave(Uri uri) {
        File f = pendingSave == null ? null : new File(pendingDir(), pendingSave);
        boolean opened = false;
        if (f != null && f.isFile()) {
            try (InputStream in = new FileInputStream(f);
                 OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                opened = true;
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                out.flush();
            } catch (Exception e) {
                if (opened) delete(uri); // ملف ناقص أسوأ من لا ملف
                toast("تعذّر حفظ الملف");
                return;
            }
            toast("تم الحفظ");
            exported();
        } else {
            // لا نحذف إلا المستند الفارغ: قد يكون المستخدم اختار ملفاً قديماً ليستبدله
            if (isEmpty(uri)) delete(uri);
            toast("تعذّر الحفظ، أعد التصدير");
        }
    }

    private boolean isEmpty(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            return c != null && c.moveToFirst() && !c.isNull(0) && c.getLong(0) == 0;
        } catch (Exception e) {
            return false;
        }
    }

    private void delete(Uri uri) {
        try {
            DocumentsContract.deleteDocument(getContentResolver(), uri);
        } catch (Exception ignored) { }
    }

    private void exported() {
        exportedPending = !pageReady;
        if (pageReady) web.evaluateJavascript("window.onExported && window.onExported()", null);
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private boolean start(Intent i) {
        try {
            startActivity(i);
            return true;
        } catch (ActivityNotFoundException e) {
            return false;
        }
    }

    /** يكتب الملف في مجلد عشوائي داخل cache/shared ويعيد رابطه للمشاركة. */
    private Uri cacheFile(String name, byte[] bytes) throws IOException {
        File shared = new File(getCacheDir(), "shared");
        deleteOlderThan(shared, System.currentTimeMillis() - 24L * 60 * 60 * 1000);
        // مجلد جديد لكل مشاركة: رابط سبق منحه لا يشير أبداً لملف آخر
        String id = randomId();
        File dir = new File(shared, id);
        if (!dir.mkdirs()) throw new IOException("mkdirs");
        File f = new File(dir, safeName(name));
        write(f, bytes);
        return new Uri.Builder().scheme("content").authority(getPackageName() + ".files")
            .appendPath(id).appendPath(f.getName()).build();
    }

    private static void deleteOlderThan(File dir, long limit) {
        File[] list = dir.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (f.isDirectory()) deleteOlderThan(f, limit);
            // المجلد لا يُحذف إلا إذا صار فارغاً
            if (f.lastModified() < limit) f.delete();
        }
    }

    private static String randomId() {
        return UUID.randomUUID().toString().replace("-", "");
    }

    private static void write(File f, byte[] bytes) throws IOException {
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(bytes);
        }
    }

    // يبقي اللاتينية والعربية (حروفاً وحركات وأرقاماً)، دون محارف الاتجاه والفواصل
    private static String safeName(String name) {
        String n = name.replaceAll(
            "[^A-Za-z0-9._\\-\u0621-\u065F\u0660-\u0669\u066E-\u06D3\u06D5\u06F0-\u06FC]", "_");
        if (n.startsWith(".")) n = "file" + n;
        if (n.length() > 100) { // حد اسم الملف 255 بايتاً والحرف العربي بايتان
            int dot = n.lastIndexOf('.');
            String ext = dot > 0 && n.length() - dot <= 10 ? n.substring(dot) : "";
            n = n.substring(0, 100 - ext.length()) + ext;
        }
        return n.isEmpty() ? "file" : n;
    }

    private static Intent sendIntent(Uri uri, String type) {
        Intent i = new Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        i.setClipData(android.content.ClipData.newRawUri("", uri));
        return i;
    }

    private static String pkg(String app) {
        return "wab".equals(app) ? "com.whatsapp.w4b" : "com.whatsapp";
    }

    private class Bridge {
        @JavascriptInterface public void exportFile(String name, String type, String base64) {
            final byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            runOnUiThread(() -> track(new AlertDialog.Builder(AppActivity.this)
                .setTitle(safeName(name))
                .setPositiveButton("حفظ على الهاتف", (d, w) -> {
                    clearPending();
                    try {
                        String id = randomId();
                        pendingDir().mkdirs();
                        write(new File(pendingDir(), id), bytes);
                        pendingSave = id;
                    } catch (IOException e) {
                        clearPending();
                        toast("تعذّر تجهيز الملف");
                        return;
                    }
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(type.split(";")[0]).putExtra(Intent.EXTRA_TITLE, safeName(name));
                    try {
                        startActivityForResult(i, REQ_SAVE);
                    } catch (ActivityNotFoundException e) {
                        clearPending();
                        toast("لا يوجد تطبيق ملفات؛ استعمل المشاركة");
                    }
                })
                .setNegativeButton("مشاركة", (d, w) -> {
                    try {
                        start(Intent.createChooser(sendIntent(cacheFile(name, bytes), type.split(";")[0]), "مشاركة"));
                        // لا نعرف إن اكتملت المشاركة، فلا نسجلها كنسخة احتياطية
                    } catch (IOException e) {
                        toast("تعذّر تجهيز الملف");
                    }
                })
                .show()));
        }

        @JavascriptInterface public void readSms(int days) {
            runOnUiThread(() -> {
                smsDays = Math.max(1, Math.min(days, 366));
                if (checkSelfPermission(android.Manifest.permission.READ_SMS) == android.content.pm.PackageManager.PERMISSION_GRANTED) loadSms();
                else requestPermissions(new String[] { android.Manifest.permission.READ_SMS }, REQ_SMS);
            });
        }

        @JavascriptInterface public void setWidget(String value, String sub) {
            getSharedPreferences("widget", MODE_PRIVATE).edit().putString("value", value).putString("sub", sub)
                .putString("month", BalanceWidget.month()).apply();
            BalanceWidget.refresh(AppActivity.this);
        }

        // حساب جوجل للمزامنة: شاشة اختيار الحساب من النظام، ثم رمز وصول لمجلد التطبيق في Drive فقط
        @JavascriptInterface public void drivePick() {
            runOnUiThread(new Runnable() { @Override public void run() {
                startActivityForResult(android.accounts.AccountManager.newChooseAccountIntent(
                    null, null, new String[] { "com.google" }, null, null, null, null), REQ_ACCOUNT);
            } });
        }

        @JavascriptInterface public void driveToken(final int id, final String email, final boolean refresh) {
            runOnUiThread(new Runnable() { @Override public void run() { askDriveToken(id, email, refresh); } });
        }

        @JavascriptInterface public void installUpdate() {
            runOnUiThread(() -> {
                if (!getPackageManager().canRequestPackageInstalls()) {
                    // مرة واحدة: يسمح المستخدم للتطبيق بتثبيت تحديثاته
                    updateState("permission", 0);
                    start(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())));
                    return;
                }
                if (updating) return;
                updating = true;
                new Thread(AppActivity.this::downloadUpdate).start();
            });
        }

        @JavascriptInterface public void setColor(String hex) {
            getSharedPreferences("screen", MODE_PRIVATE).edit().putString("color", hex).apply();
            runOnUiThread(() -> applyColor(hex));
        }

        @JavascriptInterface public String getDisguise() {
            try {
                String[] now = Disguise.current(AppActivity.this);
                return new org.json.JSONObject().put("icon", now[0]).put("color", now[1]).put("name", Disguise.typed(AppActivity.this)).toString();
            } catch (org.json.JSONException e) {
                return "";
            }
        }

        @JavascriptInterface public void setDisguise(String icon, String color, String name) {
            runOnUiThread(() -> {
                if (!Disguise.set(AppActivity.this, icon, color, name)) return;
                describeTask();
                QuickWidget.refresh(AppActivity.this);
                BalanceWidget.refresh(AppActivity.this);
                if (!Disguise.pin(AppActivity.this, false)) cannotPin();
            });
        }

        @JavascriptInterface public void pinShortcut() {
            runOnUiThread(() -> { if (!Disguise.pin(AppActivity.this, true)) cannotPin(); });
        }

        private void cannotPin() {
            android.widget.Toast.makeText(AppActivity.this, "تعذر إضافة الاختصار على هذا الهاتف", android.widget.Toast.LENGTH_LONG).show();
        }

        @JavascriptInterface public boolean canAddTile() {
            return Build.VERSION.SDK_INT >= 33;
        }

        @JavascriptInterface public void addTile() {
            if (Build.VERSION.SDK_INT < 33) return;
            runOnUiThread(() -> getSystemService(android.app.StatusBarManager.class).requestAddTileService(
                new android.content.ComponentName(AppActivity.this, OpenTile.class), Disguise.label(AppActivity.this),
                android.graphics.drawable.Icon.createWithResource(AppActivity.this, Disguise.glyph(AppActivity.this)),
                getMainExecutor(), result -> {
                    // عند الإضافة الجديدة يعرض النظام نافذته؛ نبلّغ فقط إن كان مضافاً
                    if (result == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED) {
                        android.widget.Toast.makeText(AppActivity.this, "الزر مضاف من قبل", android.widget.Toast.LENGTH_SHORT).show();
                    }
                }));
        }

        @JavascriptInterface public void setSecure(boolean on) {
            getSharedPreferences("screen", MODE_PRIVATE).edit().putBoolean("secure", on).apply();
            runOnUiThread(() -> applySecure(on));
        }

        @JavascriptInterface public double uptime() {
            return android.os.SystemClock.elapsedRealtime();
        }

        @JavascriptInterface public String autoBackupName() {
            return autoPrefs().getString("name", "");
        }

        @JavascriptInterface public void autoBackupPick() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json").putExtra(Intent.EXTRA_TITLE, "debts-backup-auto.json");
                try {
                    startActivityForResult(i, REQ_AUTO);
                } catch (ActivityNotFoundException e) {
                    toast("لا يوجد تطبيق ملفات");
                }
            });
        }

        @JavascriptInterface public void autoBackupStop() {
            stopAutoBackup();
        }

        // صامت: النتيجة تعود للصفحة وتظهر في شاشة النسخ فقط
        @JavascriptInterface public void autoBackupWrite(String json) {
            final String target = autoPrefs().getString("uri", null);
            if (target == null) return;
            AUTO_WRITER.execute(() -> {
                boolean ok = false;
                try (OutputStream out = getContentResolver().openOutputStream(Uri.parse(target), "wt")) {
                    out.write(json.getBytes(StandardCharsets.UTF_8));
                    out.flush();
                    ok = true;
                } catch (Exception ignored) { }
                final boolean done = ok;
                runOnUiThread(() -> {
                    if (!isDestroyed()) web.evaluateJavascript("window.onAutoBackup && window.onAutoBackup(" + done + ")", null);
                });
            });
        }

        @JavascriptInterface public boolean canBiometric() {
            try {
                return bioAvailable();
            } catch (RuntimeException e) {
                return false; // القفل بالرمز يجب أن يعمل حتى لو فشل فحص البصمة
            }
        }

        private boolean bioAvailable() {
            if (Build.VERSION.SDK_INT >= 29) {
                BiometricManager m = getSystemService(BiometricManager.class);
                return m != null && m.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
            }
            if (Build.VERSION.SDK_INT >= 28) {
                FingerprintManager f = getSystemService(FingerprintManager.class);
                return f != null && f.isHardwareDetected() && f.hasEnrolledFingerprints();
            }
            return false;
        }

        @JavascriptInterface public void biometric() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT < 28) { biometricResult(false); return; }
                try {
                    new BiometricPrompt.Builder(AppActivity.this)
                        .setTitle(Disguise.on(AppActivity.this) ? "فتح القفل" : "Wallet")
                        .setNegativeButton("استعمل الرمز", getMainExecutor(), (d, w) -> biometricResult(false))
                        .build()
                        .authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) { biometricResult(true); }
                            @Override public void onAuthenticationError(int code, CharSequence text) { biometricResult(false); }
                        });
                } catch (RuntimeException e) {
                    biometricResult(false);
                }
            });
        }

        @JavascriptInterface public void pickContact() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
                try {
                    startActivityForResult(i, REQ_CONTACT);
                } catch (ActivityNotFoundException e) {
                    toast("لا يوجد تطبيق جهات اتصال");
                }
            });
        }

        @JavascriptInterface public boolean contactsGranted() {
            return contactsAllowed();
        }

        // الإذن يُطلب عند أول استعمال فقط؛ الصفحة تشرح السبب قبل ذلك
        @JavascriptInterface public void readContacts() {
            runOnUiThread(() -> {
                if (contactsAllowed()) loadContacts();
                else requestPermissions(new String[] { android.Manifest.permission.READ_CONTACTS }, REQ_CONTACTS);
            });
        }

        // يفتح تطبيق الرسائل بنص جاهز؛ الإرسال بضغطة المستخدم هناك (لا صلاحية SEND_SMS)
        @JavascriptInterface public void sendSms(String phone, String text) {
            if (phone == null || !phone.matches("[1-9]\\d{7,14}") || text == null || text.length() > MAX_TEXT) return;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:+" + phone)).putExtra("sms_body", text);
                if (!start(i)) toast("لا يوجد تطبيق رسائل");
            });
        }

        @JavascriptInterface public void openChat(String phone, String app, String text) {
            if (phone == null || !phone.matches("[1-9]\\d{7,14}") || text == null || text.length() > MAX_TEXT) return;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + phone + "?text=" + Uri.encode(text)));
                if (!start(new Intent(i).setPackage(pkg(app)))) {
                    toast(("wab".equals(app) ? "واتساب الأعمال" : "واتساب") + " غير مثبت");
                    if (!start(i)) toast("لا يوجد تطبيق يفتح الرابط");
                }
            });
        }

        @JavascriptInterface public void sendToWhatsApp(String name, String type, String base64, String phone, String app) {
            if (name == null || phone == null || base64 == null || base64.length() > MAX_FILE
                    || !("application/pdf".equals(type) || "image/png".equals(type))) return;
            final byte[] bytes;
            try {
                bytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                return;
            }
            runOnUiThread(() -> {
                try {
                    Intent i = sendIntent(cacheFile(name, bytes), type);
                    if (phone.matches("[1-9]\\d{7,14}")) {
                        // «jid» غير موثقة رسمياً من واتساب: تفتح محادثة الرقم مباشرة، وإن تجاهلها يختار المستخدم بنفسه
                        Intent direct = new Intent(i).setPackage(pkg(app)).putExtra("jid", phone + "@s.whatsapp.net");
                        if (start(direct)) return;
                        toast(("wab".equals(app) ? "واتساب الأعمال" : "واتساب") + " غير مثبت");
                    }
                    start(Intent.createChooser(i, "إرسال الكشف"));
                } catch (IOException e) {
                    toast("تعذّر تجهيز الملف");
                }
            });
        }
    }
}
