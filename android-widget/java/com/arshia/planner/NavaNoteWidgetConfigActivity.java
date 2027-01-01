package com.arshia.planner;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;

public class NavaNoteWidgetConfigActivity extends Activity {
    private int widgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private RadioGroup themeGroup, shapeGroup, densityGroup, itemsGroup;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(Activity.RESULT_CANCELED);
        widgetId = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return; }

        SharedPreferences prefs = getSharedPreferences("navanote_widget", Context.MODE_PRIVATE);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(22), dp(18), dp(22), dp(20));
        page.setBackgroundColor(Color.rgb(247, 247, 244));
        page.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        scroll.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        TextView title = new TextView(this);
        title.setText("شخصی‌سازی ویجت NavaNote");
        title.setTextColor(Color.rgb(35, 44, 43));
        title.setTextSize(20);
        title.setGravity(Gravity.RIGHT);
        title.setTypeface(null, android.graphics.Typeface.BOLD);
        page.addView(title, matchWrap());
        TextView intro = new TextView(this);
        intro.setText("قالب، گوشه‌ها و تراکم نمایش را برای همین ویجت انتخاب کن. اندازهٔ واقعی را هم بعداً از دستگیره‌های صفحه اصلی تغییر بده.");
        intro.setTextColor(Color.rgb(100, 111, 106));
        intro.setTextSize(12);
        intro.setGravity(Gravity.RIGHT);
        intro.setPadding(0, dp(8), 0, dp(12));
        page.addView(intro, matchWrap());

        themeGroup = addGroup(page, "قالب رنگی", new String[]{"روشن کرمی", "ذغالی", "سبز آرام"},
            new String[]{"cream", "graphite", "sage"}, prefs.getString("widget." + widgetId + ".theme", "cream"));
        shapeGroup = addGroup(page, "شکل گوشه‌ها", new String[]{"گرد", "نرم و عمیق", "گوشه‌دار"},
            new String[]{"rounded", "soft", "square"}, prefs.getString("widget." + widgetId + ".shape", "rounded"));
        densityGroup = addGroup(page, "تراکم محتوا", new String[]{"فشرده", "راحت"},
            new String[]{"compact", "comfortable"}, prefs.getString("widget." + widgetId + ".density", "comfortable"));
        itemsGroup = addGroup(page, "حداکثر تعداد ردیف", new String[]{"خودکار", "۳", "۵", "۷", "۱۰"},
            new String[]{"0", "3", "5", "7", "10"}, String.valueOf(prefs.getInt("widget." + widgetId + ".items", 0)));

        TextView sizeHint = new TextView(this);
        sizeHint.setText("نکته: اندازهٔ عرض و ارتفاع با نگه‌داشتن ویجت روی صفحه و کشیدن دستگیره‌ها تغییر می‌کند؛ مقدار این بخش فقط تعداد ردیف‌های قابل‌نمایش را محدود می‌کند.");
        sizeHint.setTextColor(Color.rgb(104, 114, 110));
        sizeHint.setTextSize(11);
        sizeHint.setGravity(Gravity.RIGHT);
        sizeHint.setPadding(0, dp(10), 0, dp(14));
        page.addView(sizeHint, matchWrap());

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        Button cancel = new Button(this);
        cancel.setText("انصراف");
        Button save = new Button(this);
        save.setText("ذخیره تنظیمات");
        buttons.addView(cancel, new LinearLayout.LayoutParams(0, dp(50), 1f));
        LinearLayout.LayoutParams saveParams = new LinearLayout.LayoutParams(0, dp(50), 1f);
        saveParams.setMargins(dp(8), 0, 0, 0);
        buttons.addView(save, saveParams);
        page.addView(buttons, matchWrap());
        cancel.setOnClickListener(v -> finish());
        save.setOnClickListener(v -> saveConfig());
        scroll.addView(page);
        setContentView(scroll);
    }

    private RadioGroup addGroup(LinearLayout page, String label, String[] labels, String[] values, String selected) {
        TextView heading = new TextView(this);
        heading.setText(label);
        heading.setTextColor(Color.rgb(43, 57, 50));
        heading.setTextSize(13);
        heading.setTypeface(null, android.graphics.Typeface.BOLD);
        heading.setGravity(Gravity.RIGHT);
        heading.setPadding(0, dp(12), 0, dp(5));
        page.addView(heading, matchWrap());

        RadioGroup group = new RadioGroup(this);
        group.setOrientation(RadioGroup.HORIZONTAL);
        for (int i = 0; i < labels.length; i++) {
            RadioButton option = new RadioButton(this);
            option.setText(labels[i]);
            option.setTextSize(11);
            option.setTextColor(Color.rgb(56, 68, 61));
            option.setTag(values[i]);
            option.setId(View.generateViewId());
            group.addView(option, new RadioGroup.LayoutParams(0, dp(46), 1f));
            if (values[i].equals(selected)) group.check(option.getId());
        }
        if (group.getCheckedRadioButtonId() == -1 && group.getChildCount() > 0) group.check(group.getChildAt(0).getId());
        page.addView(group, matchWrap());
        return group;
    }

    private void saveConfig() {
        SharedPreferences prefs = getSharedPreferences("navanote_widget", Context.MODE_PRIVATE);
        prefs.edit()
            .putString("widget." + widgetId + ".theme", selected(themeGroup, "cream"))
            .putString("widget." + widgetId + ".shape", selected(shapeGroup, "rounded"))
            .putString("widget." + widgetId + ".density", selected(densityGroup, "comfortable"))
            .putInt("widget." + widgetId + ".items", Integer.parseInt(selected(itemsGroup, "0")))
            .apply();

        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        NavaNoteWidgetSettings.updateById(this, manager, widgetId);
        Intent result = new Intent();
        result.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        setResult(Activity.RESULT_OK, result);
        finish();
    }

    private String selected(RadioGroup group, String fallback) {
        int id = group.getCheckedRadioButtonId();
        if (id == -1) return fallback;
        View selected = group.findViewById(id);
        Object value = selected == null ? null : selected.getTag();
        return value == null ? fallback : String.valueOf(value);
    }
    private LinearLayout.LayoutParams matchWrap() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
