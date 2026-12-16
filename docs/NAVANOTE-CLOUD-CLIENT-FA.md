# NavaNote Cloud Client — طراحی اتصال سمت اپ

## وضعیت

این مرحله کلاینت API، موتور Sync، مدیریت نشست و پنل ورود/خروج را به رابط تنظیمات متصل می‌کند. هنوز:
- هیچ API production مستقر نشده است؛ در نتیجه ورود واقعی تا تنظیم VITE_API_BASE_URL و استقرار پیامک فعال نیست.
- UI ورود با OTP و مدیریت دستگاه‌ها آماده است، اما ارسال پیامک واقعی تا فعال‌سازی provider روی میزبان کار نمی‌کند.
- هیچ توکن ورود در localStorage یا فایل پشتیبان ذخیره نمی‌شود.
- همگام‌سازی فعلی Google Apps Script و رابط تنظیمات آن عمداً حذف نشده است.
- GitHub Pages و APK فعلی بدون تغییر باقی می‌مانند.

## فایل‌ها

- `src/cloud/api.ts`: کلاینت typed برای OTP، refresh، logout، پروفایل، دستگاه‌ها و endpointهای Sync.
- `src/cloud/AccountPanel.tsx`: پنل ورود/ثبت‌نام با OTP، مدیریت دستگاه، انتقال اولیه کنترل‌شده و همگام‌سازی خودکار از تنظیمات NavaNote.
- `src/cloud/account.css`: استایل پنل حساب کاربری، سازگار با تم روشن/تاریک و صفحه کوچک موبایل.
- `src/cloud/sync.ts`: تقسیم batch، push با operationId ثابت برای retry، reconciliation پاسخ سرور و pull صفحه‌بندی‌شده.
- `src/storage.ts`: شناسه پایدار نصب، cursor مستقل برای هر حساب و marker انتقال اولیه مستقل برای هر نصب در IndexedDB؛ در fallback مرورگر از localStorage استفاده می‌شود.
- `.github/workflows/frontend-ci.yml`: اجرای npm ci و production build روی هر PR و push مرتبط.

## نمونه استفاده بعد از استقرار API

```ts
import { NavaNoteApi } from './cloud/api'
import { syncPlannerDataAndPersist } from './cloud/sync'
import { getOrCreateDeviceKey, loadData } from './storage'

const api = new NavaNoteApi(import.meta.env.VITE_API_BASE_URL)
const deviceKey = await getOrCreateDeviceKey()

// پس از تأیید OTP:
const session = await api.verifyOtp({
  phone,
  code,
  deviceKey,
  platform: 'android',
  displayName: 'گوشی من'
})

// در UI واقعی، نشست از طریق NavaNoteSessionStore مدیریت می‌شود.
// برای اولین Sync هر نصب باید انتقال اولیه جداگانه تکمیل شده باشد.

const currentData = loadData()
const result = await syncPlannerDataAndPersist(
  api,
  session.user.id,
  session.accessToken,
  currentData
)

// پس از موفقیت ذخیره‌سازی محلی، state رابط را با result.data به‌روز کن.
```

## قواعد Sync

1. local-first باقی می‌ماند؛ API در شروع برنامه یا در زمان اینترنت در دسترس نبودن، مانع استفاده از داده‌های محلی نمی‌شود.
2. همه task/class/deadlineهای محلی، از جمله tombstoneهای حذف، در batchهای حداکثر ۱۰۰تایی ارسال می‌شوند.
3. هر batch یک UUID operationId دارد. اگر پاسخ شبکه گم شود، retry همان operationId را استفاده می‌کند.
4. نتیجه push با داده محلی merge می‌شود؛ موارد stale پاسخ سرور را به کلاینت می‌دهند.
5. سپس pull از cursor ذخیره‌شده انجام می‌شود و تا آخرین صفحه ادامه پیدا می‌کند.
6. ابتدا PlannerData در IndexedDB ذخیره می‌شود؛ فقط بعد از موفقیت آن، cursor حساب جلو می‌رود. اگر برنامه بین این دو مرحله بسته شود، صفحه دوباره دریافت می‌شود و merge تکراری امن است.
7. cursor به‌ازای هر حساب جداست. بازیابی backup که cursor ندارد، از cursor صفر شروع می‌کند و سابقه Sync را دوباره می‌خواند.
8. marker انتقال اولیه برای هر حساب روی هر نصب جداگانه ذخیره می‌شود و داخل backup داده‌های برنامه قرار نمی‌گیرد.
9. تا پیش از انتقال موفق اولین داده‌ها در یک نصب، Google Apps Script همان نصب فعال می‌ماند؛ پس از موفقیت، Sync خودکار Backend جایگزین آن می‌شود.
10. تعارض timestamp مساوی با payload متفاوت با خطای 409 متوقف می‌شود؛ کلاینت نباید بی‌صدا داده محلی را دور بریزد. در مرحله بعد UI حل تعارض اضافه می‌شود.

## مدیریت نشست و ذخیره امن

Access Token کوتاه‌عمر است و Refresh Token چرخشی است. refresh باید به‌صورت اتمیک انجام شود: ابتدا پاسخ refresh دریافت شود، سپس access و refresh جدید با هم ذخیره شوند. چند refresh هم‌زمان در یک نصب باید single-flight شوند.

- Android: `NavaNoteSecureSessionPlugin` بومی در پروژه Android با AES-256-GCM، کلید تولیدشده داخل Android Keystore و ciphertext در SharedPreferences اختصاصی ذخیره می‌کند. فایل SharedPreferences نشست از cloud backup و device transfer مستثنا می‌شود.
- Web: نشست فقط در حافظه JavaScript نگهداری می‌شود؛ با refresh/reload یا بستن تب، کاربر باید دوباره OTP بگیرد. این انتخاب موقت و آگاهانه است؛ هیچ fallback ناامنی به localStorage/IndexedDB انجام نمی‌شود. پس از تعیین دامنه اختصاصی هم‌سایت، می‌توان refresh را به HttpOnly Secure Cookie منتقل کرد.
- هیچ‌گاه API Key پیامک، OTP pepper، database password یا ACCESS_TOKEN_SECRET در Vite env یا کد فرانت‌اند قرار نگیرد.
- `src/cloud/session-store.ts` نشست را به‌صورت یک رکورد واحد مدیریت می‌کند؛ ذخیره/خروج با صف mutation مرتب می‌شود و refreshهای هم‌زمان در هر نصب single-flight هستند تا refresh token یک‌بارمصرف replay نشود.
- اگر ذخیره‌سازی امن Android شکست بخورد، برنامه ورود را موفق اعلام نمی‌کند و به localStorage/IndexedDB تنزل نمی‌کند.

## انتقال اولیه و فعال‌سازی بعدی

پس از انتخاب میزبان و استقرار Backend، مقدار `VITE_API_BASE_URL` در GitHub Actions/محیط build به‌عنوان نشانی عمومی API تنظیم می‌شود. هیچ secret سمت سرور نباید در متغیرهای `VITE_*` قرار گیرد.

پس از آن:
1. استقرار API و SMS واقعی، سپس مقداردهی Repository Variable با نام `VITE_API_BASE_URL` و build مجدد وب و Android.
2. روی هر دستگاه، همگام‌سازی نهایی Google Sheets و سپس اجرای انتقال اولیه به Backend؛ marker هر نصب جداست.
3. انتقال نشست مرورگر به HttpOnly Secure Cookie پس از راه‌اندازی دامنه اختصاصی هم‌سایت؛ وب فعلاً memory-only است.
4. آزمون دو دستگاه با یک حساب، دو حساب مستقل، قطع اینترنت وسط push/pull و بازیابی پس از بسته‌شدن اجباری برنامه.
5. مقایسه تعداد/شناسه رکوردهای مهاجرت‌شده پیش از خاموش‌کردن نهایی مسیر قدیمی.
