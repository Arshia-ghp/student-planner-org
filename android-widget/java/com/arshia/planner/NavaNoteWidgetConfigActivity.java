package com.arshia.planner;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

public class NavaNoteWidgetConfigActivity extends Activity {
    private int widgetId=AppWidgetManager.INVALID_APPWIDGET_ID;
    private String theme="cream",shape="rounded",density="comfortable";
    private String oldTheme,oldShape,oldDensity;
    private int opacity=90,inset=6,font=13,oldOpacity,oldInset,oldFont;
    private FrameLayout previewFrame;
    private LinearLayout previewCard;
    private TextView previewTitle,previewSubtitle,previewRow1,previewRow2,previewBadge;
    private TextView opacityValue,insetValue,fontValue;
    private boolean restoring=false;

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        setResult(Activity.RESULT_CANCELED);
        widgetId=getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,AppWidgetManager.INVALID_APPWIDGET_ID);
        if(widgetId==AppWidgetManager.INVALID_APPWIDGET_ID){finish();return;}
        SharedPreferences p=getSharedPreferences("navanote_widget",Context.MODE_PRIVATE);
        theme=p.getString(key("theme"),"cream");shape=p.getString(key("shape"),"rounded");
        density=p.getString(key("density"),"comfortable");opacity=p.getInt(key("opacity"),90);
        inset=p.getInt(key("inset"),6);font=p.getInt(key("font"),13);snapshot();
        buildScreen();refreshPreview();
    }
    private String key(String name){return "widget."+widgetId+"."+name;}
    private void snapshot(){oldTheme=theme;oldShape=shape;oldDensity=density;oldOpacity=opacity;oldInset=inset;oldFont=font;}
    private int dp(int v){return Math.round(v*getResources().getDisplayMetrics().density);}
    private LinearLayout.LayoutParams match(){return new LinearLayout.LayoutParams(-1,-2);}
    private TextView text(String s,int size,int color,boolean bold){
        TextView v=new TextView(this);v.setText(s);v.setTextSize(size);v.setTextColor(color);v.setGravity(Gravity.RIGHT);
        if(bold)v.setTypeface(null,Typeface.BOLD);return v;
    }
    private void buildScreen(){
        android.widget.ScrollView scroll=new android.widget.ScrollView(this);
        scroll.setFillViewport(true);scroll.setBackgroundColor(0xFF101720);
        LinearLayout page=new LinearLayout(this);page.setOrientation(LinearLayout.VERTICAL);
        page.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);page.setPadding(dp(18),dp(20),dp(18),dp(22));
        TextView eyebrow=text("NAVANOTE  /  WIDGET STUDIO",10,0xFF91B4A0,true);
        page.addView(eyebrow,match());
        TextView title=text("استودیو طراحی ویجت",24,0xFFF4F6F8,true);
        title.setPadding(0,dp(7),0,dp(4));page.addView(title,match());
        TextView desc=text("هر تغییر را زنده ببین؛ تنظیمات هم‌زمان روی ویجت انتخاب‌شده اعمال می‌شوند.",12,0xFFB0BCC6,false);
        desc.setPadding(0,0,0,dp(16));page.addView(desc,match());

        LinearLayout shell=new LinearLayout(this);shell.setOrientation(LinearLayout.VERTICAL);
        shell.setPadding(dp(12),dp(12),dp(12),dp(12));
        GradientDrawable shellBg=new GradientDrawable(GradientDrawable.Orientation.TL_BR,new int[]{0xFF293744,0xFF18222C});
        shellBg.setCornerRadius(dp(23));shell.setBackground(shellBg);
        TextView cap=text("پیش‌نمایش زنده  ·  مشابه صفحهٔ اصلی",10,0xFFB7C5CF,true);
        cap.setPadding(0,0,0,dp(10));shell.addView(cap,match());
        previewFrame=new FrameLayout(this);previewFrame.setBackgroundColor(0xFF43515C);
        previewCard=new LinearLayout(this);previewCard.setOrientation(LinearLayout.VERTICAL);
        FrameLayout.LayoutParams cp=new FrameLayout.LayoutParams(-1,-1);
        previewFrame.addView(previewCard,cp);
        previewTitle=text("NavaNote  ·  برنامهٔ امروز",15,0xFF252A32,true);
        previewSubtitle=text("شنبه  ·  امروز",10,0xFF6D7784,false);
        previewRow1=text("۰۸:۰۰  ·  مطالعهٔ ریاضی",13,0xFF252A32,true);
        previewRow2=text("۱۰:۳۰  ·  کلاس فیزیک",13,0xFF252A32,true);
        previewBadge=text("اکنون   •   بعدی",10,0xFF638B75,true);
        previewSubtitle.setPadding(0,dp(3),0,dp(8));
        previewRow1.setPadding(0,dp(7),0,dp(7));previewRow2.setPadding(0,dp(7),0,dp(7));
        previewBadge.setPadding(0,dp(7),0,0);
        previewCard.addView(previewTitle,match());previewCard.addView(previewSubtitle,match());
        previewCard.addView(previewRow1,match());previewCard.addView(previewRow2,match());previewCard.addView(previewBadge,match());
        shell.addView(previewFrame,new LinearLayout.LayoutParams(-1,dp(180)));
        LinearLayout.LayoutParams sh=match();sh.bottomMargin=dp(18);page.addView(shell,sh);

        section(page,"قالب رنگی","رنگ قاب و کنتراست نوشته‌ها");
        choices(page,new String[]{"کرم مینیمال","ذغالی شیشه‌ای","سبز سیج"},
            new String[]{"cream","graphite","sage"},theme,value->{theme=value;changed();});
        section(page,"فرم و گوشه‌ها","شخصیت بصری قاب");
        choices(page,new String[]{"گرد","نرم و عمیق","گوشه‌دار"},
            new String[]{"rounded","soft","square"},shape,value->{shape=value;changed();});
        section(page,"تراکم محتوا","روی فاصلهٔ ردیف‌ها اثر می‌گذارد، نه تعداد کل آیتم‌ها");
        choices(page,new String[]{"فشرده","راحت"},new String[]{"compact","comfortable"},density,value->{density=value;changed();});

        section(page,"شفافیت پس‌زمینه","از شیشه‌ای و کم‌رنگ تا کاملاً مات");
        opacityValue=text(opacity+"٪",11,0xFFE2E9EE,true);
        seekControl(page,opacityValue,opacity,15,100,value->{opacity=value;changed();});
        section(page,"اندازهٔ قاب پس‌زمینه","فاصلهٔ شفاف دور کارت؛ محتوای فهرست حذف نمی‌شود");
        insetValue=text(inset+" dp",11,0xFFE2E9EE,true);
        seekControl(page,insetValue,inset,0,28,value->{inset=value;changed();});
        section(page,"اندازهٔ نوشته","تنظیم خوانایی عنوان و ردیف‌ها");
        fontValue=text(font+" sp",11,0xFFE2E9EE,true);
        seekControl(page,fontValue,font,10,17,value->{font=value;changed();});

        TextView note=text("فهرست هر سه ویجت پیمایش‌پذیر است؛ کوچک‌کردن قاب فقط فضای قابل‌دیدن را کم می‌کند و هیچ‌کدام از موارد را حذف نمی‌کند. داخل فهرست به بالا و پایین بکش.",11,0xFFB9C5CF,false);
        note.setPadding(0,dp(14),0,dp(15));page.addView(note,match());

        LinearLayout buttons=new LinearLayout(this);buttons.setOrientation(LinearLayout.HORIZONTAL);
        Button cancel=button("بازگشت",0xFF34424E,0xFFE4EAF0);
        Button done=button("تأیید و پایان",0xFFB8D6C0,0xFF18251D);
        buttons.addView(cancel,new LinearLayout.LayoutParams(0,dp(52),1f));
        LinearLayout.LayoutParams dp2=new LinearLayout.LayoutParams(0,dp(52),1f);dp2.setMargins(dp(8),0,0,0);
        buttons.addView(done,dp2);page.addView(buttons,match());
        cancel.setOnClickListener(v->cancelRestore());done.setOnClickListener(v->confirm());
        scroll.addView(page);setContentView(scroll);
    }
    private interface OnChoice{void choose(String value);}
    private interface OnNumber{void change(int value);}
    private void section(LinearLayout page,String heading,String sub){
        TextView h=text(heading,14,0xFFF0F4F6,true);h.setPadding(0,dp(14),0,dp(3));page.addView(h,match());
        TextView s=text(sub,10,0xFF9EADB8,false);s.setPadding(0,0,0,dp(7));page.addView(s,match());
    }
    private Button button(String label,int bg,int fg){
        Button b=new Button(this);b.setText(label);b.setTextSize(11);b.setAllCaps(false);b.setTextColor(fg);
        GradientDrawable d=new GradientDrawable();d.setColor(bg);d.setCornerRadius(dp(13));b.setBackground(d);
        b.setPadding(dp(4),0,dp(4),0);return b;
    }
    private void tintChoiceGroup(LinearLayout group,String chosen){
        for(int i=0;i<group.getChildCount();i++){
            Button b=(Button)group.getChildAt(i);boolean selected=chosen.equals(String.valueOf(b.getTag()));
            GradientDrawable d=new GradientDrawable();d.setColor(selected?0xFFB8D6C0:0xFF263440);d.setCornerRadius(dp(13));
            if(!selected)d.setStroke(dp(1),0xFF43525F);
            b.setBackground(d);b.setTextColor(selected?0xFF18251D:0xFFE0E7EC);
        }
    }
    private void choices(LinearLayout page,String[] labels,String[] values,String selected,OnChoice callback){
        LinearLayout group=new LinearLayout(this);group.setOrientation(LinearLayout.HORIZONTAL);
        for(int i=0;i<labels.length;i++){
            Button b=button(labels[i],values[i].equals(selected)?0xFFB8D6C0:0xFF263440,values[i].equals(selected)?0xFF18251D:0xFFE0E7EC);
            b.setTag(values[i]);LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,dp(44),1f);
            if(i>0)p.setMargins(dp(6),0,0,0);group.addView(b,p);
            b.setOnClickListener(v->{String chosen=String.valueOf(v.getTag());tintChoiceGroup(group,chosen);callback.choose(chosen);});
        }
        LinearLayout.LayoutParams gp=match();gp.bottomMargin=dp(3);page.addView(group,gp);
    }
    private void seekControl(LinearLayout page,TextView valueView,int current,int min,int max,OnNumber callback){
        LinearLayout line=new LinearLayout(this);line.setOrientation(LinearLayout.HORIZONTAL);line.setGravity(Gravity.CENTER_VERTICAL);
        SeekBar seek=new SeekBar(this);seek.setMax(max-min);seek.setProgress(current-min);
        seek.setProgressTintList(ColorStateList.valueOf(0xFF9EC9AA));seek.setThumbTintList(ColorStateList.valueOf(0xFFE2F1E6));
        line.addView(seek,new LinearLayout.LayoutParams(0,dp(42),1f));
        line.addView(valueView,new LinearLayout.LayoutParams(dp(65),dp(36)));
        page.addView(line,match());
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            @Override public void onProgressChanged(SeekBar b,int p,boolean fromUser){if(fromUser)callback.change(p+min);}
            @Override public void onStartTrackingTouch(SeekBar b){}
            @Override public void onStopTrackingTouch(SeekBar b){}
        });
    }
    private int baseColor(){if("graphite".equals(theme))return 0xFF202A36;if("sage".equals(theme))return 0xFFE8F0E7;return 0xFFF3F0E9;}
    private int titleColor(){if("graphite".equals(theme))return 0xFFFFFFFF;if("sage".equals(theme))return 0xFF203A2A;return 0xFF202630;}
    private int secondaryColor(){if("graphite".equals(theme))return 0xFFE7EDF3;if("sage".equals(theme))return 0xFF425D49;return 0xFF505B69;}
    private int accentColor(){if("graphite".equals(theme))return 0xFFC7E9D0;if("sage".equals(theme))return 0xFF356B43;return 0xFF466D59;}
    private void changed(){if(restoring)return;refreshPreview();persistAndRefresh();}
    private void refreshPreview(){
        if(previewCard==null)return;
        int alpha=Math.max(10,Math.min(100,opacity))*255/100;
        GradientDrawable card=new GradientDrawable();
        card.setColor((baseColor()&0x00FFFFFF)|(alpha<<24));
        int radius="soft".equals(shape)?34:("square".equals(shape)?8:22);
        card.setCornerRadius(dp(radius));card.setStroke(dp(1),0x32FFFFFF);
        previewCard.setBackground(card);
        FrameLayout.LayoutParams p=(FrameLayout.LayoutParams)previewCard.getLayoutParams();
        p.setMargins(dp(inset),dp(inset),dp(inset),dp(inset));previewCard.setLayoutParams(p);
        int pad=dp(12+("compact".equals(density)?-2:0));
        previewCard.setPadding(pad,pad,pad,pad);
        previewTitle.setTextColor(titleColor());previewSubtitle.setTextColor(secondaryColor());\n        previewTitle.setAlpha(1f);previewSubtitle.setAlpha(1f);previewRow1.setAlpha(1f);previewRow2.setAlpha(1f);previewBadge.setAlpha(1f);\n        previewSubtitle.setTypeface(null,Typeface.BOLD);
        previewRow1.setTextColor(titleColor());previewRow2.setTextColor(titleColor());previewBadge.setTextColor(accentColor());
        previewTitle.setTextSize(font+2);previewRow1.setTextSize(font);previewRow2.setTextSize(font);
        previewSubtitle.setTextSize(Math.max(9,font-3));previewBadge.setTextSize(Math.max(9,font-3));
        opacityValue.setText(opacity+"٪");insetValue.setText(inset+" dp");fontValue.setText(font+" sp");
    }
    private void persistAndRefresh(){
        SharedPreferences.Editor e=getSharedPreferences("navanote_widget",Context.MODE_PRIVATE).edit();
        e.putString(key("theme"),theme).putString(key("shape"),shape).putString(key("density"),density)
            .putInt(key("opacity"),opacity).putInt(key("inset"),inset).putInt(key("font"),font).apply();
        NavaNoteWidgetSettings.updateById(this,AppWidgetManager.getInstance(this),widgetId);
    }
    private void restoreOriginal(){
        restoring=true;theme=oldTheme;shape=oldShape;density=oldDensity;opacity=oldOpacity;inset=oldInset;font=oldFont;
        persistAndRefresh();refreshPreview();restoring=false;
    }
    private void cancelRestore(){restoreOriginal();setResult(Activity.RESULT_CANCELED);finish();}
    private void confirm(){persistAndRefresh();Intent data=new Intent();data.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,widgetId);setResult(Activity.RESULT_OK,data);finish();}
    @Override public void onBackPressed(){cancelRestore();}
}
