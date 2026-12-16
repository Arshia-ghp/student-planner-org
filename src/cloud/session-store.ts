import { Capacitor, registerPlugin } from '@capacitor/core'
import { NavaNoteApiError } from './api'
import type { LoginSession, NavaNoteApi, RefreshedSession } from './api'

const SESSION_SCHEMA_VERSION = 1

export type NavaNoteAuthSession = {
  schemaVersion: 1
  tokenType: 'Bearer'
  accessToken: string
  refreshToken: string
  refreshMode: 'body' | 'cookie'
  accessExpiresAt: number
  refreshExpiresAt: number
  user: {
    id: string
    phone: string
  }
  device: {
    id: string
    displayName: string | null
    platform: 'web' | 'android'
  }
  savedAt: number
}

type NativeSecureSessionPlugin = {
  getSession(): Promise<{ value: string | null }>
  setSession(options: { value: string }): Promise<void>
  clearSession(): Promise<void>
}

const NativeSecureSession = registerPlugin<NativeSecureSessionPlugin>(
  'NavaNoteSecureSession'
)

// Browser access-session metadata lives only in JS memory. Long-lived refresh
// credentials use an HttpOnly cookie on an explicitly trusted same-site origin;
// no credential is written to localStorage, sessionStorage, IndexedDB or backups.
let browserMemorySession: NavaNoteAuthSession | null = null

export class SessionStoreError extends Error {
  constructor(message = 'ذخیره امن نشست در دسترس نیست.') {
    super(message)
    this.name = 'SessionStoreError'
  }
}

function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

function isValidSession(value: unknown): value is NavaNoteAuthSession {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  const user = record.user as Record<string, unknown> | null
  const device = record.device as Record<string, unknown> | null

  return record.schemaVersion === SESSION_SCHEMA_VERSION &&
    record.tokenType === 'Bearer' &&
    typeof record.accessToken === 'string' &&
    record.accessToken.length >= 20 &&
    typeof record.refreshToken === 'string' &&
    (
      /^[A-Za-z0-9_-]{40,64}$/.test(record.refreshToken) ||
      (device?.platform === 'web' && record.refreshMode === 'cookie' && record.refreshToken === '')
    ) &&
    (record.refreshMode === 'body' || record.refreshMode === 'cookie') &&
    typeof record.accessExpiresAt === 'number' &&
    Number.isFinite(record.accessExpiresAt) &&
    typeof record.refreshExpiresAt === 'number' &&
    Number.isFinite(record.refreshExpiresAt) &&
    typeof record.savedAt === 'number' &&
    Number.isFinite(record.savedAt) &&
    !!user &&
    typeof user.id === 'string' &&
    typeof user.phone === 'string' &&
    !!device &&
    typeof device.id === 'string' &&
    (device.platform === 'web' || device.platform === 'android') &&
    (device.displayName === null || typeof device.displayName === 'string')
}

function parseStoredSession(value: string): NavaNoteAuthSession {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new SessionStoreError('اطلاعات نشست ذخیره‌شده قابل خواندن نیست؛ برای امنیت، دوباره وارد حساب شو.')
  }

  if (!isValidSession(parsed)) {
    throw new SessionStoreError('ساختار نشست ذخیره‌شده معتبر نیست؛ دوباره وارد حساب شو.')
  }

  return parsed
}

export function createAuthSession(
  login: LoginSession,
  now = Date.now()
): NavaNoteAuthSession {
  const session: NavaNoteAuthSession = {
    schemaVersion: 1,
    tokenType: 'Bearer',
    accessToken: login.accessToken,
    refreshToken: login.refreshToken ?? '',
    refreshMode: login.refreshMode ?? 'body',
    accessExpiresAt: now + login.accessExpiresInSeconds * 1000,
    refreshExpiresAt: now + login.refreshExpiresInSeconds * 1000,
    user: login.user,
    device: login.device,
    savedAt: now
  }

  if (!isValidSession(session)) {
    throw new SessionStoreError('پاسخ ورود سرور کامل یا معتبر نیست.')
  }
  return session
}

function applyRefresh(
  current: NavaNoteAuthSession,
  refreshed: RefreshedSession,
  now = Date.now()
): NavaNoteAuthSession {
  const next: NavaNoteAuthSession = {
    ...current,
    tokenType: 'Bearer',
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken ?? current.refreshToken,
    refreshMode: refreshed.refreshMode ?? current.refreshMode,
    accessExpiresAt: now + refreshed.accessExpiresInSeconds * 1000,
    refreshExpiresAt: now + refreshed.refreshExpiresInSeconds * 1000,
    savedAt: now
  }

  if (!isValidSession(next)) {
    throw new SessionStoreError('پاسخ تمدید نشست معتبر نیست.')
  }
  return next
}

export class NavaNoteSessionStore {
  readonly mode = isAndroidNative()
    ? 'android-keystore' as const
    : 'memory-only' as const

  private mutationQueue: Promise<void> = Promise.resolve()
  private refreshInFlight: Promise<string> | null = null

  private enqueueMutation<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(operation, operation)
    this.mutationQueue = next.then(() => undefined, () => undefined)
    return next
  }

  private async loadUnlocked(): Promise<NavaNoteAuthSession | null> {
    if (!isAndroidNative()) return browserMemorySession

    try {
      const result = await NativeSecureSession.getSession()
      if (!result.value) return null
      return parseStoredSession(result.value)
    } catch (error) {
      if (error instanceof SessionStoreError) throw error
      throw new SessionStoreError('خواندن نشست از Android Keystore ناموفق بود.')
    }
  }

  private async saveUnlocked(session: NavaNoteAuthSession): Promise<void> {
    if (!isValidSession(session)) {
      throw new SessionStoreError('اطلاعات نشست برای ذخیره‌سازی معتبر نیست.')
    }

    if (!isAndroidNative()) {
      browserMemorySession = session
      return
    }

    try {
      // The native implementation encrypts this single session object with
      // AES-GCM; its AES key is generated and retained by Android Keystore.
      await NativeSecureSession.setSession({
        value: JSON.stringify(session)
      })
    } catch {
      // Never downgrade to localStorage or IndexedDB when native storage fails.
      throw new SessionStoreError('ذخیره نشست در Android Keystore ناموفق بود؛ ورود کامل نشد.')
    }
  }

  private async clearUnlocked(): Promise<void> {
    if (!isAndroidNative()) {
      browserMemorySession = null
      return
    }

    try {
      await NativeSecureSession.clearSession()
    } catch {
      throw new SessionStoreError('پاک‌کردن امن نشست از دستگاه ناموفق بود.')
    }
  }

  async load(): Promise<NavaNoteAuthSession | null> {
    return this.loadUnlocked()
  }

  async save(session: NavaNoteAuthSession): Promise<void> {
    await this.enqueueMutation(() => this.saveUnlocked(session))
  }

  async clear(): Promise<void> {
    await this.enqueueMutation(() => this.clearUnlocked())
  }

  async updateAfterRefresh(
    expectedRefreshToken: string,
    refreshed: RefreshedSession,
    now = Date.now()
  ): Promise<NavaNoteAuthSession> {
    return this.enqueueMutation(async () => {
      const current = await this.loadUnlocked()
      if (!current || current.refreshToken !== expectedRefreshToken) {
        throw new SessionStoreError('نشست در این فاصله تغییر کرده یا از دستگاه خارج شده است.')
      }

      const next = applyRefresh(current, refreshed, now)
      await this.saveUnlocked(next)
      return next
    })
  }

  private async clearIfCurrent(refreshToken: string): Promise<void> {
    await this.enqueueMutation(async () => {
      const current = await this.loadUnlocked()
      if (current?.refreshToken === refreshToken) {
        await this.clearUnlocked()
      }
    })
  }

  async getFreshAccessToken(
    api: NavaNoteApi,
    refreshSkewMs = 60_000,
    forceRefresh = false
  ): Promise<string> {
    // Refresh tokens are one-time rotating credentials. A single-flight guard
    // prevents concurrent API calls from replaying the same old refresh token.
    if (this.refreshInFlight) return this.refreshInFlight

    const operation = (async () => {
      const current = await this.load()
      const lockManager = typeof navigator !== 'undefined' ? navigator.locks : undefined
      if (current?.refreshMode === 'cookie' && lockManager) {
        return lockManager.request('navanote-web-session-refresh', async () => {
          const latest = await this.load()
          if (!latest) {
            throw new SessionStoreError('برای ادامه ابتدا وارد حساب NavaNote شو.')
          }
          // Another tab may have refreshed the shared HttpOnly cookie while
          // this tab was waiting. Reuse its still-valid in-memory access token.
          if (!forceRefresh && latest.accessExpiresAt > Date.now() + refreshSkewMs) {
            return latest.accessToken
          }
          return this.refreshIfNeeded(api, refreshSkewMs, forceRefresh)
        })
      }
      return this.refreshIfNeeded(api, refreshSkewMs, forceRefresh)
    })()
    this.refreshInFlight = operation

    try {
      return await operation
    } finally {
      if (this.refreshInFlight === operation) {
        this.refreshInFlight = null
      }
    }
  }

  private async refreshIfNeeded(
    api: NavaNoteApi,
    refreshSkewMs: number,
    forceRefresh: boolean
  ): Promise<string> {
    const current = await this.load()
    if (!current) {
      throw new SessionStoreError('برای ادامه ابتدا وارد حساب NavaNote شو.')
    }

    if (!forceRefresh && current.accessExpiresAt > Date.now() + refreshSkewMs) {
      return current.accessToken
    }

    if (current.refreshExpiresAt <= Date.now()) {
      await this.clearIfCurrent(current.refreshToken)
      throw new SessionStoreError('نشست منقضی شده است؛ دوباره با شماره موبایل وارد شو.')
    }

    try {
      const refreshed = current.refreshMode === 'cookie'
        ? await api.refresh()
        : await api.refresh(current.refreshToken)
      const next = await this.updateAfterRefresh(
        current.refreshToken,
        refreshed
      )
      return next.accessToken
    } catch (error) {
      if (error instanceof NavaNoteApiError && error.status === 401) {
        await this.clearIfCurrent(current.refreshToken)
        throw new SessionStoreError('نشست اعتبار ندارد؛ دوباره با شماره موبایل وارد شو.')
      }
      throw error
    }
  }
}

export const navanoteSessionStore = new NavaNoteSessionStore()
