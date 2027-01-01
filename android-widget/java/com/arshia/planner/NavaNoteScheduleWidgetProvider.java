package com.arshia.planner;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;

public class NavaNoteScheduleWidgetProvider extends AppWidgetProvider {
    private static final String TAG = "NavaNoteScheduleWidget";

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) updateWidget(context, manager, id);
    }
    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        updateWidget(context, manager, id);
    }
    @Override public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_DATE_CHANGED.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            Log.d(TAG, "Refreshing today's schedule after system date/time change.");
            updateAll(context);
        }
    }
    @Override public void onDeleted(Context context, int[] ids) {
        NavaNoteWidgetSettings.clear(context, ids);
        super.onDeleted(context, ids);
    }
    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context.getApplicationContext());
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, NavaNoteScheduleWidgetProvider.class));
        for (int id : ids) updateWidget(context, manager, id);
    }
    static void updateWidget(Context context, AppWidgetManager manager, int id) {
        NavaNoteWidgetRenderer.updateSchedule(context, manager, id);
    }
}
