package io.github.qs710.debts;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;

/** يعطي تطبيق المشاركة قراءة ملف واحد من cache/shared/<مجلد عشوائي>/<اسم>، ولا شيء غيره. */
public class FilesProvider extends ContentProvider {
    private File file(Uri uri) throws FileNotFoundException {
        // المسار جزآن بالضبط؛ الأجزاء مفكوكة الترميز، فنرفض «%2F» و«..» هنا
        List<String> p = uri.getPathSegments();
        if (p.size() != 2 || !p.get(0).matches("[0-9a-f]{32}")) throw new FileNotFoundException();
        String name = p.get(1);
        if (name.isEmpty() || name.startsWith(".") || name.indexOf('/') >= 0 || name.indexOf('\0') >= 0) {
            throw new FileNotFoundException();
        }
        File f = new File(new File(new File(getContext().getCacheDir(), "shared"), p.get(0)), name);
        if (!f.isFile()) throw new FileNotFoundException();
        return f;
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] projection, String s, String[] a, String o) {
        try {
            File f = file(uri);
            MatrixCursor c = new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
            c.addRow(new Object[] { f.getName(), f.length() });
            return c;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override public String getType(Uri uri) {
        String n = String.valueOf(uri.getLastPathSegment());
        if (n.endsWith(".apk")) return "application/vnd.android.package-archive";
        if (n.endsWith(".pdf")) return "application/pdf";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        return "application/octet-stream";
    }

    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
