package io.github.qs710.debts;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

// «التخصيص»: أيقونة التطبيق واسمه على الهاتف. alias واحد فقط مفعّل في كل لحظة
final class Disguise {
    // alias الأصلي يحمل اسم مكوّن 1.16 حتى تبقى أيقونته بعد التحديث
    private static final String SAFI = "MainActivity", PREFIX = "Alias_", PIN = "home";
    private static final int MAX_NAME = 20;

    private static ComponentName named(Context c, String alias) {
        return new ComponentName(c.getPackageName(), c.getPackageName() + "." + alias);
    }

    // المفعّلة من أيقوناتنا: استعلام واحد يعيد المفعّل فقط
    private static List<ComponentName> enabled(Context c) {
        Intent i = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(c.getPackageName());
        List<ComponentName> out = new ArrayList<>();
        for (ResolveInfo r : c.getPackageManager().queryIntentActivities(i, 0)) out.add(new ComponentName(c.getPackageName(), r.activityInfo.name));
        return out;
    }

    // الأيقونة المفعّلة حالياً: نفتح التطبيق من خلالها فلا يظهر اسمه الحقيقي
    static ComponentName component(Context c) {
        ComponentName safi = named(c, SAFI);
        for (ComponentName n : enabled(c)) if (!n.equals(safi)) return n;
        return safi;
    }

    // { الأيقونة، اللون }؛ «safi» للأصلية
    static String[] current(Context c) {
        String name = component(c).getClassName();
        String[] parts = name.substring(name.lastIndexOf('.') + 1).split("_");
        if (parts.length == 3 && index(DisguiseList.ICONS, parts[1]) >= 0) return new String[] { parts[1], parts[2] };
        return new String[] { "safi", "blue" };
    }

    private static int index(String[] list, String key) {
        for (int i = 0; i < list.length; i++) if (list[i].equals(key)) return i;
        return -1;
    }

    static boolean on(Context c) { return !"safi".equals(current(c)[0]); }

    // الاسم الذي كتبه المستخدم، أو فارغ
    static String typed(Context c) {
        return on(c) ? c.getSharedPreferences("disguise", Context.MODE_PRIVATE).getString("name", "") : "";
    }

    static String label(Context c) {
        int i = index(DisguiseList.ICONS, current(c)[0]);
        if (i < 0) return "Wallet";
        String typed = typed(c);
        return typed.isEmpty() ? DisguiseList.NAMES[i] : typed;
    }

    private static int res(Context c, String type, String name) {
        return c.getResources().getIdentifier(name, type, c.getPackageName());
    }

    static int icon(Context c) {
        String[] now = current(c);
        return "safi".equals(now[0]) ? R.mipmap.ic_launcher : res(c, "mipmap", "d_" + now[0] + "_" + now[1]);
    }

    // رسم أبيض أحادي لزر الإعدادات السريعة
    static int glyph(Context c) {
        String key = current(c)[0];
        return res(c, "drawable", "t_" + ("safi".equals(key) ? "wallet" : key));
    }

    // الأيقونة المتكيّفة ليست صورة نقطية، فنرسمها لقائمة «الأخيرة»
    static Bitmap bitmap(Context c) {
        Drawable d = c.getDrawable(icon(c));
        Bitmap b = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888);
        d.setBounds(0, 0, 192, 192);
        d.draw(new Canvas(b));
        return b;
    }

    // اسم من الجسر: بلا محارف تحكم أو اتجاه، وبطول محدود
    static String clean(String name) {
        if (name == null) return "";
        String s = name.replaceAll("[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}\\p{Zl}\\p{Zp}]", "").replaceAll("[\\s\\p{Z}]+", " ").trim();
        if (s.codePointCount(0, s.length()) > MAX_NAME) s = s.substring(0, s.offsetByCodePoints(0, MAX_NAME)).trim();
        return s;
    }

    // false إن كانت القيم خارج القوائم المعروفة
    static boolean set(Context c, String icon, String color, String name) {
        boolean safi = "safi".equals(icon);
        if (!safi && (index(DisguiseList.ICONS, icon) < 0 || index(DisguiseList.COLORS, color) < 0)) return false;
        ComponentName want = named(c, safi ? SAFI : PREFIX + icon + "_" + color);
        List<ComponentName> before = enabled(c);
        c.getSharedPreferences("disguise", Context.MODE_PRIVATE).edit().putString("name", safi ? "" : clean(name)).apply();
        PackageManager pm = c.getPackageManager();
        // الجديد يُفعَّل قبل تعطيل القديم، فلا يبقى التطبيق بلا أيقونة في أي لحظة
        pm.setComponentEnabledSetting(want, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
        for (ComponentName old : before) {
            if (!old.equals(want)) pm.setComponentEnabledSetting(old, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
        }
        shortcuts(c);
        return true;
    }

    private static ShortcutInfo.Builder shortcut(Context c, String id, String label, String action) {
        ComponentName now = component(c);
        Intent open = new Intent().setComponent(now).setAction(action);
        return new ShortcutInfo.Builder(c, id).setShortLabel(label).setLongLabel(label).setActivity(now).setIntent(open);
    }

    // اختصارات الشاشة المثبّتة تتبع الشكل الحالي، واختصار «جديد» المحايد للأيقونات البديلة
    // (الأيقونة الأصلية لها اختصاراتها الثابتة في res/xml/shortcuts.xml)
    private static void shortcuts(Context c) {
        ShortcutManager m = c.getSystemService(ShortcutManager.class);
        try {
            List<ShortcutInfo> update = new ArrayList<>();
            for (ShortcutInfo s : m.getPinnedShortcuts()) {
                if (s.getId().startsWith(PIN)) {
                    update.add(shortcut(c, s.getId(), label(c), Intent.ACTION_MAIN).setIcon(Icon.createWithResource(c, icon(c))).build());
                }
            }
            if (!update.isEmpty()) m.updateShortcuts(update);
            if (on(c)) {
                m.setDynamicShortcuts(Collections.singletonList(
                    shortcut(c, "new", c.getString(R.string.new_item), c.getPackageName() + ".EXPENSE").build()));
            } else m.removeAllDynamicShortcuts();
        } catch (RuntimeException ignored) { /* بعض المشغّلات ترفض؛ الأيقونة تغيّرت على أي حال */ }
    }

    private static boolean pinned(Context c) {
        for (ShortcutInfo s : c.getSystemService(ShortcutManager.class).getPinnedShortcuts()) if (s.getId().startsWith(PIN)) return true;
        return false;
    }

    // يطلب من الهاتف إضافة اختصار بالاسم المكتوب. again: حتى لو أضيف اختصار من قبل
    static boolean pin(Context c, boolean again) {
        if (typed(c).isEmpty()) return true;
        try {
            ShortcutManager m = c.getSystemService(ShortcutManager.class);
            if (!again && pinned(c)) return true; // حُدِّث في مكانه
            if (!m.isRequestPinShortcutSupported()) return false;
            return m.requestPinShortcut(shortcut(c, PIN + System.currentTimeMillis(), label(c), Intent.ACTION_MAIN)
                .setIcon(Icon.createWithResource(c, icon(c))).build(), (android.content.IntentSender) null);
        } catch (RuntimeException e) {
            return false;
        }
    }
}
