package com.arshia.planner;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

public class NavaNoteTaskWidgetProvider extends AppWidgetProvider {
    static final String PREFS = "navanote_widget";
    static final String ACTION_TOGGLE = "com.arshia.planner.widget.TOGGLE_TASK";
    static final String EXTRA_TASK_ID = "task_id";
    private static final String TAG = "NavaNoteWidget";

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) updateWidget(context, manager, id);
    }
    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        updateWidget(context, manager, id);
    }
    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context.getApplicationContext());
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, NavaNoteTaskWidgetProvider.class));
        for (int id : ids) updateWidget(context, manager, id);
    }

    static void updateWidget(Context context, AppWidgetManager manager, int widgetId) {
        try {
            renderWidget(context, manager, widgetId);
        } catch (Throwable error) {
            Log.e(TAG, "Widget rendering failed; applying safe fallback. widgetId=" + widgetId, error);
            try {
                RemoteViews safe = new RemoteViews(context.getPackageName(), R.layout.widget_navanote_fallback);
                Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                    PendingIntent open = PendingIntent.getActivity(context, widgetId + 70000, launch,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                    safe.setOnClickPendingIntent(R.id.widget_fallback_message, open);
                }
                manager.updateAppWidget(widgetId, safe);
            } catch (Throwable fallbackError) {
                Log.e(TAG, "Even safe fallback could not be applied. widgetId=" + widgetId, fallbackError);
            }
        }
    }

    private static void renderWidget(Context context, AppWidgetManager manager, int widgetId) throws Exception {
        JSONArray source = new JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("tasks", "[]"));
        List<JSONObject> pending = new ArrayList<>();
        for (int i = 0; i < source.length(); i++) {
            JSONObject task = source.optJSONObject(i);
            if (task != null && !task.optBoolean("done", false) && !task.optBoolean("deleted", false)) pending.add(task);
        }
        Collections.sort(pending, new Comparator<JSONObject>() {
            @Override public int compare(JSONObject a, JSONObject b) {
                int p = priority(a.optString("priority")) - priority(b.optString("priority"));
                return p != 0 ? p : Long.compare(due(a), due(b));
            }
        });
        Bundle options = manager.getAppWidgetOptions(widgetId);
        int height = options == null ? 180 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 180);
        int width = options == null ? 250 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
        int maxRows = height < 145 ? 1 : height < 190 ? 2 : height < 245 ? 4 : height < 320 ? 6 : 7;
        if (width < 150) maxRows = Math.min(maxRows, 1);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_navanote_tasks);
        views.setTextViewText(R.id.widget_count, context.getString(R.string.widget_pending_count, pending.size()));
        views.removeAllViews(R.id.widget_task_list);
        int visible = Math.min(maxRows, pending.size());
        for (int i = 0; i < visible; i++) {
            JSONObject task = pending.get(i);
            String taskId = task.optString("id", "");
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_navanote_task_row);
            String title = task.optString("title", "وظیفه بدون عنوان");
            row.setTextViewText(R.id.widget_task_title, title);
            String meta = task.optString("dueDisplay", "");
            if (meta.isEmpty()) meta = task.optString("due", "");
            if (meta.isEmpty()) meta = priorityLabel(task.optString("priority"));
            row.setTextViewText(R.id.widget_task_meta, meta);
            row.setViewVisibility(R.id.widget_task_meta, meta.isEmpty() || width < 150 ? View.GONE : View.VISIBLE);

            Intent toggle = new Intent(context, NavaNoteWidgetActionReceiver.class);
            toggle.setAction(ACTION_TOGGLE);
            toggle.putExtra(EXTRA_TASK_ID, taskId);
            toggle.setData(android.net.Uri.parse("navanote://widget/task/" + android.net.Uri.encode(taskId)));
            PendingIntent action = PendingIntent.getBroadcast(context, (widgetId * 31) + i, toggle,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            row.setOnClickPendingIntent(R.id.widget_task_check, action);
            views.addView(R.id.widget_task_list, row);
        }
        if (pending.isEmpty()) {
            views.setViewVisibility(R.id.widget_empty, View.VISIBLE);
            views.setTextViewText(R.id.widget_empty, "هنوز وظیفه بازی ثبت نشده است");
        } else {
            views.setViewVisibility(R.id.widget_empty, View.GONE);
        }

        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent open = PendingIntent.getActivity(context, widgetId + 70000, launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            views.setOnClickPendingIntent(R.id.widget_header, open);
            views.setOnClickPendingIntent(R.id.widget_footer, open);
            if (width < 150) views.setViewVisibility(R.id.widget_footer, View.GONE);
        }
        manager.updateAppWidget(widgetId, views);
    }

    private static int priority(String value) {
        if ("urgent".equals(value)) return 0;
        if ("important".equals(value)) return 1;
        return 2;
    }
    private static String priorityLabel(String value) {
        if ("urgent".equals(value)) return "فوری";
        if ("important".equals(value)) return "مهم";
        return "عادی";
    }
    private static long due(JSONObject task) {
        Object value = task.opt("dueAt");
        if (value instanceof Number) return ((Number) value).longValue();
        if (value instanceof String) {
            String text = (String) value;
            try { return Long.parseLong(text); } catch (Exception ignored) {}
            try {
                java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US);
                format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
                java.util.Date parsed = format.parse(text);
                if (parsed != null) return parsed.getTime();
            } catch (Exception ignored) {}
            try {
                java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US);
                format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
                java.util.Date parsed = format.parse(text);
                if (parsed != null) return parsed.getTime();
            } catch (Exception ignored) {}
        }
        return Long.MAX_VALUE;
    }
}
