/**
 * Channel-neutral feature inventory for NavaNote.
 *
 * This is product policy metadata, not an entitlement or payment verifier.
 * Do not use this catalogue alone to unlock paid features. A future license,
 * account or marketplace adapter must validate the grant before the UI applies
 * any premium entitlement.
 */

export type FeatureImplementationStatus =
  | 'implemented'
  | 'personal_only'
  | 'foundation_ready'
  | 'planned'

export type CommercialRole =
  | 'core'
  | 'premium_candidate'
  | 'infrastructure_dependent'
  | 'distribution_option'
  | 'undecided'

export type ProductPlatform = 'web' | 'android'

export type ProductFeatureDefinition = {
  id: string
  title: string
  purpose: string
  implementation: FeatureImplementationStatus
  commercialRole: CommercialRole
  platforms: readonly ProductPlatform[]
  notes?: string
}

/**
 * A single catalogue is shared by product planning and later entitlement UI.
 * The commercialRole values are proposals and must not be treated as a
 * finalized price list or access policy.
 */
export const PRODUCT_FEATURE_CATALOG = [
  {
    id: 'planner.tasks',
    title: 'وظایف و اولویت‌بندی',
    purpose: 'ثبت، ویرایش، تکمیل و اولویت‌بندی کارهای روزانه',
    implementation: 'implemented',
    commercialRole: 'core',
    platforms: ['web', 'android']
  },
  {
    id: 'planner.weekly-schedule',
    title: 'برنامه هفتگی',
    purpose: 'برنامه کلاس‌ها و رویدادهای هفتگی با ساعت، مکان و رنگ',
    implementation: 'implemented',
    commercialRole: 'core',
    platforms: ['web', 'android']
  },
  {
    id: 'planner.deadlines',
    title: 'امتحان‌ها و موعدها',
    purpose: 'ثبت امتحان، ددلاین و رویداد با تاریخ شمسی و شمارش روزهای باقی‌مانده',
    implementation: 'implemented',
    commercialRole: 'core',
    platforms: ['web', 'android']
  },
  {
    id: 'storage.offline',
    title: 'ذخیره‌سازی آفلاین',
    purpose: 'استفاده از هسته برنامه بدون نیاز دائمی به اینترنت',
    implementation: 'implemented',
    commercialRole: 'core',
    platforms: ['web', 'android']
  },
  {
    id: 'storage.backup-restore',
    title: 'پشتیبان‌گیری و بازیابی',
    purpose: 'خروجی نسخه‌دار JSON و بازیابی اطلاعات و تنظیمات',
    implementation: 'implemented',
    commercialRole: 'core',
    platforms: ['web', 'android']
  },
  {
    id: 'reminders.task-deadlines',
    title: 'یادآوری آفلاین وظایف',
    purpose: 'زمان‌بندی اعلان‌های بومی Android برای مهلت وظایف',
    implementation: 'implemented',
    commercialRole: 'core',
    platforms: ['android'],
    notes: 'پوشش وب مرورگر و اعلان‌های امتحان‌ها هنوز بخشی از این قابلیت نیست.'
  },
  {
    id: 'appearance.basic-themes',
    title: 'پوسته‌های پایه و حالت نمایش',
    purpose: 'انتخاب ظاهر برنامه و حالت روشن، تاریک یا خودکار',
    implementation: 'implemented',
    commercialRole: 'core',
    platforms: ['web', 'android']
  },
  {
    id: 'appearance.premium-themes',
    title: 'پوسته‌های پیشرفته',
    purpose: 'دسترسی به مجموعه کامل پوسته‌ها',
    implementation: 'implemented',
    commercialRole: 'premium_candidate',
    platforms: ['web', 'android'],
    notes: 'گیت دسترسی هنوز فعال نشده؛ ترکیب نهایی رایگان و Premium باید بعداً تأیید شود.'
  },
  {
    id: 'appearance.custom-palette',
    title: 'ساخت ترکیب رنگ اختصاصی',
    purpose: 'انتخاب چهار رنگ برای ساخت تم شخصی',
    implementation: 'implemented',
    commercialRole: 'premium_candidate',
    platforms: ['web', 'android'],
    notes: 'قابلیت در UI وجود دارد؛ پولی‌کردن آن هنوز تصمیم قطعی نیست.'
  },
  {
    id: 'sync.personal-sheets',
    title: 'همگام‌سازی شخصی Google Sheets',
    purpose: 'همگام‌سازی قدیمی مبتنی بر URL و PIN شخصی',
    implementation: 'personal_only',
    commercialRole: 'undecided',
    platforms: ['web', 'android'],
    notes: 'برای استفاده عمومی چندکاربره مناسب نیست و باید تا پایان مهاجرت حفظ شود.'
  },
  {
    id: 'sync.navanote-cloud',
    title: 'حساب و همگام‌سازی NavaNote',
    purpose: 'حساب اختیاری، مدیریت دستگاه‌ها و Sync چنددستگاهی',
    implementation: 'foundation_ready',
    commercialRole: 'infrastructure_dependent',
    platforms: ['web', 'android'],
    notes: 'کد کلاینت و بک‌اند آماده است؛ API، پیامک، دامنه و میزبانی Production هنوز فعال نشده‌اند.'
  },
  {
    id: 'planning.smart-reschedule',
    title: 'بازچینی هوشمند برنامه',
    purpose: 'بازطراحی برنامه پس از عقب‌افتادن کارها، با حفظ اولویت و زمان آزاد',
    implementation: 'planned',
    commercialRole: 'premium_candidate',
    platforms: ['web', 'android']
  },
  {
    id: 'planning.workload-analysis',
    title: 'تحلیل ظرفیت و بار کاری',
    purpose: 'تشخیص هفته‌های بیش‌ازحد شلوغ و تداخل تعهدات',
    implementation: 'planned',
    commercialRole: 'premium_candidate',
    platforms: ['web', 'android']
  },
  {
    id: 'planning.exam-readiness',
    title: 'برآورد آمادگی امتحان',
    purpose: 'تخمین ریسک نزدیک‌شدن امتحان با توجه به زمان و حجم کار ثبت‌شده',
    implementation: 'planned',
    commercialRole: 'premium_candidate',
    platforms: ['web', 'android']
  },
  {
    id: 'templates.advanced',
    title: 'قالب‌های پیشرفته',
    purpose: 'قالب‌های آماده برای ترم، امتحان و سبک‌های مختلف برنامه‌ریزی',
    implementation: 'planned',
    commercialRole: 'premium_candidate',
    platforms: ['web', 'android']
  },
  {
    id: 'reports.advanced',
    title: 'گزارش‌های پیشرفت',
    purpose: 'گزارش دوره‌ای اجرای کارها، نظم و بار کاری',
    implementation: 'planned',
    commercialRole: 'premium_candidate',
    platforms: ['web', 'android']
  },
  {
    id: 'sales.demo-mode',
    title: 'حالت نمایشی برای معرفی محصول',
    purpose: 'نمایش امکانات با داده نمونه و امکان بازنشانی امن برای ارائه به خریدار',
    implementation: 'planned',
    commercialRole: 'distribution_option',
    platforms: ['web', 'android'],
    notes: 'برای فروش مستقیم می‌تواند تجربه ارائه محصول را بهتر کند؛ هنوز ساخته نشده است.'
  },
  {
    id: 'licensing.manual-activation',
    title: 'فعال‌سازی مجوز مستقیم',
    purpose: 'فعال‌سازی مجوزی که فروشنده مستقیم به مشتری تحویل می‌دهد',
    implementation: 'planned',
    commercialRole: 'distribution_option',
    platforms: ['android'],
    notes: 'هیچ کلید، امضای مجوز یا فرایند پرداخت در اپ پیاده نشده است.'
  },
  {
    id: 'billing.marketplace',
    title: 'پرداخت درون‌برنامه‌ای بازار و مایکت',
    purpose: 'خرید و بازیابی Premium از کانال فروشگاهی',
    implementation: 'planned',
    commercialRole: 'distribution_option',
    platforms: ['android'],
    notes: 'تا انتخاب کانال فروش و بررسی قرارداد/SDK فروشگاه‌ها، ادغام انجام نمی‌شود.'
  }
] as const satisfies readonly ProductFeatureDefinition[]

export type ProductFeatureId = typeof PRODUCT_FEATURE_CATALOG[number]['id']

export function getProductFeature(id: ProductFeatureId) {
  return PRODUCT_FEATURE_CATALOG.find(feature => feature.id === id)
}

export function getProductFeaturesByRole(role: CommercialRole) {
  return PRODUCT_FEATURE_CATALOG.filter(feature => feature.commercialRole === role)
}

export function getProductFeaturesByStatus(status: FeatureImplementationStatus) {
  return PRODUCT_FEATURE_CATALOG.filter(feature => feature.implementation === status)
}
