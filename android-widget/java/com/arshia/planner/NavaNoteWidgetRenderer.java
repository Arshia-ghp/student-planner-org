package com.arshia.planner;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.util.Log;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;

public final class NavaNoteWidgetRenderer {
    private static final String PREFS="navanote_widget";
    private static final String[] WEEKDAYS={"شنبه","یکشنبه","دوشنبه","سه‌شنبه","چهارشنبه","پنجشنبه","جمعه"};
    private NavaNoteWidgetRenderer(){}
    static void updateSchedule(Context c,AppWidgetManager m,int id){
        try{
            JSONArray a=new JSONArray(c.getSharedPreferences(PREFS,Context.MODE_PRIVATE).getString("classes","[]"));
            int day=Calendar.getInstance().get(Calendar.DAY_OF_WEEK)%7,count=0;
            for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);if(x!=null&&!x.optBoolean("deleted",false)&&x.optInt("day",-1)==day)count++;}
            RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.widget_navanote_info);
            NavaNoteWidgetSettings.applyInfoTheme(c,id,v);
            v.setTextViewText(R.id.info_widget_title,"برنامهٔ امروز");
            v.setTextViewText(R.id.info_widget_subtitle,WEEKDAYS[day]+" · امروز");
            v.setTextViewText(R.id.info_widget_count,digits(String.valueOf(count))+" برنامه");
            v.setRemoteAdapter(R.id.info_widget_list,NavaNoteWidgetSettings.collectionIntent(c,id,"schedule"));
            v.setEmptyView(R.id.info_widget_list,R.id.info_widget_empty);
            v.setTextViewText(R.id.info_widget_empty,"برای امروز برنامه‌ای ثبت نشده است");
            v.setPendingIntentTemplate(R.id.info_widget_list,NavaNoteWidgetSettings.collectionTemplate(c,id,"schedule"));
            v.setOnClickPendingIntent(R.id.info_widget_settings,NavaNoteWidgetSettings.settingsPendingIntent(c,id));
            PendingIntent open=NavaNoteWidgetSettings.openAppPendingIntent(c,id,500);if(open!=null){v.setOnClickPendingIntent(R.id.info_widget_header,open);v.setOnClickPendingIntent(R.id.info_widget_footer,open);}
            m.updateAppWidget(id,v);m.notifyAppWidgetViewDataChanged(id,R.id.info_widget_list);
        }catch(Throwable e){Log.e("NavaNoteScheduleWidget","render failed",e);fallback(c,m,id,"برنامه امروز فعلاً در دسترس نیست.");}
    }
    static void updateEvents(Context c,AppWidgetManager m,int id){
        try{
            JSONArray a=new JSONArray(c.getSharedPreferences(PREFS,Context.MODE_PRIVATE).getString("deadlines","[]"));int count=0;
            for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);if(x!=null&&!x.optBoolean("deleted",false)&&daysUntil(x.optString("date",""))>=0)count++;}
            RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.widget_navanote_info);
            NavaNoteWidgetSettings.applyInfoTheme(c,id,v);
            v.setTextViewText(R.id.info_widget_title,"رویدادهای پیش‌رو");
            v.setTextViewText(R.id.info_widget_subtitle,"امتحان‌ها، ددلاین‌ها و رویدادها");
            v.setTextViewText(R.id.info_widget_count,digits(String.valueOf(count))+" مورد");
            v.setRemoteAdapter(R.id.info_widget_list,NavaNoteWidgetSettings.collectionIntent(c,id,"events"));
            v.setEmptyView(R.id.info_widget_list,R.id.info_widget_empty);
            v.setTextViewText(R.id.info_widget_empty,"رویداد آینده‌ای ثبت نشده است");
            v.setPendingIntentTemplate(R.id.info_widget_list,NavaNoteWidgetSettings.collectionTemplate(c,id,"events"));
            v.setOnClickPendingIntent(R.id.info_widget_settings,NavaNoteWidgetSettings.settingsPendingIntent(c,id));
            PendingIntent open=NavaNoteWidgetSettings.openAppPendingIntent(c,id,900);if(open!=null){v.setOnClickPendingIntent(R.id.info_widget_header,open);v.setOnClickPendingIntent(R.id.info_widget_footer,open);}
            m.updateAppWidget(id,v);m.notifyAppWidgetViewDataChanged(id,R.id.info_widget_list);
        }catch(Throwable e){Log.e("NavaNoteEventsWidget","render failed",e);fallback(c,m,id,"رویدادها فعلاً در دسترس نیستند.");}
    }
    private static void fallback(Context c,AppWidgetManager m,int id,String text){try{RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.widget_navanote_fallback);v.setTextViewText(R.id.widget_fallback_message,text);m.updateAppWidget(id,v);}catch(Throwable ignored){}}
    private static long daysUntil(String s){
        try{SimpleDateFormat f=new SimpleDateFormat("yyyy-MM-dd",Locale.US);f.setLenient(false);java.util.Date d=f.parse(s);if(d==null)return Long.MIN_VALUE;
            Calendar due=Calendar.getInstance();due.setTime(d);clear(due);Calendar today=Calendar.getInstance();clear(today);return Math.round((due.getTimeInMillis()-today.getTimeInMillis())/86400000.0);
        }catch(Exception e){return Long.MIN_VALUE;}
    }
    private static void clear(Calendar c){c.set(Calendar.HOUR_OF_DAY,0);c.set(Calendar.MINUTE,0);c.set(Calendar.SECOND,0);c.set(Calendar.MILLISECOND,0);}
    private static String digits(String s){return s.replace('0','۰').replace('1','۱').replace('2','۲').replace('3','۳').replace('4','۴').replace('5','۵').replace('6','۶').replace('7','۷').replace('8','۸').replace('9','۹');}
}
