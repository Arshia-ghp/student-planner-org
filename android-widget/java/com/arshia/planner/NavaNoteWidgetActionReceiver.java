package com.arshia.planner;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.UUID;

public class NavaNoteWidgetActionReceiver extends BroadcastReceiver {
    static final String ACTION_OPEN_APP="com.arshia.planner.widget.OPEN_APP";
    @Override public void onReceive(Context c,Intent intent){
        if(intent==null)return;
        if(ACTION_OPEN_APP.equals(intent.getAction())||intent.getBooleanExtra("open_widget_item",false)){
            Intent launch=c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
            if(launch!=null){launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);c.startActivity(launch);}
            return;
        }
        if(!NavaNoteTaskWidgetProvider.ACTION_TOGGLE.equals(intent.getAction()))return;
        String id=intent.getStringExtra(NavaNoteTaskWidgetProvider.EXTRA_TASK_ID);if(id==null||id.isEmpty())return;
        SharedPreferences prefs=c.getSharedPreferences(NavaNoteTaskWidgetProvider.PREFS,Context.MODE_PRIVATE);
        try{
            JSONArray tasks=new JSONArray(prefs.getString("tasks","[]"));
            JSONArray actions=new JSONArray(prefs.getString("actions","[]"));
            for(int i=0;i<tasks.length();i++){
                JSONObject task=tasks.optJSONObject(i);if(task==null||!id.equals(task.optString("id")))continue;
                boolean previous=task.optBoolean("done",false);long base=task.optLong("updatedAt",0);long now=System.currentTimeMillis();
                boolean next=!previous;task.put("done",next);task.put("updatedAt",now);
                JSONObject action=new JSONObject();action.put("actionId",UUID.randomUUID().toString());action.put("taskId",id);
                action.put("done",next);action.put("baseUpdatedAt",base);action.put("updatedAt",now);actions.put(action);break;
            }
            prefs.edit().putString("tasks",tasks.toString()).putString("actions",actions.toString()).apply();
            NavaNoteTaskWidgetProvider.updateAll(c);
        }catch(Exception ignored){}
    }
}
