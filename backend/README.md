# NavaNote API — Backend foundation 0.2

این پوشه سرویس مستقل API برای حساب کاربری و فضای ابری NavaNote است. رابط کاربری و ذخیره‌سازی محلی برنامه در این مرحله تغییر نمی‌کنند.

## وضعیت پیاده‌سازی

- Fastify + TypeScript روی Node.js 22 و PostgreSQL.
- Health check، CORS محدود، Helmet، rate limiting، محدودیت body و خاموش‌شدن امن.
- مهاجرت‌های SQL نسخه‌دار با advisory lock.
- مدل حساب، دستگاه، OTP، نشست‌های Refresh و جداول پایه Sync.
- OTP شش‌رقمی با HMAC و pepper؛ کد خام در DB ذخیره نمی‌شود.
- محدودیت پایدار OTP روی PostgreSQL: فاصله ارسال ۶۰ ثانیه، حداکثر ۵ درخواست در ساعت برای هر شماره، محدودیت IP و ۵ تلاش تأیید.
- endpoint درخواست OTP و تأیید OTP، ایجاد حساب/دستگاه، صدور Access JWT کوتاه‌عمر و Refresh Token تصادفی.
- چرخش Refresh Token، تشخیص استفاده مجدد توکن قدیمی و ابطال family، خروج و ابطال نشست.
- adapter قاصدک و کاوه‌نگار؛ درخواست‌ها فقط در تست mock می‌شوند. پیامک واقعی هنوز ارسال نشده است.

## Endpointها

- `POST /v1/auth/otp/request` — بدنه `{ "phone": "09..." }`; کد به شماره ارسال می‌شود. کد هرگز در پاسخ API یا log برنمی‌گردد.
- `POST /v1/auth/otp/verify` — بدنه شامل `phone`، `code`، `deviceKey`، `platform` و displayName اختیاری. تأیید موفق حساب/دستگاه را ایجاد یا بازیابی و توکن‌ها را برمی‌گرداند.
- `POST /v1/auth/refresh` — Refresh Token قبلی را با توکن جدید جایگزین می‌کند.
- `POST /v1/auth/logout` — نشست متناظر با Refresh Token را باطل می‌کند.
- `GET /health/live` و `GET /health/ready` — بررسی وضعیت سرویس و DB.

Access Token پانزده دقیقه اعتبار دارد. Refresh Token سی روز عمر دارد و با هر بار refresh چرخش می‌کند. استفاده مجدد از توکن چرخش‌یافته باعث ابطال خانواده نشست می‌شود. حداکثر عمر مطلق family در مرحله بعد تکمیل می‌شود.

## اجرای محلی در Windows

پیش‌نیازها: Node.js 22 و Docker Desktop.

```powershell
cd backend
Copy-Item .env.example .env
docker compose up -d postgres
npm install
npm run db:migrate
npm run dev
```

برای فعال‌کردن endpointهای OTP در محیط توسعه، secretهای مجزا و کلید/قالب پیامک را در فایل محلی `.env` تنظیم کن. هیچ مقدار واقعی را در Git یا چت قرار نده. پیامک فقط وقتی ارسال می‌شود که endpoint درخواست OTP فراخوانی شود.

```powershell
npm run typecheck
npm run build
npm test
```

CI ابتدا migration را روی PostgreSQL 16 اجرا می‌کند و سپس تست‌های unit و integration را اجرا می‌کند.

توقف DB:

```powershell
docker compose down
```

حذف volume با `docker compose down -v` داده‌های دیتابیس محلی را پاک می‌کند.

## متغیرهای محیطی

- `DATABASE_URL` و `DATABASE_SSL`
- `CORS_ORIGINS`: allowlist دقیق originها؛ wildcard ممنوع.
- `TRUST_PROXY_CIDRS`: فقط IP/CIDR پراکسی مورداعتماد، بعد از مشخص‌شدن میزبان.
- `OTP_PEPPER`: حداقل ۳۲ کاراکتر تصادفی.
- `ACCESS_TOKEN_SECRET`: مستقل از OTP pepper و حداقل ۳۲ کاراکتر تصادفی.
- `SMS_PROVIDER`: `ghasedak` یا `kavenegar`.
- `SMS_API_KEY` و `SMS_TEMPLATE_NAME`.

در production همه تنظیمات احراز هویت و DATABASE_URL اجباری‌اند. کلیدها فقط در Secret Manager میزبان نگهداری می‌شوند.

## تصمیم‌های امنیتی

- مالکیت داده در endpointهای آینده از session معتبر خوانده می‌شود، نه از user_id کلاینت.
- OTP و Refresh Token فقط به‌صورت hash در DB ذخیره می‌شوند.
- ارسال OTP، cooldown و سقف درخواست با advisory transaction lock در PostgreSQL هم‌زمانی را کنترل می‌کنند.
- درخواست پیامک بعد از commit شدن challenge انجام می‌شود؛ اگر provider شکست بخورد، challenge باطل می‌شود.
- Refresh Token فقط یک بار قابل چرخش است؛ استفاده مجدد از توکن قدیمی کل family را باطل می‌کند.
- دسترسی Sync هنوز پیاده‌سازی نشده؛ JWT به‌تنهایی برای مجوزدهی endpointهای Sync کافی فرض نمی‌شود. هر route محافظت‌شده باید session و device فعال را نیز بررسی کند.
- Trust proxy به‌صورت پیش‌فرض خاموش است؛ فقط پراکسی‌های مشخص‌شده در `TRUST_PROXY_CIDRS` مورد اعتماد قرار می‌گیرند.
- Google Apps Script و Sync فعلی حذف نمی‌شود تا انتقال و تطبیق کامل داده‌ها تأیید شود.

## SMS

مستندات تطبیق API و محدودیت‌ها در `SMS-PROVIDER-RESEARCH-FA.md` قرار دارد. قاصدک گزینه آزمایشی اول و کاوه‌نگار جایگزین است؛ هنوز هیچ حساب یا API Key فعال نشده است.

## مراحل بعد

1. تست واقعی تحویل پیامک پس از انتخاب درگاه و تأیید قالب.
2. access-token guard و مدیریت نشست/دستگاه‌ها.
3. Sync افزایشی با cursor، idempotency و tombstone.
4. بکاپ/restore سمت سرور، انتخاب میزبان و آزمون شبکه داخل ایران.
5. انتقال داده از Google Sheets و تطبیق قبل از خاموش‌کردن روش فعلی.
