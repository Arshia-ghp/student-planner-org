package com.arshia.planner;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.UUID;

public class NavaNoteWidgetActionReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !NavaNoteTaskWidgetProvider.ACTION_TOGGLE.equals(intent.getAction())) return;
        String taskId = intent.getStringExtra(NavaNoteTaskWidgetProvider.EXTRA_TASK_ID);
        if (taskId == null || taskId.isEmpty()) return;
        SharedPreferences prefs = context.getSharedPreferences(NavaNoteTaskWidgetProvider.PREFS, Context.MODE_PRIVATE);
        try {
            JSONArray tasks = new JSONArray(prefs.getString("tasks", "[]"));
            JSONArray actions = new JSONArray(prefs.getString("actions", "[]"));
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject task = tasks.optJSONObject(i);
                if (task == null || !taskId.equals(task.optString("id"))) continue;
                boolean previous = task.optBoolean("done", false);
                long baseUpdatedAt = task.optLong("updatedAt", 0);
                long now = System.currentTimeMillis();
                boolean next = intent.hasExtra(RemoteViews.EXTRA_CHECKED)
                    ? intent.getBooleanExtra(RemoteViews.EXTRA_CHECKED, previous)
                    : !previous;
                if (next == previous) break;
                task.put("done", next);
                task.put("updatedAt", now);
                JSONObject action = new JSONObject();
                action.put("actionId", UUID.randomUUID().toString());
                action.put("taskId", taskId);
                action.put("done", next);
                action.put("baseUpdatedAt", baseUpdatedAt);
                action.put("updatedAt", now);
                actions.put(action);
                break;
            }
            prefs.edit().putString("tasks", tasks.toString()).putString("actions", actions.toString()).apply();
            NavaNoteTaskWidgetProvider.updateAll(context);
        } catch (Exception ignored) { }
    }
}
