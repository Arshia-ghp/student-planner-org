# NavaNote API — Backend foundation 0.1

این پوشه سرویس مستقل API برای حساب کاربری و فضای ابری NavaNote است. این مرحله عمداً رابط کاربری و منطق ذخیره‌سازی محلی برنامه را تغییر نمی‌دهد.

## وضعیت این نسخه

- Fastify + TypeScript روی Node.js 22.
- اتصال PostgreSQL از طریق متغیر محیطی؛ بدون وابستگی به ارائه‌دهنده میزبانی.
- Health check زنده‌بودن و آماده‌بودن سرویس.
- CORS با فهرست مبدأهای مجاز صریح؛ wildcard ممنوع.
- Helmet، rate limiting، redaction فیلدهای حساس در لاگ و خاموش‌شدن امن.
- مهاجرت‌های SQL نسخه‌دار با advisory lock.
- مدل پایه حساب، دستگاه، OTP، نشست، رکوردهای برنامه و تغییرات Sync.
- هسته OTP: نرمال‌سازی شماره ایرانی/بین‌المللی، تولید تصادفی شش‌رقمی، HMAC با pepper و مقایسه constant-time.
- قرارداد `SmsProvider` و دو adapter برای Ghasedak و Kavenegar.
- تست‌های ارائه‌دهندگان با Fetch mock؛ هیچ پیامک واقعی از CI ارسال نمی‌شود.
- endpointهای ورود و Sync هنوز فعال نشده‌اند؛ کلید API، حساب سرویس‌دهنده و قالب واقعی هم در Git قرار ندارند.

## اجرای محلی در Windows

از PowerShell:

```powershell
cd backend
Copy-Item .env.example .env
docker compose up -d postgres
npm install
npm run db:migrate
npm run dev
```

سرویس روی `http://localhost:8787` اجرا می‌شود.

- `GET /health/live`: زنده‌بودن پردازه.
- `GET /health/ready`: اتصال واقعی PostgreSQL؛ بدون دیتابیس باید 503 برگرداند.

برای آزمون و ساخت:

```powershell
npm run typecheck
npm test
npm run build
```

توقف دیتابیس:

```powershell
docker compose down
```

حذف volume دیتابیس محلی فقط با `docker compose down -v` انجام می‌شود و داده‌های محیط توسعه را پاک می‌کند.

## متغیرهای محیطی و امنیت

فایل `.env.example` فقط نمونه مقادیر محلی دارد. رمز دیتابیس واقعی، API Key پیامک، OTP pepper و کلیدهای نشست نباید وارد Git، فرانت‌اند یا چت شوند؛ فقط در Secret Manager میزبان قرار می‌گیرند.

در محیط تولید:
- `NODE_ENV=production`
- `DATABASE_URL` الزامی است.
- `DATABASE_SSL=require` فقط در صورت اعتبارسنجی درست گواهی TLS.
- `CORS_ORIGINS` دقیقاً شامل originهای واقعی وب‌اپ و Android WebView باشد.
- `trustProxy` تا زمان مشخص‌شدن توپولوژی پراکسی عمداً غیرفعال است.
- URL درخواست Kavenegar حاوی API Key در مسیر است؛ این URL و خطای خام درخواست نباید log شوند.

## مدل داده

- `app_users`: حساب مستقل با شماره E.164 یکتا.
- `user_devices`: دستگاه‌های مجاز هر حساب.
- `auth_otp_challenges`: فقط hash رمز یک‌بارمصرف، شمارنده تلاش و زمان انقضا؛ کد خام ذخیره نمی‌شود.
- `auth_refresh_sessions`: hash نشست‌های تمدیدپذیر و امکان ابطال/چرخش.
- `planner_records`: آخرین نسخه هر task/class/deadline برای هر کاربر.
- `sync_changes`: لاگ تغییرات با cursor افزایشی.
- `sync_operations`: کلید idempotency برای جلوگیری از اعمال تکراری درخواست.

endpointهای بعدی باید مالکیت را از session معتبر استخراج کنند؛ هرگز `user_id` ارسالی کلاینت مبنای مجوزدهی نیست.

## تصمیم‌های محصول و میزبانی

1. GitHub Pages میزبان رابط وب می‌ماند؛ API روی دامنه جداگانه مستقر می‌شود.
2. حالت مهمان و ذخیره‌سازی محلی حفظ می‌شود؛ حساب برای Sync چنددستگاهی و قابلیت‌های وابسته اختیاری است.
3. ورود OTP موبایل مسیر اصلی بازار ایران است؛ adapter پیامک قابل تعویض می‌ماند.
4. Google Apps Script تا پایان انتقال و تطبیق داده‌ها حذف نمی‌شود.
5. در این مرحله هیچ سرویس پولی یا دامنه جدیدی فعال نشده است.

## ارائه‌دهندگان پیامک بررسی‌شده

### Ghasedak
- endpoint: `SendOtpWithParams`
- هدر API Key: `ApiKey`
- گیرنده به شکل آرایه آبجکت‌های `mobile` و `clientReferenceId`؛ قالب و `param1` تا `param10` در body.
- adapter فعلی E.164 ایران را به قالب محلی `09...` تبدیل می‌کند و شماره غیرایرانی را رد می‌کند.
- پاسخ موفق نمونه `IsSuccess: true` و `StatusCode: 200` دارد.

### Kavenegar
- endpoint: `/verify/lookup.json`
- درخواست طبق نمونه رسمی با پارامترهای query ارسال می‌شود.
- برای شماره E.164، receptor به پیشوند `00` تبدیل می‌شود.
- Verify Lookup نیازمند فعال‌بودن سرویس پیشرفته و قالب تأییدشده است.
- نام قالب باید انگلیسی و بدون فاصله یا underscore باشد.
- API Key در path است؛ URL و خطای خام نباید ثبت شوند.

**تصمیم فعلی:** Ghasedak گزینه اول آزمون میدانی و Kavenegar جایگزین است؛ هنوز هیچ‌کدام فعال یا خریداری نشده‌اند. هزینه واقعی و کیفیت تحویل باید با سیم‌کارت‌های همراه اول، ایرانسل و رایتل سنجیده شود.

جزئیات تطبیق APIها در `SMS-PROVIDER-RESEARCH-FA.md` قرار دارد.

## مرحله بعد

1. تکمیل endpointهای OTP با rate limit پایدار مبتنی بر دیتابیس، قفل/انقضا و ارسال امن.
2. session rotation، ورود/خروج و مدیریت دستگاه‌ها.
3. Sync افزایشی با cursor، tombstone و idempotency.
4. انتخاب میزبان پس از آزمون دسترسی شبکه ایران و restore نسخه پشتیبان.
5. انتقال آزمایشی داده‌ها از Google Sheets و تطبیق شمارش/محتوا پیش از حذف روش قدیمی.
