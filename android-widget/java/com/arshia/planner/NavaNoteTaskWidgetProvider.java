package com.arshia.planner;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.os.Bundle;
import android.util.Log;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

public class NavaNoteTaskWidgetProvider extends AppWidgetProvider {
    static final String PREFS="navanote_widget";
    static final String ACTION_TOGGLE="com.arshia.planner.widget.TOGGLE_TASK";
    static final String EXTRA_TASK_ID="task_id";
    private static final String TAG="NavaNoteWidget";
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] ids){for(int id:ids)updateWidget(c,m,id);}
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle options){updateWidget(c,m,id);}
    @Override public void onDeleted(Context c,int[] ids){NavaNoteWidgetSettings.clear(c,ids);super.onDeleted(c,ids);}
    static void updateAll(Context c){
        AppWidgetManager m=AppWidgetManager.getInstance(c.getApplicationContext());
        int[] ids=m.getAppWidgetIds(new ComponentName(c,NavaNoteTaskWidgetProvider.class));
        for(int id:ids)updateWidget(c,m,id);
    }
    static void updateWidget(Context c,AppWidgetManager m,int id){
        try{
            RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.widget_navanote_tasks);
            NavaNoteWidgetSettings.applyTaskTheme(c,id,v);
            int count=0;
            try{JSONArray tasks=new JSONArray(c.getSharedPreferences(PREFS,Context.MODE_PRIVATE).getString("tasks","[]"));
                for(int i=0;i<tasks.length();i++){JSONObject t=tasks.optJSONObject(i);if(t!=null&&!t.optBoolean("done",false)&&!t.optBoolean("deleted",false))count++;}
            }catch(Exception ignored){}
            v.setTextViewText(R.id.widget_count,digits(String.valueOf(count))+" کار");
            v.setRemoteAdapter(R.id.widget_task_list,NavaNoteWidgetSettings.collectionIntent(c,id,"tasks"));
            v.setEmptyView(R.id.widget_task_list,R.id.widget_empty);
            v.setPendingIntentTemplate(R.id.widget_task_list,NavaNoteWidgetSettings.collectionTemplate(c,id,"tasks"));
            v.setOnClickPendingIntent(R.id.widget_settings,NavaNoteWidgetSettings.settingsPendingIntent(c,id));
            PendingIntent open=NavaNoteWidgetSettings.openAppPendingIntent(c,id,700);
            if(open!=null){v.setOnClickPendingIntent(R.id.widget_header,open);v.setOnClickPendingIntent(R.id.widget_footer,open);}
            m.updateAppWidget(id,v);
            m.notifyAppWidgetViewDataChanged(id,R.id.widget_task_list);
        }catch(Throwable e){
            Log.e(TAG,"Scrollable widget update failed: "+id,e);
            try{RemoteViews safe=new RemoteViews(c.getPackageName(),R.layout.widget_navanote_fallback);safe.setTextViewText(R.id.widget_fallback_message,"فهرست وظایف فعلاً در دسترس نیست؛ NavaNote را باز کن.");m.updateAppWidget(id,safe);}catch(Throwable ignored){}
        }
    }
    private static String digits(String s){return s.replace('0','۰').replace('1','۱').replace('2','۲').replace('3','۳').replace('4','۴').replace('5','۵').replace('6','۶').replace('7','۷').replace('8','۸').replace('9','۹');}
}
