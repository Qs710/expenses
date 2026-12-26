package io.github.qs710.debts;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.SharedPreferences;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

public class BalanceWidget extends AppWidgetProvider {
    static String month() {
        return new java.text.SimpleDateFormat("yyyy-MM", java.util.Locale.US).format(new java.util.Date());
    }

    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        SharedPreferences p = c.getSharedPreferences("widget", Context.MODE_PRIVATE);
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_balance);
        // أرقام شهر سابق لا تُعرض على أنها هذا الشهر
        boolean current = month().equals(p.getString("month", ""));
        String value = current ? p.getString("value", "") : "";
        // أثناء التخفي: لا عنوان ولا مبالغ
        boolean hidden = Disguise.on(c);
        v.setTextViewText(R.id.w_title, hidden ? "اضغط للفتح" : "المتاح للصرف هذا الشهر");
        v.setTextViewText(R.id.w_value, hidden ? "••••" : value.isEmpty() ? "افتح التطبيق" : value);
        v.setTextViewText(R.id.w_sub, !hidden && current ? p.getString("sub", "") : "");
        v.setOnClickPendingIntent(R.id.w_root, QuickWidget.open(c, null, 0));
        m.updateAppWidget(ids, v);
    }

    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, BalanceWidget.class));
        if (ids.length > 0) new BalanceWidget().onUpdate(c, m, ids);
    }
}
