import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Capacitor } from '@capacitor/core'
import {
  AlertCircle,
  Cloud,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserRound,
  Users,
  X
} from 'lucide-react'
import { days, type ClassEvent, type Deadline, type PlannerData, type Task } from '../types'
import {
  getOrCreateDeviceKey,
  hasCompletedCloudBootstrap,
  markCloudBootstrapComplete,
  mergeData
} from '../storage'
import { NavaNoteApi, NavaNoteApiError, type ApiDevice } from './api'
import {
  createAuthSession,
  navanoteSessionStore,
  SessionStoreError,
  type NavaNoteAuthSession
} from './session-store'
import { PlannerSyncConflictError, resolvePlannerSyncConflict, syncPlannerDataAndPersist, type PlannerSyncConflict } from './sync'
import './account.css'

type Props = {
  data: PlannerData
  onDataChange: (data: PlannerData) => void
  onSessionChange: (active: boolean) => void
  onLegacySyncCredentialsRetired: () => void
  legacySyncConfigured: boolean
  ensureLegacySyncReady: () => Promise<boolean>
  legacySyncBusy: boolean
}

type ApiConfiguration = {
  api: NavaNoteApi | null
  message: string
}

function configureApi(): ApiConfiguration {
  const baseUrl = import.meta.env.VITE_API_BASE_URL?.trim()
  if (!baseUrl) {
    return {
      api: null,
      message: 'سرور حساب کاربری هنوز مستقر نشده است. تا آن زمان، ذخیره‌سازی محلی و اتصال ابری فعلی بدون تغییر فعال می‌مانند.'
    }
  }

  try {
    return { api: new NavaNoteApi(baseUrl), message: '' }
  } catch (error) {
    return {
      api: null,
      message: error instanceof Error ? error.message : 'نشانی سرور NavaNote معتبر نیست.'
    }
  }
}

const API_CONFIGURATION = configureApi()

function errorMessage(error: unknown): string {
  if (error instanceof PlannerSyncConflictError) {
    return 'این مورد روی این دستگاه و فضای ابری تغییر کرده است. نسخه‌ها را مقایسه کن و یکی را نگه دار؛ هیچ‌کدام خودکار حذف نمی‌شوند.'
  }

  if (error instanceof NavaNoteApiError) {
    switch (error.code) {
      case 'otp_rate_limited':
        return `درخواست کد زیاد بوده است. ${error.retryAfterSeconds ? `پس از ${error.retryAfterSeconds} ثانیه دوباره امتحان کن.` : 'کمی بعد دوباره امتحان کن.'}`
      case 'invalid_or_expired_code':
        return 'کد واردشده اشتباه است یا اعتبارش تمام شده است.'
      case 'otp_delivery_failed':
        return 'ارسال پیامک انجام نشد. موجودی و وضعیت قالب پیامک باید بررسی شود.'
      case 'account_unavailable':
        return 'این حساب در حال حاضر قابل ورود نیست.'
      case 'network_error':
      case 'request_timeout':
        return 'ارتباط با سرور برقرار نشد. اینترنت یا دسترسی به سرور را بررسی کن.'
      case 'invalid_session':
        return 'نشست معتبر نیست؛ دوباره با شماره موبایل وارد شو.'
      case 'record_conflict':
        return 'برای یکی از موارد برنامه تعارض هم‌زمان رخ داده است. هیچ داده‌ای به‌صورت خودکار حذف نشد.'
      default:
        return 'عملیات ناموفق بود. کد خطا: ' + error.code
    }
  }

  if (error instanceof SessionStoreError) return error.message
  if (error instanceof Error) return error.message
  return 'خطای پیش‌بینی‌نشده رخ داد.'
}

function maskPhone(phone: string): string {
  if (phone.length < 7) return phone
  return `${phone.slice(0, 4)}••••${phone.slice(-3)}`
}

function clearLegacySyncCredentials(): void {
  try {
    localStorage.removeItem('planner-sync-url')
    localStorage.removeItem('planner-sync-pin')
  } catch {
    // A restricted storage environment must not undo a successful cloud sync.
  }
}

function describeConflictVersion(
  entityType: PlannerSyncConflict['entityType'],
  payload: Task | ClassEvent | Deadline
): string[] {
  const common = [
    `عنوان: ${payload.title}`,
    ...(payload.deleted ? ['این نسخه این مورد را حذف کرده است'] : [])
  ]

  if (entityType === 'task') {
    const task = payload as Task
    return [
      ...common,
      task.done ? 'وضعیت: انجام شده' : 'وضعیت: انجام نشده',
      `اولویت: ${task.priority === 'urgent' ? 'فوری' : task.priority === 'important' ? 'مهم' : 'عادی'}`,
      task.dueDisplay || (task.due ? `موعد: ${task.due} ${task.dueTime || ''}`.trim() : 'بدون موعد')
    ]
  }

  if (entityType === 'class') {
    const item = payload as ClassEvent
    return [
      ...common,
      `روز: ${days[item.day] ?? 'نامشخص'}`,
      `ساعت: ${item.start} تا ${item.end}`,
      item.location ? `مکان: ${item.location}` : 'بدون مکان'
    ]
  }

  const item = payload as Deadline
  return [
    ...common,
    `نوع: ${item.kind === 'exam' ? 'امتحان' : item.kind === 'deadline' ? 'ددلاین' : 'رویداد'}`,
    `تاریخ: ${item.date}`,
    item.time ? `ساعت: ${item.time}` : 'بدون ساعت مشخص'
  ]
}

function isAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

function supportsWebCookieSessions(): boolean {
  return Boolean(
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  )
}

function canRestoreWebCookieSession(): boolean {
  const configuredOrigin = import.meta.env.VITE_WEB_SESSION_COOKIE_ORIGIN?.trim()
  return Boolean(
    !isAndroid() &&
    supportsWebCookieSessions() &&
    configuredOrigin &&
    typeof window !== 'undefined' &&
    window.location.origin === configuredOrigin
  )
}

/**
 * A cached access token can still be revoked server-side before its expiry.
 * Validate it once when restoring the UI; on 401, rotate the refresh token and
 * verify the replacement. Network failures preserve the offline local account.
 */
async function getValidatedAccessToken(api: NavaNoteApi): Promise<string> {
  let token = await navanoteSessionStore.getFreshAccessToken(api)

  try {
    await api.me(token)
    return token
  } catch (error) {
    if (!(error instanceof NavaNoteApiError) || error.status !== 401) throw error
  }

  token = await navanoteSessionStore.getFreshAccessToken(api, 0, true)

  try {
    await api.me(token)
    return token
  } catch (error) {
    if (error instanceof NavaNoteApiError && error.status === 401) {
      await navanoteSessionStore.clear()
      throw new SessionStoreError('نشست حساب در سرور باطل شده است؛ دوباره با شماره موبایل وارد شو.')
    }
    throw error
  }
}

export default function CloudAccountPanel({
  data,
  onDataChange,
  onSessionChange,
  onLegacySyncCredentialsRetired,
  legacySyncConfigured,
  ensureLegacySyncReady,
  legacySyncBusy
}: Props) {
  const [session, setSession] = useState<NavaNoteAuthSession | null>(null)
  const [bootstrapComplete, setBootstrapComplete] = useState(false)
  const [bootstrapReady, setBootstrapReady] = useState(false)
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
  const [otpRequested, setOtpRequested] = useState(false)
  const [busy, setBusy] = useState(false)
  const [syncBusy, setSyncBusy] = useState(false)
  const [accountMessage, setAccountMessage] = useState('')
  const [syncMessage, setSyncMessage] = useState('')
  const [syncConflict, setSyncConflict] = useState<PlannerSyncConflict | null>(null)
  const [legacySyncBlocked, setLegacySyncBlocked] = useState(false)
  const [devices, setDevices] = useState<ApiDevice[]>([])
  const [devicesBusy, setDevicesBusy] = useState(false)
  const syncInFlight = useRef(false)
  const autoBootstrapAttemptedFor = useRef<string | null>(null)
  const legacySyncVerifiedFor = useRef<string | null>(null)
  const dataRef = useRef(data)
  dataRef.current = data
  const api = API_CONFIGURATION.api

  const publishSession = useCallback((next: NavaNoteAuthSession | null) => {
    setSession(next)
  }, [])

  useEffect(() => {
    let active = true

    async function restoreSession() {
      // Do not suspend the legacy sync until the saved account and its local
      // initial-migration marker have both been checked.
      if (!api) {
        if (active) {
          publishSession(null)
          setBootstrapComplete(false)
          setBootstrapReady(true)
          onSessionChange(false)
        }
        return
      }

      try {
        const stored = await navanoteSessionStore.load()
        if (!active) return

        if (!stored) {
          if (canRestoreWebCookieSession()) {
            try {
              // The browser refresh credential is an HttpOnly cookie. It is
              // never returned to JavaScript or persisted in browser storage.
              const refreshed = await api.refresh()
              if (refreshed.refreshMode !== 'cookie') {
                throw new SessionStoreError('پاسخ بازیابی امن مرورگر معتبر نیست.')
              }
              const profile = await api.me(refreshed.accessToken)
              const restored = createAuthSession({
                ok: true,
                tokenType: 'Bearer',
                refreshMode: 'cookie',
                accessToken: refreshed.accessToken,
                accessExpiresInSeconds: refreshed.accessExpiresInSeconds,
                refreshExpiresInSeconds: refreshed.refreshExpiresInSeconds,
                user: profile.user,
                device: profile.device
              })
              await navanoteSessionStore.save(restored)
              if (!active) return
              const completed = await hasCompletedCloudBootstrap(restored.user.id)
              if (!active) return
              publishSession(restored)
              setBootstrapComplete(completed)
              setBootstrapReady(true)
              onSessionChange(completed)
              setAccountMessage('ورود امن مرورگر بازیابی شد.')
              return
            } catch (error) {
              if (!active) return
              // No cookie is normal on a new browser or after logout. Surface
              // only network/server failures; an expired cookie is a signed-out state.
              if (!(error instanceof NavaNoteApiError && error.status === 401)) {
                setAccountMessage(errorMessage(error))
              }
            }
          }

          publishSession(null)
          setBootstrapComplete(false)
          setBootstrapReady(true)
          onSessionChange(false)
          return
        }

        const completed = await hasCompletedCloudBootstrap(stored.user.id)
        if (!active) return

        publishSession(stored)
        setBootstrapComplete(completed)
        setBootstrapReady(true)
        onSessionChange(completed)

        try {
          await getValidatedAccessToken(api)
          const latest = await navanoteSessionStore.load()
          if (active) publishSession(latest)
        } catch (error) {
          const latest = await navanoteSessionStore.load().catch(() => null)
          if (active && !latest) {
            publishSession(null)
            setBootstrapComplete(false)
            onSessionChange(false)
            setAccountMessage(errorMessage(error))
          } else if (active) {
            publishSession(latest)
            setAccountMessage('حساب روی دستگاه ذخیره است، اما بررسی آنلاین نشست انجام نشد. برای همگام‌سازی اتصال اینترنت را بررسی کن.')
          }
        }
      } catch (error) {
        if (active) {
          setBootstrapReady(true)
          setBootstrapComplete(false)
          onSessionChange(false)
          setAccountMessage(errorMessage(error))
        }
      }
    }

    void restoreSession()
    return () => { active = false }
  }, [api, onSessionChange, publishSession])

  async function sendOtpRequest() {
    if (!api || busy) return

    setBusy(true)
    setAccountMessage('')
    try {
      await api.requestOtp(phone.trim())
      setOtpRequested(true)
      setOtp('')
      setAccountMessage('کد ورود ارسال شد. کد را فقط در همین برنامه وارد کن.')
    } catch (error) {
      setAccountMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function requestOtp(event: FormEvent) {
    event.preventDefault()
    await sendOtpRequest()
  }

  async function verifyOtp(event: FormEvent) {
    event.preventDefault()
    if (!api || busy) return

    setBusy(true)
    setAccountMessage('')
    try {
      const deviceKey = await getOrCreateDeviceKey()
      const platform = isAndroid() ? 'android' : 'web'
      const login = await api.verifyOtp({
        phone: phone.trim(),
        code: otp.trim(),
        deviceKey,
        platform,
        displayName: isAndroid() ? 'گوشی NavaNote' : 'مرورگر NavaNote',
        cookieSession: supportsWebCookieSessions()
      })

      const nextSession = createAuthSession(login)
      try {
        await navanoteSessionStore.save(nextSession)
      } catch (storageError) {
        await api.logout(login.refreshToken).catch(() => undefined)
        throw storageError
      }

      const saved = await navanoteSessionStore.load()
      const completed = await hasCompletedCloudBootstrap(login.user.id)
      publishSession(saved)
      setBootstrapComplete(completed)
      setBootstrapReady(true)
      onSessionChange(completed)
      setOtpRequested(false)
      setOtp('')
      setAccountMessage(
        completed
          ? 'ورود با موفقیت انجام شد. همگام‌سازی خودکار حساب فعال است.'
          : 'ورود انجام شد. اطلاعات این دستگاه به‌صورت خودکار با حساب NavaNote همگام می‌شود.'
      )
    } catch (error) {
      setAccountMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function getAccessToken(): Promise<string> {
    if (!api) throw new Error('سرور NavaNote هنوز پیکربندی نشده است.')
    try {
      const token = await getValidatedAccessToken(api)
      publishSession(await navanoteSessionStore.load())
      return token
    } catch (error) {
      const latest = await navanoteSessionStore.load().catch(() => null)
      if (!latest) {
        publishSession(null)
        setBootstrapComplete(false)
        setBootstrapReady(true)
        onSessionChange(false)
      }
      throw error
    }
  }

  async function loadDevices() {
    if (!api || !session || devicesBusy) return
    setDevicesBusy(true)
    try {
      const token = await getAccessToken()
      const result = await api.devices(token)
      setDevices(result.devices)
      setAccountMessage('فهرست دستگاه‌های فعال به‌روز شد.')
    } catch (error) {
      setAccountMessage(errorMessage(error))
    } finally {
      setDevicesBusy(false)
    }
  }

  async function revokeDevice(device: ApiDevice) {
    if (!api || !session || device.current || busy) return
    const approved = window.confirm(`دسترسی دستگاه «${device.displayName || device.platform}» لغو شود؟`)
    if (!approved) return

    setBusy(true)
    try {
      const token = await getAccessToken()
      await api.revokeDevice(token, device.id)
      setDevices(current => current.filter(item => item.id !== device.id))
      setAccountMessage('دسترسی دستگاه لغو شد.')
    } catch (error) {
      setAccountMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function continueWithLocalDataOnly() {
    if (!session?.user.id || syncBusy || !legacySyncBlocked) return
    const approved = window.confirm(
      'اتصال فضای ابری قبلی موفق نشد. با ادامه، فقط اطلاعات ذخیره‌شده روی همین دستگاه به NavaNote منتقل می‌شود؛ تغییراتی که فقط در Google Sheets قدیمی مانده‌اند منتقل نخواهند شد. پس از انتقال موفق، لینک و PIN قدیمی این دستگاه پاک می‌شود. ادامه می‌دهی؟'
    )
    if (!approved) return

    legacySyncVerifiedFor.current = session.user.id
    setLegacySyncBlocked(false)
    setSyncMessage('انتقال با اطلاعات همین دستگاه انتخاب شد؛ در حال انتقال به حساب NavaNote…')
    void syncNow()
  }

  const syncNow = useCallback(async () => {
    if (!api || !session?.user.id || syncInFlight.current) return
    const initialBootstrap = !bootstrapComplete
    let bootstrapMarked = false
    let legacySyncBlockedThisRun = false
    syncInFlight.current = true
    setSyncBusy(true)
    if (initialBootstrap) setLegacySyncBlocked(false)
    setSyncMessage(initialBootstrap
      ? (legacySyncConfigured && legacySyncVerifiedFor.current !== session.user.id
          ? 'در حال بررسی و دریافت آخرین اطلاعات فضای ابری قبلی…'
          : 'در حال انتقال خودکار اطلاعات این دستگاه به حساب NavaNote…')
      : 'در حال همگام‌سازی با فضای ابری NavaNote…')

    try {
      // If this installation previously used Sheets, reconcile it first.
      // A failed legacy sync must never be mistaken for a completed migration.
      if (
        initialBootstrap &&
        legacySyncVerifiedFor.current !== session.user.id
      ) {
        const legacyReady = await ensureLegacySyncReady()
        if (!legacyReady) {
          legacySyncBlockedThisRun = true
          throw new Error(
            'همگام‌سازی فضای ابری قبلی کامل نشد؛ اطلاعات این دستگاه هنوز به حساب جدید منتقل نشده است. اتصال قبلی را بررسی و دوباره تلاش کن، یا با تأیید صریح فقط از اطلاعات همین دستگاه استفاده کن.'
          )
        }
        legacySyncVerifiedFor.current = session.user.id
      }

      if (initialBootstrap) onSessionChange(true)

      let token = await navanoteSessionStore.getFreshAccessToken(api)
      let latestSession = await navanoteSessionStore.load()
      if (!latestSession || latestSession.user.id !== session.user.id) {
        throw new SessionStoreError('نشست حساب در این فاصله تغییر کرده است؛ دوباره وارد شو.')
      }

      let result
      try {
        result = await syncPlannerDataAndPersist(
          api,
          latestSession.user.id,
          token,
          dataRef.current,
          () => dataRef.current,
          mergedData => {
            dataRef.current = mergedData
            onDataChange(mergedData)
          }
        )
      } catch (error) {
        // A token can be revoked between refresh and a protected Sync request.
        // Rotate once and replay the idempotent local batch safely.
        if (!(error instanceof NavaNoteApiError) || error.status !== 401) throw error

        token = await navanoteSessionStore.getFreshAccessToken(api, 0, true)
        latestSession = await navanoteSessionStore.load()
        if (!latestSession || latestSession.user.id !== session.user.id) {
          throw new SessionStoreError('نشست حساب در این فاصله تغییر کرده است؛ دوباره وارد شو.')
        }

        result = await syncPlannerDataAndPersist(
          api,
          latestSession.user.id,
          token,
          dataRef.current,
          () => dataRef.current,
          mergedData => {
            dataRef.current = mergedData
            onDataChange(mergedData)
          }
        )
      }

      // Preserve local edits made while the network request was in flight.
      const latestLocalData = dataRef.current
      const finalData = mergeData(latestLocalData, result.data)
      if (JSON.stringify(finalData) !== JSON.stringify(latestLocalData)) {
        onDataChange(finalData)
      }

      if (!bootstrapComplete) {
        await markCloudBootstrapComplete(latestSession.user.id)
        bootstrapMarked = true
        setBootstrapComplete(true)
        onSessionChange(true)
        setAccountMessage('انتقال اولیه این دستگاه کامل شد؛ همگام‌سازی خودکار NavaNote فعال شد.')
      }

      // Once the first-party account sync is confirmed, the retired Sheets
      // endpoint and PIN are no longer needed on this installation.
      clearLegacySyncCredentials()
      onLegacySyncCredentialsRetired()
      publishSession(await navanoteSessionStore.load())
      setSyncMessage(
        `همگام‌سازی انجام شد؛ ${result.sent} تغییر ارسال و ${result.received} تغییر از دستگاه‌های دیگر دریافت شد.`
      )
    } catch (error) {
      if (legacySyncBlockedThisRun) setLegacySyncBlocked(true)
      if (error instanceof PlannerSyncConflictError) {
        setSyncConflict(error.conflict)
        // Keep the legacy sync paused while the user reviews both versions.
        if (initialBootstrap && !bootstrapMarked) onSessionChange(true)
      } else if (initialBootstrap && !bootstrapMarked) {
        onSessionChange(false)
      }
      setSyncMessage(errorMessage(error))
      const latest = await navanoteSessionStore.load().catch(() => null)
      publishSession(latest)
      if (!latest) {
        setBootstrapComplete(false)
        setBootstrapReady(true)
        onSessionChange(false)
      }
    } finally {
      syncInFlight.current = false
      setSyncBusy(false)
    }
  }, [api, bootstrapComplete, session?.user.id, onDataChange, onSessionChange, onLegacySyncCredentialsRetired, ensureLegacySyncReady, legacySyncConfigured, publishSession])

  async function chooseConflictVersion(choice: 'keep_local' | 'keep_cloud') {
    if (!api || !session || !syncConflict || syncInFlight.current) return

    const currentConflict = syncConflict
    const userId = session.user.id
    syncInFlight.current = true
    setSyncBusy(true)
    setSyncMessage(choice === 'keep_local'
      ? 'در حال ثبت نسخه این دستگاه در فضای ابری…'
      : 'در حال جایگزینی نسخه این دستگاه با نسخه ابری…')

    let continueSync = false
    try {
      const token = await getAccessToken()
      const nextData = await resolvePlannerSyncConflict(
        api,
        userId,
        token,
        currentConflict,
        choice,
        () => dataRef.current,
        nextData => {
          dataRef.current = nextData
          onDataChange(nextData)
        }
      )
      setSyncConflict(null)
      setSyncMessage('تعارض حل شد؛ در حال تکمیل همگام‌سازی…')
      continueSync = true
    } catch (error) {
      if (error instanceof PlannerSyncConflictError) {
        setSyncConflict(error.conflict)
        onSessionChange(true)
      }
      setSyncMessage(errorMessage(error))
    } finally {
      syncInFlight.current = false
      setSyncBusy(false)
    }

    if (continueSync) void syncNow()
  }

  // First-time account bootstrap is automatic. Wait until any legacy sync
  // already running on this installation has finished before taking over.
  // A failed attempt is not looped; the user gets one simple retry action.
  useEffect(() => {
    const userId = session?.user.id
    if (
      !api ||
      !userId ||
      !bootstrapReady ||
      bootstrapComplete ||
      legacySyncBusy ||
      syncBusy ||
      autoBootstrapAttemptedFor.current === userId
    ) return

    const timer = window.setTimeout(() => {
      if (syncInFlight.current || autoBootstrapAttemptedFor.current === userId) return
      autoBootstrapAttemptedFor.current = userId
      void syncNow()
    }, 1500)

    return () => window.clearTimeout(timer)
  }, [
    api,
    session?.user.id,
    bootstrapReady,
    bootstrapComplete,
    legacySyncBusy,
    syncBusy,
    syncNow
  ])

  // First sync after login/restore, then periodically while the app is visible.
  useEffect(() => {
    if (!api || !session?.user.id || !bootstrapComplete) return

    const initial = window.setTimeout(() => { void syncNow() }, 1200)
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void syncNow()
    }, 60_000)

    const onResume = () => {
      if (document.visibilityState === 'visible') void syncNow()
    }
    window.addEventListener('focus', onResume)
    document.addEventListener('visibilitychange', onResume)

    return () => {
      window.clearTimeout(initial)
      window.clearInterval(interval)
      window.removeEventListener('focus', onResume)
      document.removeEventListener('visibilitychange', onResume)
    }
  }, [api, bootstrapComplete, session?.user.id, syncNow])

  // Debounce local edits. A sync result is merged with the latest in-memory data,
  // so edits made while the request was in flight are not overwritten.
  useEffect(() => {
    if (!api || !session?.user.id || !bootstrapComplete) return
    const timer = window.setTimeout(() => { void syncNow() }, 1600)
    return () => window.clearTimeout(timer)
  }, [api, bootstrapComplete, session?.user.id, data, syncNow])

  async function logout() {
    if (busy) return
    setBusy(true)
    setAccountMessage('')
    try {
      const stored = await navanoteSessionStore.load()
      if (stored && api) {
        await api.logout(stored.refreshMode === 'cookie' ? undefined : stored.refreshToken).catch(() => undefined)
      }
      await navanoteSessionStore.clear()
      autoBootstrapAttemptedFor.current = null
      legacySyncVerifiedFor.current = null
      publishSession(null)
      setBootstrapComplete(false)
      setBootstrapReady(true)
      onSessionChange(false)
      setDevices([])
      setSyncMessage('')
      setOtpRequested(false)
      setOtp('')
      setAccountMessage('از حساب این دستگاه خارج شدی. اطلاعات محلی NavaNote حذف نشده‌اند.')
    } catch (error) {
      setAccountMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function logoutAll() {
    if (!api || !session || busy) return
    const approved = window.confirm('تمام دستگاه‌های متصل به این حساب از حساب خارج شوند؟')
    if (!approved) return

    setBusy(true)
    try {
      const token = await getAccessToken()
      await api.logoutAll(token)
      await navanoteSessionStore.clear()
      autoBootstrapAttemptedFor.current = null
      legacySyncVerifiedFor.current = null
      publishSession(null)
      setBootstrapComplete(false)
      setBootstrapReady(true)
      onSessionChange(false)
      setDevices([])
      setAccountMessage('همه نشست‌های حساب باطل شدند.')
    } catch (error) {
      setAccountMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="panel account-panel">
      <div className="settings-title">
        <Cloud size={21}/>
        <div>
          <h2>حساب NavaNote و همگام‌سازی ابری</h2>
          <p>{bootstrapComplete ? 'تغییرات به‌صورت خودکار همگام می‌شوند.' : 'ورود حساب و انتقال اولیه اطلاعات روی دستگاه.'}</p>
        </div>
      </div>

      {!api && (
        <div className="notice account-notice">
          <AlertCircle size={17}/>
          <span>{API_CONFIGURATION.message} نشانی API پس از استقرار سرور از طریق تنظیمات انتشار برنامه اضافه می‌شود؛ هیچ آدرس آزمایشی یا سرویس موقتی در کد ثابت نشده است.</span>
        </div>
      )}

      {session ? (
        <>
          <div className="account-summary">
            <div className="account-avatar"><UserRound size={21}/></div>
            <div className="account-identity">
              <b>{maskPhone(session.user.phone)}</b>
              <small>{bootstrapComplete ? 'حساب فعال و Sync خودکار روشن است' : 'حساب فعال؛ انتقال اولیه انجام نشده'}</small>
            </div>
            <span className={`account-online ${bootstrapComplete ? 'cloud-sync-on' : 'cloud-sync-pending'}`}><i/> {bootstrapComplete ? 'Sync فعال' : 'انتقال در انتظار'}</span>
          </div>

          <div className="account-security-note">
            <ShieldCheck size={17}/>
            <span>
              {isAndroid()
                ? 'نشست این دستگاه با AES-GCM رمزگذاری شده و کلید آن در Android Keystore نگهداری می‌شود.'
                : session.refreshMode === 'cookie'
                ? 'نشست وب با کوکی HttpOnly و SameSite=Strict مدیریت می‌شود؛ توکن تمدید در JavaScript یا فضای ذخیره‌سازی مرورگر قابل خواندن نیست.'
                : 'نشست وب این مبدأ در حافظه می‌ماند. تا زمان فعال‌شدن دامنه هم‌سایت، با تازه‌سازی صفحه باید دوباره کد ورود بگیری؛ توکن در localStorage ذخیره نمی‌شود.'}
            </span>
          </div>

          {!bootstrapReady ? (
            <div className="account-bootstrap account-bootstrap-loading" role="status">
              <RefreshCw size={17} className="spin"/>
              <span>در حال بررسی وضعیت انتقال این دستگاه…</span>
            </div>
          ) : !bootstrapComplete ? (
            <div className="account-bootstrap account-bootstrap-loading" role="status" aria-live="polite">
              {syncConflict ? (
                <>
                  <AlertCircle size={18}/>
                  <span>برای ادامه، یکی از دو نسخه نمایش‌داده‌شده را انتخاب کن.</span>
                </>
              ) : syncBusy || legacySyncBusy || !syncMessage ? (
                <>
                  <RefreshCw size={18} className="spin"/>
                  <span>
                    {legacySyncBusy
                      ? 'در حال تکمیل ذخیره‌سازی قبلی این دستگاه…'
                      : syncBusy
                        ? 'در حال همگام‌سازی خودکار اطلاعات با حساب NavaNote…'
                        : 'در حال آماده‌سازی همگام‌سازی خودکار…'}
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle size={18}/>
                  <span>{syncMessage}</span>
                  <button type="button" className="btn-primary" onClick={() => { autoBootstrapAttemptedFor.current = session?.user.id ?? null; void syncNow() }} disabled={!api}>
                    <RefreshCw size={15}/> تلاش دوباره
                  </button>
                  {legacySyncBlocked && legacySyncConfigured && (
                    <button type="button" className="btn-secondary" onClick={() => void continueWithLocalDataOnly()} disabled={syncBusy}>
                      ادامه فقط با اطلاعات همین دستگاه
                    </button>
                  )}
                </>
              )}
              <button type="button" className="btn-secondary" onClick={logout} disabled={busy}>
                <LogOut size={15}/> خروج از حساب
              </button>
            </div>
          ) : (
            <div className="account-sync-actions">
              <button type="button" className="btn-primary" onClick={syncNow} disabled={syncBusy || !api}>
                <RefreshCw size={16} className={syncBusy ? 'spin' : ''}/>
                {syncBusy ? 'در حال همگام‌سازی…' : 'همگام‌سازی با حساب NavaNote'}
              </button>
              <button type="button" className="btn-secondary" onClick={loadDevices} disabled={devicesBusy || !api}>
                <Users size={16}/>
                {devicesBusy ? 'در حال دریافت…' : 'مدیریت دستگاه‌ها'}
              </button>
              <button type="button" className="btn-secondary account-logout" onClick={logout} disabled={busy}>
                <LogOut size={16}/> خروج از این دستگاه
              </button>
            </div>
          )}

          {syncConflict && (
            <div className="account-bootstrap" role="region" aria-label="حل تعارض همگام‌سازی">
              <div className="account-bootstrap-title">
                <AlertCircle size={19}/>
                <div>
                  <b>این مورد در دو دستگاه تغییر کرده است</b>
                  <small>{syncConflict.localPayload.title} · نسخه مورد اختلاف را انتخاب کن.</small>
                </div>
              </div>
              <div className="account-conflict-versions">
                <div className="account-conflict-version">
                  <b>نسخه این دستگاه</b>
                  {describeConflictVersion(syncConflict.entityType, syncConflict.localPayload).map(line => <small key={line}>{line}</small>)}
                </div>
                <div className="account-conflict-version">
                  <b>نسخه فضای ابری</b>
                  {describeConflictVersion(syncConflict.entityType, syncConflict.remotePayload).map(line => <small key={line}>{line}</small>)}
                </div>
              </div>
              <div className="account-bootstrap-actions">
                <button type="button" className="btn-primary" onClick={() => void chooseConflictVersion('keep_local')} disabled={syncBusy}>
                  نگه‌داشتن نسخه این دستگاه
                </button>
                <button type="button" className="btn-secondary" onClick={() => void chooseConflictVersion('keep_cloud')} disabled={syncBusy}>
                  استفاده از نسخه ابری
                </button>
              </div>
            </div>
          )}

          {syncMessage && <div className="sync-status account-result" role="status" aria-live="polite">{syncMessage}</div>}

          {devices.length > 0 && (
            <div className="account-devices">
              <div className="account-devices-heading">
                <b>دستگاه‌های فعال</b>
                {bootstrapComplete && <button type="button" className="text-link" onClick={logoutAll} disabled={busy}>خروج از همه دستگاه‌ها</button>}
              </div>
              {devices.map(device => (
                <div className="account-device" key={device.id}>
                  <Smartphone size={17}/>
                  <div>
                    <b>{device.displayName || (device.platform === 'android' ? 'گوشی اندروید' : 'مرورگر وب')}</b>
                    <small>{device.current ? 'این دستگاه' : 'دستگاه دیگر'} · {device.platform === 'android' ? 'Android' : 'Web'}</small>
                  </div>
                  {device.current
                    ? <span className="device-current">فعلی</span>
                    : <button type="button" className="device-revoke" onClick={() => revokeDevice(device)} disabled={busy}>لغو دسترسی</button>}
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <form className="account-login" onSubmit={otpRequested ? verifyOtp : requestOtp}>
          <div className="account-login-heading">
            <b>{otpRequested ? 'تأیید شماره موبایل' : 'ورود یا ساخت حساب جدید'}</b>
            <small>{otpRequested ? 'کد یک‌بارمصرف پیامک‌شده را وارد کن.' : 'حساب با شماره موبایل ساخته می‌شود؛ رمز عبور لازم نیست.'}</small>
          </div>

          <label className="field-label" htmlFor="navanote-account-phone">شماره موبایل</label>
          <input
            id="navanote-account-phone"
            className="field"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            value={phone}
            onChange={event => setPhone(event.target.value)}
            placeholder="۰۹۱۲۱۲۳۴۵۶۷"
            disabled={otpRequested || busy || !api}
            required
          />

          {otpRequested && (
            <>
              <label className="field-label" htmlFor="navanote-account-otp">کد یک‌بارمصرف</label>
              <input
                id="navanote-account-otp"
                className="field account-otp-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                dir="ltr"
                maxLength={6}
                pattern="[0-9۰-۹٠-٩]{6}"
                value={otp}
                onChange={event => setOtp(event.target.value)}
                placeholder="••••••"
                required
                disabled={busy || !api}
                autoFocus
              />
              <button type="button" className="account-change-phone" onClick={() => { setOtpRequested(false); setOtp(''); setAccountMessage('') }} disabled={busy}>
                <X size={13}/> تغییر شماره
              </button>
            </>
          )}

          <div className="button-row account-form-actions">
            <button type="submit" className="btn-primary" disabled={!api || busy || (otpRequested && otp.trim().length !== 6)}>
              {busy
                ? 'در حال بررسی…'
                : otpRequested
                  ? 'تأیید و ورود به حساب'
                  : 'دریافت کد ورود'}
            </button>
            {otpRequested && (
              <button type="button" className="btn-secondary" onClick={() => void sendOtpRequest()} disabled={busy}>
                ارسال دوباره کد
              </button>
            )}
          </div>
        </form>
      )}

      {accountMessage && <div className="sync-status account-result" role="status" aria-live="polite">{accountMessage}</div>}
    </div>
  )
}
