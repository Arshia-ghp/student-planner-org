package com.arshia.planner;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.util.TypedValue;
import android.widget.RemoteViews;

public final class NavaNoteWidgetSettings {
    private static final String PREFS="navanote_widget";
    private NavaNoteWidgetSettings(){}
    private static String key(int id,String name){return "widget."+id+"."+name;}
    private static SharedPreferences prefs(Context c){return c.getSharedPreferences(PREFS,Context.MODE_PRIVATE);}
    public static String theme(Context c,int id){return prefs(c).getString(key(id,"theme"),"cream");}
    public static String shape(Context c,int id){return prefs(c).getString(key(id,"shape"),"rounded");}
    public static String density(Context c,int id){return prefs(c).getString(key(id,"density"),"comfortable");}
    public static int opacity(Context c,int id){return prefs(c).getInt(key(id,"opacity"),90);}
    public static int inset(Context c,int id){return prefs(c).getInt(key(id,"inset"),6);}
    public static int fontSize(Context c,int id){return prefs(c).getInt(key(id,"font"),13);}

    static int titleColor(Context c,int id){
        String t=theme(c,id);if("graphite".equals(t))return 0xFFFFFFFF;if("sage".equals(t))return 0xFF203A2A;return 0xFF202630;
    }
    static int secondaryColor(Context c,int id){
        String t=theme(c,id);if("graphite".equals(t))return 0xFFE7EDF3;if("sage".equals(t))return 0xFF425D49;return 0xFF505B69;
    }
    static int accentColor(Context c,int id){
        String t=theme(c,id);if("graphite".equals(t))return 0xFFC7E9D0;if("sage".equals(t))return 0xFF356B43;return 0xFF466D59;
    }
    static int baseBackground(Context c,int id){
        String t=theme(c,id);if("graphite".equals(t))return 0xFF202A36;if("sage".equals(t))return 0xFFE8F0E7;return 0xFFF3F0E9;
    }
    static int cornerRadius(Context c,int id){
        String s=shape(c,id);if("soft".equals(s))return 34;if("square".equals(s))return 8;return 22;
    }
    static int dp(Context c,int value){return Math.round(value*c.getResources().getDisplayMetrics().density);}\n    private static void keepTextOpaque(RemoteViews v,int... ids){for(int id:ids)v.setFloat(id,"setAlpha",1f);}
    static int contentInset(Context c,int id){return dp(c,"compact".equals(density(c,id))?10:14);}

    static Bitmap backgroundBitmap(Context c,int id){
        final int size=256;
        Bitmap bitmap=Bitmap.createBitmap(size,size,Bitmap.Config.ARGB_8888);
        Canvas canvas=new Canvas(bitmap);
        Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        int color=baseBackground(c,id);
        int alpha=Math.max(10,Math.min(100,opacity(c,id)))*255/100;
        paint.setColor((color&0x00FFFFFF)|(alpha<<24));
        float inset=Math.min(90f,Math.max(0f,inset(c,id)*size/180f));
        float radius=Math.max(8f,cornerRadius(c,id)*size/180f);
        RectF rect=new RectF(inset,inset,size-inset,size-inset);
        canvas.drawRoundRect(rect,radius,radius,paint);
        Paint stroke=new Paint(Paint.ANTI_ALIAS_FLAG);
        stroke.setStyle(Paint.Style.STROKE);stroke.setStrokeWidth(2f);\n        int strokeAlpha=(0x28*alpha)/255;stroke.setColor((strokeAlpha<<24)|0x00FFFFFF);
        canvas.drawRoundRect(rect,radius,radius,stroke);
        return bitmap;
    }
    static void applyTaskTheme(Context c,int id,RemoteViews v){
        v.setImageViewBitmap(R.id.widget_background,backgroundBitmap(c,id));
        v.setTextColor(R.id.widget_brand_title,titleColor(c,id));
        v.setTextColor(R.id.widget_count,secondaryColor(c,id));
        v.setTextColor(R.id.widget_empty,secondaryColor(c,id));
        v.setTextColor(R.id.widget_footer,secondaryColor(c,id));
        v.setTextColor(R.id.widget_settings,secondaryColor(c,id));
        v.setTextViewTextSize(R.id.widget_brand_title,TypedValue.COMPLEX_UNIT_SP,fontSize(c,id)+2);
        int pad=contentInset(c,id);
        v.setViewPadding(R.id.widget_content,pad,pad,pad,Math.max(dp(c,5),pad/2));\n        keepTextOpaque(v,R.id.widget_brand_title,R.id.widget_count,R.id.widget_empty,R.id.widget_footer,R.id.widget_settings);
    }
    static void applyTaskRowTheme(Context c,int id,RemoteViews row){
        row.setTextColor(R.id.widget_task_title,titleColor(c,id));
        row.setTextColor(R.id.widget_task_meta,secondaryColor(c,id));
        row.setTextColor(R.id.widget_task_check,accentColor(c,id));
        row.setTextViewTextSize(R.id.widget_task_title,TypedValue.COMPLEX_UNIT_SP,fontSize(c,id));
        row.setTextViewTextSize(R.id.widget_task_meta,TypedValue.COMPLEX_UNIT_SP,Math.max(9,fontSize(c,id)-3));
        int vertical="compact".equals(density(c,id))?dp(c,1):dp(c,5);
        row.setViewPadding(R.id.widget_task_row_root,dp(c,2),vertical,dp(c,2),vertical);\n        keepTextOpaque(row,R.id.widget_task_title,R.id.widget_task_meta,R.id.widget_task_check);
    }
    static void applyInfoTheme(Context c,int id,RemoteViews v){
        v.setImageViewBitmap(R.id.info_widget_background,backgroundBitmap(c,id));
        v.setTextColor(R.id.info_widget_title,titleColor(c,id));
        v.setTextColor(R.id.info_widget_subtitle,secondaryColor(c,id));
        v.setTextColor(R.id.info_widget_count,accentColor(c,id));
        v.setTextColor(R.id.info_widget_empty,secondaryColor(c,id));
        v.setTextColor(R.id.info_widget_footer,secondaryColor(c,id));
        v.setTextColor(R.id.info_widget_settings,secondaryColor(c,id));
        v.setTextViewTextSize(R.id.info_widget_title,TypedValue.COMPLEX_UNIT_SP,fontSize(c,id)+2);
        int pad=contentInset(c,id);
        v.setViewPadding(R.id.info_widget_content,pad,pad,pad,Math.max(dp(c,5),pad/2));\n        keepTextOpaque(v,R.id.info_widget_title,R.id.info_widget_subtitle,R.id.info_widget_count,R.id.info_widget_empty,R.id.info_widget_footer,R.id.info_widget_settings);
    }
    static void applyInfoRowTheme(Context c,int id,RemoteViews row){
        row.setTextColor(R.id.info_row_time,accentColor(c,id));
        row.setTextColor(R.id.info_row_title,titleColor(c,id));
        row.setTextColor(R.id.info_row_meta,secondaryColor(c,id));
        row.setTextColor(R.id.info_row_badge,accentColor(c,id));
        row.setTextViewTextSize(R.id.info_row_title,TypedValue.COMPLEX_UNIT_SP,fontSize(c,id));
        row.setTextViewTextSize(R.id.info_row_meta,TypedValue.COMPLEX_UNIT_SP,Math.max(9,fontSize(c,id)-3));
        int vertical="compact".equals(density(c,id))?dp(c,2):dp(c,6);
        row.setViewPadding(R.id.info_row_root,dp(c,2),vertical,dp(c,2),vertical);\n        keepTextOpaque(row,R.id.info_row_time,R.id.info_row_title,R.id.info_row_meta,R.id.info_row_badge);
    }
    static Intent collectionIntent(Context c,int id,String type){
        Intent intent=new Intent(c,NavaNoteWidgetRemoteViewsService.class);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id);intent.putExtra("widget_type",type);
        intent.setData(android.net.Uri.parse(intent.toUri(Intent.URI_INTENT_SCHEME)));
        return intent;
    }
    static PendingIntent settingsPendingIntent(Context c,int id){
        Intent i=new Intent(c,NavaNoteWidgetConfigActivity.class);i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(c,810000+id,i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    static PendingIntent openAppPendingIntent(Context c,int id,int offset){
        Intent i=new Intent(c,NavaNoteWidgetActionReceiver.class);i.setAction(NavaNoteWidgetActionReceiver.ACTION_OPEN_APP);
        i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id);
        return PendingIntent.getBroadcast(c,820000+id+offset,i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    static PendingIntent collectionTemplate(Context c,int id,String type){
        Intent i=new Intent(c,NavaNoteWidgetActionReceiver.class);
        i.setAction("tasks".equals(type)?NavaNoteTaskWidgetProvider.ACTION_TOGGLE:NavaNoteWidgetActionReceiver.ACTION_OPEN_APP);
        i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id);
        int flags=PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_MUTABLE;
        return PendingIntent.getBroadcast(c,830000+id+("tasks".equals(type)?1:2),i,flags);
    }
    static void updateById(Context c,AppWidgetManager m,int id){
        AppWidgetProviderInfo info=m.getAppWidgetInfo(id);if(info==null||info.provider==null)return;
        String name=info.provider.getClassName();
        if(name.endsWith("NavaNoteTaskWidgetProvider"))NavaNoteTaskWidgetProvider.updateWidget(c,m,id);
        else if(name.endsWith("NavaNoteScheduleWidgetProvider"))NavaNoteScheduleWidgetProvider.updateWidget(c,m,id);
        else if(name.endsWith("NavaNoteEventsWidgetProvider"))NavaNoteEventsWidgetProvider.updateWidget(c,m,id);
    }
    static void clear(Context c,int[] ids){
        SharedPreferences.Editor e=prefs(c).edit();
        for(int id:ids){e.remove(key(id,"theme"));e.remove(key(id,"shape"));e.remove(key(id,"density"));e.remove(key(id,"items"));e.remove(key(id,"opacity"));e.remove(key(id,"inset"));e.remove(key(id,"font"));}
        e.apply();
    }
}
