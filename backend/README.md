# NavaNote API — Backend foundation 0.2

این پوشه سرویس مستقل API برای حساب کاربری و فضای ابری NavaNote است. رابط کاربری و ذخیره‌سازی محلی برنامه در این مرحله تغییر نمی‌کنند.

## وضعیت پیاده‌سازی

- Fastify + TypeScript روی Node.js 22 و PostgreSQL.
- Health check، CORS محدود، Helmet، rate limiting، محدودیت body و خاموش‌شدن امن.
- مهاجرت‌های SQL نسخه‌دار با advisory lock.
- مدل حساب، دستگاه، OTP، نشست‌های Refresh و جداول پایه Sync.
- OTP شش‌رقمی با HMAC و pepper؛ کد خام در DB ذخیره نمی‌شود.
- محدودیت پایدار OTP روی PostgreSQL: فاصله ارسال ۶۰ ثانیه، حداکثر ۵ درخواست در ساعت برای هر شماره، محدودیت IP و ۵ تلاش تأیید.
- پاک‌سازی خودکار challengeهای OTP قدیمی‌تر از ۷ روز و پاسخ‌های idempotency قدیمی‌تر از ۳۰ روز برای هر حساب.
- endpoint درخواست OTP و تأیید OTP، ایجاد حساب/دستگاه، صدور Access JWT کوتاه‌عمر و Refresh Token تصادفی؛ مرورگرهای پشتیبانی‌کننده از Web Locks روی مبدأ هم‌سایت مجاز، Refresh Token را فقط در کوکی `HttpOnly; Secure; SameSite=Strict` دریافت می‌کنند.
- چرخش Refresh Token، تشخیص استفاده مجدد توکن قدیمی و ابطال family، خروج و ابطال نشست.
- adapter قاصدک و کاوه‌نگار؛ درخواست‌ها فقط در تست mock می‌شوند. پیامک واقعی هنوز ارسال نشده است.
- کلاینت typed سمت اپ، موتور Sync قابل‌بازیابی و SessionStore امن پیاده‌سازی شده‌اند. پنل حساب کاربری نیز به UI تنظیمات متصل است؛ اما تا زمان تنظیم `VITE_API_BASE_URL`، استقرار API و فعال‌سازی پیامک واقعی، ورود ابری در نسخه‌های کاربران فعال نمی‌شود.

## Endpointها

- `POST /v1/auth/otp/request` — بدنه `{ "phone": "09..." }`; کد به شماره ارسال می‌شود. کد هرگز در پاسخ API یا log برنمی‌گردد.
- `POST /v1/auth/otp/verify` — بدنه شامل `phone`، `code`، `deviceKey`، `platform`، `cookieSession` و displayName اختیاری. در مبدأ وب مورد اعتماد، Refresh Token فقط در کوکی HttpOnly قرار می‌گیرد و به JavaScript برگردانده نمی‌شود؛ Android و مبدأهای دیگر از پاسخ body استفاده می‌کنند.
- `POST /v1/auth/refresh` — Refresh Token قبلی را با توکن جدید جایگزین می‌کند؛ مرورگر در حالت cookie، بدون ارسال توکن در body درخواست می‌دهد.
- `POST /v1/auth/logout` — نشست متناظر با Refresh Token را باطل و در حالت cookie، کوکی را پاک می‌کند.
- `GET /v1/auth/me` — پروفایل حساب با Access Token معتبر.
- `GET /v1/auth/devices` — فهرست دستگاه‌های فعال حساب.
- `DELETE /v1/auth/devices/:deviceId` — لغو دسترسی دستگاه و تمام نشست‌های آن.
- `POST /v1/auth/logout-all` — خروج از تمام نشست‌های حساب.
- `POST /v1/sync/push` — ارسال دسته‌ای حداکثر ۱۰۰ تغییر با `operationId` یکتا.
- `GET /v1/sync/pull?cursor=0&limit=100` — دریافت تغییرات بعد از cursor؛ limit حداکثر ۵۰۰.
- `GET /health/live` و `GET /health/ready` — بررسی وضعیت سرویس و DB.

Access Token پانزده دقیقه اعتبار دارد و در هر درخواست محافظت‌شده، وضعیت session و device آن در دیتابیس بررسی می‌شود. Refresh Token با هر بار استفاده چرخش می‌کند؛ هر توکن قبلی فقط یک بار قابل استفاده بوده و استفاده مجدد از آن کل خانواده نشست را باطل می‌کند. عمر هر Refresh Token حداکثر ۳۰ روز و عمر مطلق هر خانواده نشست ۹۰ روز است.

## استقرار Production روی VPS

بسته استقرار اولیه در این پوشه قرار دارد:

- `Dockerfile`: build چندمرحله‌ای API و اجرای migration پیش از شروع سرویس.
- `docker-compose.production.yml`: PostgreSQL خصوصی، API و Caddy؛ پورت دیتابیس به اینترنت منتشر نمی‌شود.
- `Caddyfile`: reverse proxy و صدور/تمدید خودکار TLS.
- `.env.production.example`: نمونه متغیرها؛ فایل واقعی `.env.production` در Git نادیده گرفته می‌شود.
- `ops/backup-postgres.sh` و `ops/restore-postgres.sh`: پشتیبان‌گیری PostgreSQL و بازیابی کنترل‌شده.
- `DEPLOYMENT-FA.md`: راهنمای قدم‌به‌قدم راه‌اندازی VPS، DNS، TLS، فایروال و backup.

استقرار هنوز اجرا نشده است؛ VPS، دامنه، کلید پیامک و فضای backup جداگانه باید تهیه و اعتبارسنجی شوند. تا قبل از آزمون ارسال پیامک، restore و Sync واقعی دو دستگاه، UI ورود جدید را فعال نکن.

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

CI ابتدا migrationها را روی PostgreSQL 16 اجرا می‌کند و سپس تست‌های backend، integration و cloud-client را اجرا می‌کند. Frontend CI نیز TypeScript و Vite production build را جداگانه بررسی می‌کند.

توقف DB:

```powershell
docker compose down
```

حذف volume با `docker compose down -v` داده‌های دیتابیس محلی را پاک می‌کند.

## متغیرهای محیطی

- `DATABASE_URL` و `DATABASE_SSL`
- `CORS_ORIGINS`: allowlist دقیق originها؛ wildcard ممنوع.
- `WEB_SESSION_COOKIE_ORIGIN`: origin دقیق HTTPS وب‌اپ، فقط پس از انتقال وب‌اپ به دامنه هم‌سایت مانند `app.navanote.ir`; باید عضو CORS_ORIGINS باشد. برای GitHub Pages خالی بماند.
- `TRUST_PROXY_CIDRS`: فقط IP/CIDR پراکسی مورداعتماد، بعد از مشخص‌شدن میزبان.
- `OTP_PEPPER`: حداقل ۳۲ کاراکتر تصادفی.
- `ACCESS_TOKEN_SECRET`: مستقل از OTP pepper و حداقل ۳۲ کاراکتر تصادفی.
- `SMS_PROVIDER`: `ghasedak` یا `kavenegar`.
- `SMS_API_KEY` و `SMS_TEMPLATE_NAME`.

در production همه تنظیمات احراز هویت و DATABASE_URL اجباری‌اند. کلیدها فقط در Secret Manager میزبان نگهداری می‌شوند.

## قرارداد Sync

- همه endpointهای Sync با همان Access Token و بررسی زنده session/device محافظت می‌شوند.
- در هر push، مالک داده فقط از session استخراج می‌شود؛ body هیچ `user_id` قابل اعتمادی ندارد.
- هر batch با `operationId` یکتا و hash درخواست idempotent است؛ پاسخ کامل عملیات در جدول `sync_operations.response` ذخیره می‌شود. تکرار همان درخواست همان نتیجه قبلی را بازمی‌گرداند و استفاده از کلید با بدنه متفاوت، 409 برمی‌گرداند. پاسخ‌های idempotency پس از ۳۰ روز حذف می‌شوند؛ challengeهای OTP نیز پس از ۷ روز پاک‌سازی می‌شوند.
- نوع و ساختار task/class/deadline در سرور اعتبارسنجی می‌شوند؛ حداکثر ۱۰۰ رکورد در هر batch.
- ترتیب تعارض بر اساس `updatedAt` هر رکورد است: نسخه قدیمی نادیده گرفته می‌شود، مقدار یکسان نادیده گرفته می‌شود، و timestamp مساوی با محتوای متفاوت 409 به همراه نسخه فعلی می‌دهد.
- timestamp بیش از ۵ دقیقه در آینده رد می‌شود.
- هر تغییر پذیرفته‌شده، serverVersion افزایشی و یک event با cursor عددی BIGINT ایجاد می‌کند. cursor در JSON رشته است تا دقت اعداد JavaScript از بین نرود.
- حذف فیزیکی انجام نمی‌شود؛ `deleted:true` به tombstone تبدیل می‌شود تا روی دستگاه دیگر رکورد حذف‌شده دوباره زنده نشود.
- Pull با cursor و صفحه‌بندی انجام می‌شود و هر کاربر فقط changeهای خودش را دریافت می‌کند.

## کلاینت سمت اپ

- `src/cloud/api.ts` قراردادهای OTP، refresh، دستگاه و Sync را type-safe می‌کند. Token persistence در این ماژول انجام نمی‌شود.
- `src/cloud/sync.ts` داده‌های محلی را در batchهای حداکثر ۱۰۰تایی می‌فرستد، retry را با همان operationId انجام می‌دهد، نتایج سرور را merge می‌کند و pull را تا آخرین صفحه ادامه می‌دهد.
- `syncPlannerDataAndPersist` ابتدا داده ادغام‌شده را ذخیره می‌کند و فقط سپس cursor را جلو می‌برد.
- cursor به‌ازای هر حساب و device key پایدار در IndexedDB نگهداری می‌شوند؛ این مقادیر credential نیستند و در backup کاربر قرار نمی‌گیرند.
- تست‌های cloud-client در CI رفتار URL امن، خطاهای API، retry، merge، batching و pagination را بررسی می‌کنند.

کلاینت حساب و Sync به UI تنظیمات متصل شده‌اند، اما تا وقتی API production مستقر و `VITE_API_BASE_URL` در build تنظیم نشده باشد، پنل ورود پیام «سرور هنوز مستقر نشده» نشان می‌دهد و عملیات حساب/Sync جدید انجام نمی‌شود. در این فاصله ذخیره‌سازی محلی و Sync فعلی Google Apps Script فعال باقی می‌مانند؛ مسیر قدیمی فقط پس از انتقال اولیه موفق هر دستگاه کنار گذاشته می‌شود.

## تصمیم‌های امنیتی

- مالکیت داده در endpointهای Sync از session معتبر خوانده می‌شود، نه از user_id کلاینت.
- OTP و Refresh Token فقط به‌صورت hash در DB ذخیره می‌شوند.
- ارسال OTP، cooldown و سقف درخواست با advisory transaction lock در PostgreSQL هم‌زمانی را کنترل می‌کنند.
- درخواست پیامک بعد از commit شدن challenge انجام می‌شود؛ اگر provider شکست بخورد، challenge باطل می‌شود.
- Refresh Token فقط یک بار قابل چرخش است؛ استفاده مجدد از توکن قدیمی کل family را باطل می‌کند.
- Access Token در هر درخواست محافظت‌شده از نظر امضا، issuer، audience و انقضا بررسی می‌شود؛ سپس session، کاربر، دستگاه، لغو نشست و عمر مطلق خانواده در PostgreSQL کنترل می‌شود.
- هر route محافظت‌شده از session guard مشترک استفاده می‌کند و session/device فعال را در PostgreSQL کنترل می‌کند.
- Trust proxy به‌صورت پیش‌فرض خاموش است؛ فقط پراکسی‌های مشخص‌شده در `TRUST_PROXY_CIDRS` مورد اعتماد قرار می‌گیرند.
- Google Apps Script و Sync فعلی حذف نمی‌شود تا انتقال و تطبیق کامل داده‌ها تأیید شود.

## SMS

مستندات تطبیق API و محدودیت‌ها در `SMS-PROVIDER-RESEARCH-FA.md` قرار دارد. قاصدک گزینه آزمایشی اول و کاوه‌نگار جایگزین است؛ هنوز هیچ حساب یا API Key فعال نشده است.

## استقرار و عملیات

- دیتابیس فقط روی شبکه خصوصی Docker در دسترس است؛ پورت 5432 نباید روی اینترنت باز شود.
- API پشت Caddy و HTTPS اجرا می‌شود؛ فقط پورت‌های 80/443 و SSH محدودشده روی فایروال لازم‌اند.
- migrationها قبل از listen شدن API اجرا می‌شوند و از advisory lock مشترک استفاده می‌کنند.
- اسکریپت backup فایل PostgreSQL custom-format تولید می‌کند و ۱۴ روز نسخه محلی را نگه می‌دارد. این نسخه روی همان VPS است و به‌تنهایی backup قابل اتکا در برابر خرابی سرور نیست؛ باید به فضای ذخیره‌سازی مستقل منتقل شود.
- بازیابی backup عملیات مخرب است و توقف API و تأیید صریح اپراتور می‌خواهد.
- Backend CI علاوه بر TypeScript، تست PostgreSQL و تست‌های کلاینت، Docker image، Compose، اسکریپت‌ها و Caddyfile را هم اعتبارسنجی می‌کند؛ سپس API و PostgreSQL واقعی را در Compose بالا می‌آورد، health check را می‌سنجد و اجرای دو migration را در دیتابیس بررسی می‌کند.

## مراحل بعد

1. اتصال client API به React/IndexedDB، ساخت device key پایدار و cursor مستقل برای هر حساب.
2. پیاده‌سازی ذخیره امن نشست موبایل با Android Keystore و راهکار جداگانه مرورگر.
3. آزمون واقعی تحویل پیامک پس از انتخاب درگاه و تأیید قالب.
4. بکاپ/restore سمت سرور، انتخاب میزبان و آزمون شبکه داخل ایران.
5. انتقال آزمایشی داده از Google Sheets و تطبیق قبل از خاموش‌کردن روش فعلی.
