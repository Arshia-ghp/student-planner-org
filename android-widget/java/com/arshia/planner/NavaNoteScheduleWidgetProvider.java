package com.arshia.planner;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
public class NavaNoteScheduleWidgetProvider extends AppWidgetProvider {
    private static final String TAG="NavaNoteScheduleWidget";
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] ids){for(int id:ids)updateWidget(c,m,id);}
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle b){updateWidget(c,m,id);}
    @Override public void onReceive(Context c,Intent i){super.onReceive(c,i);if(i==null)return;String a=i.getAction();if(Intent.ACTION_DATE_CHANGED.equals(a)||Intent.ACTION_TIME_CHANGED.equals(a)||Intent.ACTION_TIMEZONE_CHANGED.equals(a)){Log.d(TAG,"Refreshing daily schedule");updateAll(c);}}
    @Override public void onDeleted(Context c,int[] ids){NavaNoteWidgetSettings.clear(c,ids);super.onDeleted(c,ids);}
    static void updateAll(Context c){AppWidgetManager m=AppWidgetManager.getInstance(c.getApplicationContext());int[] ids=m.getAppWidgetIds(new ComponentName(c,NavaNoteScheduleWidgetProvider.class));for(int id:ids)updateWidget(c,m,id);}
    static void updateWidget(Context c,AppWidgetManager m,int id){NavaNoteWidgetRenderer.updateSchedule(c,m,id);}
}
