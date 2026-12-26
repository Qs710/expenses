package io.github.qs710.debts;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;

// «التخفي»: اسم التطبيق وأيقونته على الشاشة
final class Disguise {
    static final String[] KEYS = { "safi", "calc", "files", "photos", "messages", "notes" };
    private static final String[] ALIASES = { "MainActivity", "AliasCalc", "AliasFiles", "AliasPhotos", "AliasMessages", "AliasNotes" };
    private static final String[] LABELS = { "صافي", "آلة حاسبة", "الملفات", "الصور", "الرسائل", "الملاحظات" };
    private static final int[] ICONS = { R.mipmap.ic_launcher, R.mipmap.ic_calc, R.mipmap.ic_files, R.mipmap.ic_photos, R.mipmap.ic_messages, R.mipmap.ic_notes };

    private static ComponentName alias(Context c, int i) {
        return new ComponentName(c, c.getPackageName() + "." + ALIASES[i]);
    }

    // الأيقونة المفعّلة حالياً: نفتح التطبيق من خلالها فلا يظهر اسمه الحقيقي
    static ComponentName component(Context c) { return alias(c, current(c)); }

    // المصدر هو حالة المكوّنات نفسها، فلا يختلف الاختيار المعروض عن الأيقونة الظاهرة
    static int current(Context c) {
        PackageManager pm = c.getPackageManager();
        for (int i = 1; i < ALIASES.length; i++) {
            if (pm.getComponentEnabledSetting(alias(c, i)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return i;
        }
        return 0;
    }

    static boolean on(Context c) { return current(c) != 0; }
    static String label(Context c) { return LABELS[current(c)]; }
    static int icon(Context c) { return ICONS[current(c)]; }

    // الجديد يُفعَّل قبل تعطيل القديم، فلا يبقى التطبيق بلا أيقونة في أي لحظة
    static boolean set(Context c, String key) {
        int want = -1;
        for (int i = 0; i < KEYS.length; i++) if (KEYS[i].equals(key)) want = i;
        if (want < 0) return false;
        PackageManager pm = c.getPackageManager();
        pm.setComponentEnabledSetting(alias(c, want), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
        for (int i = 0; i < ALIASES.length; i++) {
            if (i != want) pm.setComponentEnabledSetting(alias(c, i), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
        }
        return true;
    }
}
