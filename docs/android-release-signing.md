# امضای دائمی و انتشار Android در NavaNote

این راهنما برای ایجاد یک کلید انتشار دائمی و استفاده امن از آن در GitHub Actions است.

## ۱. ایجاد کلید روی رایانه خودت

کلید را بیرون از پوشه پروژه بساز. در CMD یا PowerShell:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\NavaNote-Keys"
keytool -genkeypair -v -keystore "$env:USERPROFILE\NavaNote-Keys\navanote-release.jks" -storetype JKS -alias navanote-release -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=NavaNote, O=NavaNote, C=IR"
```

هنگام درخواست رمز، یک رمز قوی بساز و آن را در Password Manager نگه دار. برای رمز کلید (key password) می‌توانی Enter بزنی تا با رمز keystore یکسان باشد.

**این فایل را هرگز دوباره تولید نکن.** یک نسخه پشتیبان رمزگذاری‌شده از فایل `navanote-release.jks` در محلی جدا از رایانه نگه دار. گم‌شدن کلید می‌تواند امکان ارائه به‌روزرسانی سازگار را از بین ببرد.

## نکته درباره قالب keystore

فایل کلید این پروژه با قالب `JKS` ساخته می‌شود. چون JDK 9 و نسخه‌های جدیدتر به‌طور پیش‌فرض از `PKCS12` استفاده می‌کنند، اسکریپت انتشار NavaNote نوع مخزن را صریحاً روی `JKS` تنظیم می‌کند. هشدار `keytool` درباره قالب JKS به‌تنهایی به معنی نامعتبر بودن کلید نیست؛ فایل را به قالب دیگری تبدیل نکن.

## ۲. ساخت مقدار Base64 در ویندوز

این فرمان محتوای فایل کلید را در Clipboard کپی می‌کند؛ آن را در چت یا فایل عمومی قرار نده:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\NavaNote-Keys\navanote-release.jks")) | Set-Clipboard
```

## ۳. افزودن چهار GitHub Actions Secret

در مخزن GitHub به مسیر Settings → Secrets and variables → Actions → New repository secret برو و این چهار Secret را بساز:

| Secret name | مقدار |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | مقدار Base64 کپی‌شده |
| `ANDROID_KEYSTORE_PASSWORD` | رمز keystore |
| `ANDROID_KEY_ALIAS` | `navanote-release` |
| `ANDROID_KEY_PASSWORD` | رمز کلید؛ اگر هنگام ساخت Enter زدی، همان رمز keystore |

هیچ‌کدام از رمزها یا فایل کلید را در مخزن، کد، Issue، پیام یا چت قرار نده.

## ۴. ساخت نسخه امضاشده

پس از اضافه‌شدن چهار Secret، در GitHub به Actions → Build NavaNote Signed Android Release برو و Run workflow را اجرا کن. خروجی موفق شامل این دو فایل است:

- `app-release.apk` برای نصب مستقیم و آزمون به‌روزرسانی
- `app-release.aab` برای فرایندهای انتشار فروشگاهی که از App Bundle پشتیبانی می‌کنند

## ۵. شماره نسخه اندروید

اسکریپت انتشار `versionName` را از `package.json` می‌خواند و `versionCode` را به‌شکل یکنواخت از نسخه می‌سازد:

- `1.3.6` → `1003006`
- `1.3.7` → `1003007`
- `1.4.0` → `1004000`

برای هر نسخه‌ای که قرار است روی نسخه قبلی نصب شود، مقدار `version` در `package.json` باید افزایش یابد. برای انتشار دوباره همان نسخه با کد متفاوت، ابتدا سیاست نسخه‌گذاری را اصلاح کن؛ هرگز `versionCode` را کاهش نده.

## نکته حیاتی درباره نصب فعلی

Workflow فعلی `android-apk.yml` هنوز APK آزمایشی Debug می‌سازد. APK امضاشده Release گواهی متفاوتی خواهد داشت؛ Android اجازه نمی‌دهد برنامه‌ای با امضای متفاوت روی نصب قبلی به‌روزرسانی شود.

**فعلاً نسخه نصب‌شده را حذف نکن.** ابتدا مهاجرت ذخیره‌سازی و پشتیبان‌گیری مرحله سوم را کامل می‌کنیم؛ سپس انتقال یک‌باره از Debug به Release را با برنامه‌ریزی و بررسی داده‌ها انجام می‌دهیم. بعد از آن، تا زمانی که همین فایل keystore و `applicationId` یعنی `com.arshia.planner` حفظ شوند و `versionCode` افزایش یابد، نسخه‌های بعدی امکان به‌روزرسانی روی نسخه قبلی را خواهند داشت.
