package com.arshia.planner;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.widget.RemoteViews;

public final class NavaNoteWidgetSettings {
    private static final String PREFS = "navanote_widget";
    private NavaNoteWidgetSettings() {}

    private static String key(int id, String name) { return "widget." + id + "." + name; }
    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
    public static String theme(Context context, int id) { return prefs(context).getString(key(id, "theme"), "cream"); }
    public static String shape(Context context, int id) { return prefs(context).getString(key(id, "shape"), "rounded"); }
    public static String density(Context context, int id) { return prefs(context).getString(key(id, "density"), "comfortable"); }
    public static int itemLimit(Context context, int id) { return prefs(context).getInt(key(id, "items"), 0); }

    static int titleColor(Context context, int id) {
        String theme = theme(context, id);
        if ("graphite".equals(theme)) return 0xFFF2F4F7;
        if ("sage".equals(theme)) return 0xFF29392E;
        return 0xFF262B32;
    }
    static int secondaryColor(Context context, int id) {
        String theme = theme(context, id);
        if ("graphite".equals(theme)) return 0xFFB5BFCA;
        if ("sage".equals(theme)) return 0xFF667A69;
        return 0xFF68717D;
    }
    static int accentColor(Context context, int id) {
        String theme = theme(context, id);
        if ("graphite".equals(theme)) return 0xFFA8C8B3;
        if ("sage".equals(theme)) return 0xFF477354;
        return 0xFF637B70;
    }
    static int backgroundResource(Context context, int id) {
        String theme = theme(context, id);
        String shape = shape(context, id);
        if ("graphite".equals(theme)) {
            if ("soft".equals(shape)) return R.drawable.widget_bg_graphite_soft;
            if ("square".equals(shape)) return R.drawable.widget_bg_graphite_square;
            return R.drawable.widget_bg_graphite_rounded;
        }
        if ("sage".equals(theme)) {
            if ("soft".equals(shape)) return R.drawable.widget_bg_sage_soft;
            if ("square".equals(shape)) return R.drawable.widget_bg_sage_square;
            return R.drawable.widget_bg_sage_rounded;
        }
        if ("soft".equals(shape)) return R.drawable.widget_bg_cream_soft;
        if ("square".equals(shape)) return R.drawable.widget_bg_cream_square;
        return R.drawable.widget_navanote_background;
    }

    static void applyTaskTheme(Context context, int id, RemoteViews views) {
        views.setInt(R.id.widget_root, "setBackgroundResource", backgroundResource(context, id));
        views.setTextColor(R.id.widget_brand_title, titleColor(context, id));
        views.setTextColor(R.id.widget_count, secondaryColor(context, id));
        views.setTextColor(R.id.widget_empty, secondaryColor(context, id));
        views.setTextColor(R.id.widget_footer, secondaryColor(context, id));
        views.setTextColor(R.id.widget_settings, secondaryColor(context, id));
        int vertical = "compact".equals(density(context, id)) ? dp(context, 1) : dp(context, 4);
        views.setViewPadding(R.id.widget_task_list, 0, vertical, 0, 0);
    }
    static void applyTaskRowTheme(Context context, int id, RemoteViews row) {
        row.setTextColor(R.id.widget_task_title, titleColor(context, id));
        row.setTextColor(R.id.widget_task_meta, secondaryColor(context, id));
        row.setTextColor(R.id.widget_task_check, accentColor(context, id));
        int vertical = "compact".equals(density(context, id)) ? dp(context, 0) : dp(context, 2);
        row.setViewPadding(R.id.widget_task_row_root, 0, vertical, 0, vertical);
    }
    static void applyInfoTheme(Context context, int id, RemoteViews views) {
        views.setInt(R.id.info_widget_root, "setBackgroundResource", backgroundResource(context, id));
        views.setTextColor(R.id.info_widget_title, titleColor(context, id));
        views.setTextColor(R.id.info_widget_subtitle, secondaryColor(context, id));
        views.setTextColor(R.id.info_widget_count, accentColor(context, id));
        views.setTextColor(R.id.info_widget_empty, secondaryColor(context, id));
        views.setTextColor(R.id.info_widget_footer, secondaryColor(context, id));
        views.setTextColor(R.id.info_widget_settings, secondaryColor(context, id));
        int vertical = "compact".equals(density(context, id)) ? dp(context, 1) : dp(context, 4);
        views.setViewPadding(R.id.info_widget_list, 0, vertical, 0, 0);
    }
    static void applyInfoRowTheme(Context context, int id, RemoteViews row) {
        row.setTextColor(R.id.info_row_time, accentColor(context, id));
        row.setTextColor(R.id.info_row_title, titleColor(context, id));
        row.setTextColor(R.id.info_row_meta, secondaryColor(context, id));
        row.setTextColor(R.id.info_row_badge, accentColor(context, id));
        int vertical = "compact".equals(density(context, id)) ? dp(context, 2) : dp(context, 6);
        row.setViewPadding(R.id.info_row_root, 0, vertical, 0, vertical);
    }
    static int visibleRows(Context context, AppWidgetManager manager, int id) {
        Bundle options = manager.getAppWidgetOptions(id);
        int height = options == null ? 180 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 180);
        int width = options == null ? 250 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
        int automatic = height < 145 ? 1 : height < 190 ? 2 : height < 250 ? 3 : height < 330 ? 5 : height < 420 ? 8 : 10;
        if (width < 135) automatic = Math.min(automatic, 2);
        int limit = itemLimit(context, id);
        return limit > 0 ? Math.min(automatic, limit) : automatic;
    }
    static int dp(Context context, int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }
    static PendingIntent settingsPendingIntent(Context context, int widgetId) {
        Intent intent = new Intent(context, NavaNoteWidgetConfigActivity.class);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 810000 + widgetId, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static PendingIntent openAppPendingIntent(Context context, int widgetId, int requestOffset) {
        Intent intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (intent == null) return null;
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 820000 + widgetId + requestOffset, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static void updateById(Context context, AppWidgetManager manager, int widgetId) {
        AppWidgetProviderInfo info = manager.getAppWidgetInfo(widgetId);
        if (info == null || info.provider == null) return;
        String name = info.provider.getClassName();
        if (name.endsWith("NavaNoteTaskWidgetProvider")) NavaNoteTaskWidgetProvider.updateWidget(context, manager, widgetId);
        else if (name.endsWith("NavaNoteScheduleWidgetProvider")) NavaNoteScheduleWidgetProvider.updateWidget(context, manager, widgetId);
        else if (name.endsWith("NavaNoteEventsWidgetProvider")) NavaNoteEventsWidgetProvider.updateWidget(context, manager, widgetId);
    }
    static void clear(Context context, int[] ids) {
        SharedPreferences.Editor editor = prefs(context).edit();
        for (int id : ids) {
            editor.remove(key(id, "theme"));
            editor.remove(key(id, "shape"));
            editor.remove(key(id, "density"));
            editor.remove(key(id, "items"));
        }
        editor.apply();
    }
}
