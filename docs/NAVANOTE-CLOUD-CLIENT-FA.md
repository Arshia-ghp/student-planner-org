# NavaNote Cloud Client — طراحی اتصال سمت اپ

## وضعیت

این مرحله فقط لایه ارتباطی و متادیتای Sync را اضافه می‌کند. هنوز:
- هیچ API production مستقر نشده است.
- صفحه ثبت‌نام/ورود به رابط کاربری متصل نشده است.
- هیچ توکن ورود در localStorage یا فایل پشتیبان ذخیره نمی‌شود.
- همگام‌سازی فعلی Google Apps Script و رابط تنظیمات آن عمداً حذف نشده است.
- GitHub Pages و APK فعلی بدون تغییر باقی می‌مانند.

## فایل‌ها

- `src/cloud/api.ts`: کلاینت typed برای OTP، refresh، logout، پروفایل، دستگاه‌ها و endpointهای Sync.
- `src/cloud/sync.ts`: تقسیم batch، push با operationId ثابت برای retry، reconciliation پاسخ سرور و pull صفحه‌بندی‌شده.
- `src/storage.ts`: شناسه پایدار نصب و cursor مستقل برای هر حساب در IndexedDB؛ در fallback مرورگر از localStorage استفاده می‌شود.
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

// session.accessToken و session.refreshToken در این مثال فقط خروجی API هستند.
// قبل از فعال‌سازی UI باید SessionStore امن پیاده شود.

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
8. تعارض timestamp مساوی با payload متفاوت با خطای 409 متوقف می‌شود؛ کلاینت نباید بی‌صدا داده محلی را دور بریزد. در مرحله بعد UI حل تعارض اضافه می‌شود.

## مدیریت نشست و ذخیره امن

Access Token کوتاه‌عمر است و Refresh Token چرخشی است. refresh باید به‌صورت اتمیک انجام شود: ابتدا پاسخ refresh دریافت شود، سپس access و refresh جدید با هم ذخیره شوند. چند refresh هم‌زمان در یک نصب باید single-flight شوند.

- Android: ذخیره Refresh Token در Android Keystore از طریق یک plugin سازگار با Capacitor 8.
- Web: مرورگر API امن معادل KeyStore ندارد. راهکار مرورگر باید جداگانه طراحی شود؛ نگهداری در localStorage به‌عنوان secure storage پذیرفته نیست.
- هیچ‌گاه API Key پیامک، OTP pepper، database password یا ACCESS_TOKEN_SECRET در Vite env یا کد فرانت‌اند قرار نگیرد.
- تا پیش از پیاده‌سازی SessionStore، کلاینت API توکن را فقط از caller می‌گیرد و خودش آن را ذخیره نمی‌کند.

## فعال‌سازی بعدی

پس از انتخاب میزبان و استقرار Backend، مقدار `VITE_API_BASE_URL` در GitHub Actions/محیط build به‌عنوان نشانی عمومی API تنظیم می‌شود. هیچ secret سمت سرور نباید در متغیرهای `VITE_*` قرار گیرد.

پس از آن:
1. پیاده‌سازی Android Keystore session store و راهکار جداگانه browser session store.
2. ساخت UI ورود/خروج و نمایش دستگاه‌های فعال.
3. feature flag برای انتخاب backend sync؛ Google Apps Script تا پایان انتقال خاموش نمی‌شود.
4. آزمایش دو دستگاه با یک حساب، دو حساب مستقل، قطع اینترنت وسط push/pull و recovery پس از بستن اجباری برنامه.
