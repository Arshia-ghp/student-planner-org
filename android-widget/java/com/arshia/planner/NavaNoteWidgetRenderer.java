package com.arshia.planner;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public final class NavaNoteWidgetRenderer {
    private static final String PREFS = "navanote_widget";
    private static final String TAG = "NavaNoteWidgets";
    private static final String[] WEEKDAYS = {"شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"};
    private NavaNoteWidgetRenderer() {}

    public static void updateAllSchedules(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context.getApplicationContext());
        int[] ids = manager.getAppWidgetIds(new android.content.ComponentName(context, NavaNoteScheduleWidgetProvider.class));
        for (int id : ids) NavaNoteScheduleWidgetProvider.updateWidget(context, manager, id);
    }
    public static void updateAllEvents(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context.getApplicationContext());
        int[] ids = manager.getAppWidgetIds(new android.content.ComponentName(context, NavaNoteEventsWidgetProvider.class));
        for (int id : ids) NavaNoteEventsWidgetProvider.updateWidget(context, manager, id);
    }

    static void updateSchedule(Context context, AppWidgetManager manager, int widgetId) {
        try {
            SharedData data = readData(context);
            Calendar now = Calendar.getInstance();
            int dayIndex = now.get(Calendar.DAY_OF_WEEK) % 7;
            String nowTime = new SimpleDateFormat("HH:mm", Locale.US).format(now.getTime());
            List<JSONObject> today = new ArrayList<>();
            for (int i = 0; i < data.classes.length(); i++) {
                JSONObject item = data.classes.optJSONObject(i);
                if (item != null && !item.optBoolean("deleted", false) && item.optInt("day", -1) == dayIndex) today.add(item);
            }
            Collections.sort(today, new Comparator<JSONObject>() {
                @Override public int compare(JSONObject a, JSONObject b) {
                    return a.optString("start", "99:99").compareTo(b.optString("start", "99:99"));
                }
            });
            String subtitle = WEEKDAYS[dayIndex] + " · " + data.todayDisplay;
            renderInfo(context, manager, widgetId, "برنامهٔ امروز", subtitle,
                persianDigits(String.valueOf(today.size())) + " برنامه", today, true,
                today.isEmpty() ? "برای امروز برنامه‌ای ثبت نشده است" : "");
        } catch (Throwable error) {
            Log.e(TAG, "Could not render today's schedule widget " + widgetId, error);
            safeFallback(context, manager, widgetId, "برنامه امروز فعلاً در دسترس نیست؛ NavaNote را باز کن.");
        }
    }

    static void updateEvents(Context context, AppWidgetManager manager, int widgetId) {
        try {
            SharedData data = readData(context);
            List<JSONObject> upcoming = new ArrayList<>();
            for (int i = 0; i < data.deadlines.length(); i++) {
                JSONObject item = data.deadlines.optJSONObject(i);
                if (item == null || item.optBoolean("deleted", false)) continue;
                long days = daysUntil(item.optString("date", ""));
                if (days >= 0) {
                    item.put("_daysUntil", days);
                    upcoming.add(item);
                }
            }
            Collections.sort(upcoming, new Comparator<JSONObject>() {
                @Override public int compare(JSONObject a, JSONObject b) {
                    int date = a.optString("date", "").compareTo(b.optString("date", ""));
                    return date != 0 ? date : a.optString("time", "99:99").compareTo(b.optString("time", "99:99"));
                }
            });
            int count = upcoming.size();
            renderInfo(context, manager, widgetId, "رویدادهای پیش‌رو",
                "امتحان‌ها، ددلاین‌ها و مناسبت‌ها", persianDigits(String.valueOf(count)) + " مورد آینده", upcoming, false,
                count == 0 ? "رویداد آینده‌ای ثبت نشده است" : "");
        } catch (Throwable error) {
            Log.e(TAG, "Could not render upcoming events widget " + widgetId, error);
            safeFallback(context, manager, widgetId, "رویدادها فعلاً در دسترس نیستند؛ NavaNote را باز کن.");
        }
    }

    private static final class SharedData {
        final JSONArray classes;
        final JSONArray deadlines;
        final String todayDisplay;
        SharedData(JSONArray classes, JSONArray deadlines, String todayDisplay) {
            this.classes = classes; this.deadlines = deadlines; this.todayDisplay = todayDisplay;
        }
    }
    private static SharedData readData(Context context) throws Exception {
        android.content.SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return new SharedData(new JSONArray(prefs.getString("classes", "[]")),
            new JSONArray(prefs.getString("deadlines", "[]")), prefs.getString("todayDisplay", ""));
    }

    private static void renderInfo(Context context, AppWidgetManager manager, int widgetId,
                                   String title, String subtitle, String count, List<JSONObject> items,
                                   boolean schedule, String emptyText) throws Exception {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_navanote_info);
        NavaNoteWidgetSettings.applyInfoTheme(context, widgetId, views);
        views.setTextViewText(R.id.info_widget_title, title);
        views.setTextViewText(R.id.info_widget_subtitle, subtitle);
        views.setTextViewText(R.id.info_widget_count, count);
        views.removeAllViews(R.id.info_widget_list);

        int maxRows = Math.min(items.size(), NavaNoteWidgetSettings.visibleRows(context, manager, widgetId));
        String nowTime = new SimpleDateFormat("HH:mm", Locale.US).format(new Date());
        boolean nextAssigned = false;
        for (int i = 0; i < maxRows; i++) {
            JSONObject item = items.get(i);
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_navanote_info_row);
            String primary = item.optString("title", "بدون عنوان");
            String timeText;
            String meta;
            String badge;

            if (schedule) {
                String start = item.optString("start", "");
                String end = item.optString("end", "");
                timeText = start + (end.isEmpty() ? "" : " – " + end);
                String location = item.optString("location", "");
                String notes = item.optString("notes", "");
                meta = !location.isEmpty() ? location : notes;
                if (!start.isEmpty() && !end.isEmpty() && start.compareTo(nowTime) <= 0 && end.compareTo(nowTime) > 0) badge = "اکنون";
                else if (!nextAssigned && !start.isEmpty() && start.compareTo(nowTime) > 0) { badge = "بعدی"; nextAssigned = true; }
                else badge = start.compareTo(nowTime) < 0 ? "گذشته" : "";
            } else {
                long days = item.optLong("_daysUntil", 0);
                timeText = daysLabel(days);
                String kind = item.optString("kindLabel", kindLabel(item.optString("kind", "event")));
                String dateDisplay = item.optString("dateDisplay", item.optString("date", ""));
                String at = item.optString("time", "");
                meta = kind + " · " + dateDisplay + (at.isEmpty() ? "" : " · " + at);
                badge = kind;
            }
            row.setTextViewText(R.id.info_row_time, timeText);
            row.setTextViewText(R.id.info_row_title, primary);
            row.setTextViewText(R.id.info_row_meta, meta);
            row.setTextViewText(R.id.info_row_badge, badge);
            row.setViewVisibility(R.id.info_row_meta, meta.isEmpty() ? View.GONE : View.VISIBLE);
            row.setViewVisibility(R.id.info_row_badge, badge.isEmpty() ? View.GONE : View.VISIBLE);
            NavaNoteWidgetSettings.applyInfoRowTheme(context, widgetId, row);
            PendingIntent open = NavaNoteWidgetSettings.openAppPendingIntent(context, widgetId, i + 1);
            if (open != null) {
                row.setOnClickPendingIntent(R.id.info_row_root, open);
                row.setOnClickPendingIntent(R.id.info_row_title, open);
            }
            views.addView(R.id.info_widget_list, row);
        }

        if (items.isEmpty()) {
            views.setViewVisibility(R.id.info_widget_empty, View.VISIBLE);
            views.setTextViewText(R.id.info_widget_empty, emptyText);
        } else {
            views.setViewVisibility(R.id.info_widget_empty, View.GONE);
        }
        views.setTextViewText(R.id.info_widget_footer, "باز کردن NavaNote  ›");
        PendingIntent settings = NavaNoteWidgetSettings.settingsPendingIntent(context, widgetId);
        views.setOnClickPendingIntent(R.id.info_widget_settings, settings);
        PendingIntent open = NavaNoteWidgetSettings.openAppPendingIntent(context, widgetId, 500);
        if (open != null) {
            views.setOnClickPendingIntent(R.id.info_widget_header, open);
            views.setOnClickPendingIntent(R.id.info_widget_footer, open);
        }
        manager.updateAppWidget(widgetId, views);
    }

    private static String kindLabel(String kind) {
        if ("exam".equals(kind)) return "امتحان";
        if ("deadline".equals(kind)) return "ددلاین";
        return "رویداد";
    }
    private static String daysLabel(long days) {
        if (days <= 0) return "امروز";
        if (days == 1) return "فردا";
        return persianDigits(String.valueOf(days)) + " روز دیگر";
    }
    private static long daysUntil(String iso) {
        if (iso == null || iso.trim().isEmpty()) return Long.MIN_VALUE;
        try {
            SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            parser.setLenient(false);
            Date date = parser.parse(iso);
            if (date == null) return Long.MIN_VALUE;
            Calendar due = Calendar.getInstance();
            due.setTime(date);
            due.set(Calendar.HOUR_OF_DAY, 0); due.set(Calendar.MINUTE, 0);
            due.set(Calendar.SECOND, 0); due.set(Calendar.MILLISECOND, 0);
            Calendar today = Calendar.getInstance();
            today.set(Calendar.HOUR_OF_DAY, 0); today.set(Calendar.MINUTE, 0);
            today.set(Calendar.SECOND, 0); today.set(Calendar.MILLISECOND, 0);
            return Math.round((due.getTimeInMillis() - today.getTimeInMillis()) / 86400000.0);
        } catch (Exception ignored) { return Long.MIN_VALUE; }
    }
    private static String persianDigits(String value) {
        return value.replace('0','۰').replace('1','۱').replace('2','۲').replace('3','۳')
            .replace('4','۴').replace('5','۵').replace('6','۶').replace('7','۷')
            .replace('8','۸').replace('9','۹');
    }
    private static void safeFallback(Context context, AppWidgetManager manager, int widgetId, String message) {
        try {
            RemoteViews safe = new RemoteViews(context.getPackageName(), R.layout.widget_navanote_fallback);
            safe.setTextViewText(R.id.widget_fallback_message, message);
            PendingIntent open = NavaNoteWidgetSettings.openAppPendingIntent(context, widgetId, 900);
            if (open != null) safe.setOnClickPendingIntent(R.id.widget_fallback_message, open);
            manager.updateAppWidget(widgetId, safe);
        } catch (Throwable fallbackError) {
            Log.e(TAG, "Could not apply widget fallback " + widgetId, fallbackError);
        }
    }
}
