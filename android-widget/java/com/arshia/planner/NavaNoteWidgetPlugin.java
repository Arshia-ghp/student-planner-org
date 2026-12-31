package com.arshia.planner;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import android.content.Context;
import android.content.SharedPreferences;

@CapacitorPlugin(name = "NavaNoteWidget")
public class NavaNoteWidgetPlugin extends Plugin {
    private static final String PREFS = "navanote_widget";
    @PluginMethod public void syncTasks(PluginCall call) {
        String raw = call.getString("data");
        if (raw == null) { call.reject("Missing planner data"); return; }
        try {
            JSONObject data = new JSONObject(raw);
            JSONArray tasks = data.optJSONArray("tasks");
            if (tasks == null) tasks = new JSONArray();
            getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("tasks", tasks.toString()).apply();
            NavaNoteTaskWidgetProvider.updateAll(getContext());
            call.resolve(new JSObject());
        } catch (Exception error) { call.reject("Could not update NavaNote widgets", null, error); }
    }
    @PluginMethod public void getPendingActions(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSObject result = new JSObject();
        try { result.put("actions", new JSONArray(prefs.getString("actions", "[]"))); }
        catch (Exception error) { result.put("actions", new JSONArray()); }
        call.resolve(result);
    }
    @PluginMethod public void ackActions(PluginCall call) {
        String rawIds = call.getString("actionIds", "[]");
        try {
            JSONArray ids = new JSONArray(rawIds);
            java.util.HashSet<String> acknowledged = new java.util.HashSet<>();
            for (int i = 0; i < ids.length(); i++) acknowledged.add(ids.optString(i));
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray pending = new JSONArray(prefs.getString("actions", "[]"));
            JSONArray remaining = new JSONArray();
            for (int i = 0; i < pending.length(); i++) {
                JSONObject action = pending.optJSONObject(i);
                if (action != null && !acknowledged.contains(action.optString("actionId"))) remaining.put(action);
            }
            prefs.edit().putString("actions", remaining.toString()).apply();
            call.resolve(new JSObject());
        } catch (Exception error) { call.reject("Could not acknowledge widget actions", null, error); }
    }
}
