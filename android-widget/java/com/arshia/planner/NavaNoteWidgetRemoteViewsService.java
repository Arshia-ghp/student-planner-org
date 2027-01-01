package com.arshia.planner;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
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

public class NavaNoteWidgetRemoteViewsService extends RemoteViewsService {
    @Override public RemoteViewsFactory onGetViewFactory(Intent intent) { return new WidgetFactory(getApplicationContext(), intent); }

    private static final class WidgetFactory implements RemoteViewsFactory {
        private final Context context;
        private final int widgetId;
        private final String type;
        private final List<JSONObject> items = new ArrayList<>();
        private final SharedPreferences prefs;

        WidgetFactory(Context context, Intent intent) {
            this.context = context;
            widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0);
            type = intent.getStringExtra("widget_type") == null ? "tasks" : intent.getStringExtra("widget_type");
            prefs = context.getSharedPreferences("navanote_widget", Context.MODE_PRIVATE);
        }
        @Override public void onCreate() { loadItems(); }
        @Override public void onDataSetChanged() { loadItems(); }
        @Override public void onDestroy() { items.clear(); }
        @Override public int getCount() { return items.size(); }
        @Override public int getViewTypeCount() { return 1; }
        @Override public boolean hasStableIds() { return true; }
        @Override public long getItemId(int position) { return items.get(position).optString("id", String.valueOf(position)).hashCode(); }
        @Override public RemoteViews getLoadingView() { return null; }

        private void loadItems() {
            items.clear();
            try {
                if ("tasks".equals(type)) {
                    JSONArray source = new JSONArray(prefs.getString("tasks", "[]"));
                    for (int i=0;i<source.length();i++) {
                        JSONObject item=source.optJSONObject(i);
                        if(item!=null&&!item.optBoolean("done",false)&&!item.optBoolean("deleted",false))items.add(item);
                    }
                    Collections.sort(items,new Comparator<JSONObject>() {
                        @Override public int compare(JSONObject a,JSONObject b) {
                            int p=priority(a.optString("priority"))-priority(b.optString("priority"));
                            return p!=0?p:Long.compare(taskDue(a),taskDue(b));
                        }
                    });
                } else if ("schedule".equals(type)) {
                    int day=Calendar.getInstance().get(Calendar.DAY_OF_WEEK)%7;
                    JSONArray source=new JSONArray(prefs.getString("classes","[]"));
                    for(int i=0;i<source.length();i++){
                        JSONObject item=source.optJSONObject(i);
                        if(item!=null&&!item.optBoolean("deleted",false)&&item.optInt("day",-1)==day)items.add(item);
                    }
                    Collections.sort(items,(a,b)->a.optString("start","99:99").compareTo(b.optString("start","99:99")));
                } else {
                    JSONArray source=new JSONArray(prefs.getString("deadlines","[]"));
                    for(int i=0;i<source.length();i++){
                        JSONObject item=source.optJSONObject(i);
                        if(item==null||item.optBoolean("deleted",false))continue;
                        long days=daysUntil(item.optString("date",""));
                        if(days>=0){item.put("_daysUntil",days);items.add(item);}
                    }
                    Collections.sort(items,(a,b)->{
                        int d=a.optString("date","").compareTo(b.optString("date",""));
                        return d!=0?d:a.optString("time","99:99").compareTo(b.optString("time","99:99"));
                    });
                }
            } catch(Exception ignored){items.clear();}
        }

        @Override public RemoteViews getViewAt(int position) {
            if(position<0||position>=items.size())return null;
            JSONObject item=items.get(position);
            if("tasks".equals(type)){
                RemoteViews row=new RemoteViews(context.getPackageName(),R.layout.widget_navanote_task_row);
                NavaNoteWidgetSettings.applyTaskRowTheme(context,widgetId,row);
                String title=item.optString("title","وظیفه بدون عنوان");
                String meta=item.optString("dueDisplay","");
                if(meta.isEmpty())meta=item.optString("due","");
                if(meta.isEmpty())meta=priorityLabel(item.optString("priority"));
                row.setTextViewText(R.id.widget_task_title,title);
                row.setTextViewText(R.id.widget_task_meta,meta);
                row.setTextViewText(R.id.widget_task_check,"○");
                row.setViewVisibility(R.id.widget_task_meta,meta.isEmpty()?android.view.View.GONE:android.view.View.VISIBLE);
                Intent fill=new Intent();fill.putExtra(NavaNoteTaskWidgetProvider.EXTRA_TASK_ID,item.optString("id",""));
                row.setOnClickFillInIntent(R.id.widget_task_row_root,fill);
                return row;
            }
            RemoteViews row=new RemoteViews(context.getPackageName(),R.layout.widget_navanote_info_row);
            NavaNoteWidgetSettings.applyInfoRowTheme(context,widgetId,row);
            String title=item.optString("title","بدون عنوان"),timeText,meta,badge="";
            if("schedule".equals(type)){
                String start=item.optString("start",""),end=item.optString("end","");
                timeText=start+(end.isEmpty()?"":" – "+end);
                String location=item.optString("location","");
                meta=!location.isEmpty()?location:item.optString("notes","");
                String now=new SimpleDateFormat("HH:mm",Locale.US).format(new Date());
                if(!start.isEmpty()&&!end.isEmpty()&&start.compareTo(now)<=0&&end.compareTo(now)>0)badge="اکنون";
                else if(!start.isEmpty()&&start.compareTo(now)>0&&!hasEarlierFuture(position))badge="بعدی";
                else if(!end.isEmpty()&&end.compareTo(now)<=0)badge="گذشته";
            }else{
                timeText=daysLabel(item.optLong("_daysUntil",0));
                String date=item.optString("dateDisplay",item.optString("date",""));
                String at=item.optString("time","");
                meta=date+(at.isEmpty()?"":" · "+at);
                badge=kindLabel(item.optString("kind","event"));
            }
            row.setTextViewText(R.id.info_row_time,timeText);
            row.setTextViewText(R.id.info_row_title,title);
            row.setTextViewText(R.id.info_row_meta,meta);
            row.setTextViewText(R.id.info_row_badge,badge);
            row.setViewVisibility(R.id.info_row_meta,meta.isEmpty()?android.view.View.GONE:android.view.View.VISIBLE);
            row.setViewVisibility(R.id.info_row_badge,badge.isEmpty()?android.view.View.GONE:android.view.View.VISIBLE);
            row.setOnClickFillInIntent(R.id.info_row_root,new Intent().putExtra("open_widget_item",true));
            return row;
        }

        private boolean hasEarlierFuture(int position){
            String now=new SimpleDateFormat("HH:mm",Locale.US).format(new Date());
            for(int i=0;i<position;i++){String start=items.get(i).optString("start","");if(!start.isEmpty()&&start.compareTo(now)>0)return true;}
            return false;
        }
        private static int priority(String value){if("urgent".equals(value))return 0;if("important".equals(value))return 1;return 2;}
        private static String priorityLabel(String value){if("urgent".equals(value))return "فوری";if("important".equals(value))return "مهم";return "عادی";}
        private static long taskDue(JSONObject task){
            Object value=task.opt("dueAt");
            if(value instanceof Number)return ((Number)value).longValue();
            if(value instanceof String){
                String raw=(String)value;
                try{return Long.parseLong(raw);}catch(Exception ignored){}
                try{SimpleDateFormat f=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",Locale.US);f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));Date d=f.parse(raw);if(d!=null)return d.getTime();}catch(Exception ignored){}
                try{SimpleDateFormat f=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'",Locale.US);f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));Date d=f.parse(raw);if(d!=null)return d.getTime();}catch(Exception ignored){}
            }
            String date=task.optString("due","");if(date.isEmpty())return Long.MAX_VALUE;
            try{Date d=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm",Locale.US).parse(date+"T"+task.optString("dueTime","23:59"));return d==null?Long.MAX_VALUE:d.getTime();}catch(Exception ignored){return Long.MAX_VALUE;}
        }
        private static long daysUntil(String iso){
            try{SimpleDateFormat f=new SimpleDateFormat("yyyy-MM-dd",Locale.US);f.setLenient(false);Date d=f.parse(iso);if(d==null)return Long.MIN_VALUE;
                Calendar due=Calendar.getInstance();due.setTime(d);clearTime(due);Calendar today=Calendar.getInstance();clearTime(today);
                return Math.round((due.getTimeInMillis()-today.getTimeInMillis())/86400000.0);
            }catch(Exception e){return Long.MIN_VALUE;}
        }
        private static void clearTime(Calendar c){c.set(Calendar.HOUR_OF_DAY,0);c.set(Calendar.MINUTE,0);c.set(Calendar.SECOND,0);c.set(Calendar.MILLISECOND,0);}
        private static String daysLabel(long days){if(days<=0)return "امروز";if(days==1)return "فردا";return digits(String.valueOf(days))+" روز دیگر";}
        private static String kindLabel(String kind){if("exam".equals(kind))return "امتحان";if("deadline".equals(kind))return "ددلاین";return "رویداد";}
        private static String digits(String s){return s.replace('0','۰').replace('1','۱').replace('2','۲').replace('3','۳').replace('4','۴').replace('5','۵').replace('6','۶').replace('7','۷').replace('8','۸').replace('9','۹');}
    }
}
