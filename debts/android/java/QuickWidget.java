package io.github.qs710.debts;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

public class QuickWidget extends AppWidgetProvider {
    static PendingIntent open(Context c, String action, int code) {
        Intent i = new Intent().setComponent(Disguise.component(c)).setAction(action == null ? Intent.ACTION_MAIN : c.getPackageName() + "." + action);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_quick);
        boolean hidden = Disguise.on(c);
        v.setTextViewText(R.id.w_expense, hidden ? "−" : "− مصروف");
        v.setTextViewText(R.id.w_income, hidden ? "+" : "+ دخل");
        v.setOnClickPendingIntent(R.id.w_expense, open(c, "EXPENSE", 1));
        v.setOnClickPendingIntent(R.id.w_income, open(c, "INCOME", 2));
        m.updateAppWidget(ids, v);
    }

    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new android.content.ComponentName(c, QuickWidget.class));
        if (ids.length > 0) new QuickWidget().onUpdate(c, m, ids);
    }
}
