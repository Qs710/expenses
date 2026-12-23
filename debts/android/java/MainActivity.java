package io.github.qs710.debts;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.ContactsContract;
import android.util.Base64;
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
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

public class MainActivity extends Activity {
    // أصل وهمي ثابت: يبقى التخزين نفسه بين التحديثات، ولا يخرج أي طلب له إلى الشبكة
    private static final String HOST = "appassets.androidplatform.net";
    private static final int REQ_FILE = 1, REQ_CONTACT = 2, REQ_SAVE = 3;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private byte[] pendingSave;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF0F766E);
        root.addView(web);
        setContentView(root);
        // أندرويد 15 يرسم تحت أشرطة النظام؛ نترك لها مساحة وللوحة المفاتيح
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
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

        web.setWebViewClient(new WebViewClient() {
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
                new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton("موافق", (d, w) -> result.confirm())
                    .setNegativeButton("إلغاء", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }

            @Override public boolean onJsAlert(WebView v, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton("موافق", (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.confirm()).show();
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

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.appBack && window.appBack())", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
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
        } else if (req == REQ_SAVE) {
            if (uri != null && pendingSave != null) {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    out.write(pendingSave);
                    toast("تم الحفظ");
                    exported();
                } catch (Exception e) {
                    toast("تعذّر حفظ الملف");
                }
            }
            pendingSave = null;
        }
    }

    private void exported() {
        web.evaluateJavascript("window.onExported && window.onExported()", null);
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

    /** يكتب الملف في cache/shared (بعد حذف السابق) ويعيد رابطه للمشاركة. */
    private Uri cacheFile(String name, byte[] bytes) throws IOException {
        File dir = new File(getCacheDir(), "shared");
        dir.mkdirs();
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        File f = new File(dir, safeName(name));
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(bytes);
        }
        return new Uri.Builder().scheme("content").authority(getPackageName() + ".files").appendPath(f.getName()).build();
    }

    private static String safeName(String name) {
        String n = name.replaceAll("[^A-Za-z0-9._-]", "_");
        return n.startsWith(".") ? "file" + n : n;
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
            runOnUiThread(() -> new AlertDialog.Builder(MainActivity.this)
                .setTitle(safeName(name))
                .setPositiveButton("حفظ على الهاتف", (d, w) -> {
                    pendingSave = bytes;
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(type.split(";")[0]).putExtra(Intent.EXTRA_TITLE, safeName(name));
                    try {
                        startActivityForResult(i, REQ_SAVE);
                    } catch (ActivityNotFoundException e) {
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
                .show());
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

        @JavascriptInterface public void openChat(String phone, String app, String text) {
            if (!phone.matches("[1-9]\\d{7,14}")) return;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + phone + "?text=" + Uri.encode(text)));
                if (!start(new Intent(i).setPackage(pkg(app)))) {
                    toast(("wab".equals(app) ? "واتساب الأعمال" : "واتساب") + " غير مثبت");
                }
            });
        }

        @JavascriptInterface public void sendToWhatsApp(String name, String type, String base64, String phone, String app) {
            final byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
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
