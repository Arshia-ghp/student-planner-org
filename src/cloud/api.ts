import type { ClassEvent, Deadline, Task } from '../types'

export type ApiPlatform = 'web' | 'android'

export type LoginSession = {
  ok: true
  tokenType: 'Bearer'
  accessToken: string
  refreshToken?: string
  refreshMode?: 'body' | 'cookie'
  accessExpiresInSeconds: number
  refreshExpiresInSeconds: number
  user: {
    id: string
    phone: string
  }
  device: {
    id: string
    displayName: string | null
    platform: ApiPlatform
  }
}

export type RefreshedSession = {
  ok: true
  tokenType: 'Bearer'
  accessToken: string
  refreshToken?: string
  refreshMode?: 'body' | 'cookie'
  accessExpiresInSeconds: number
  refreshExpiresInSeconds: number
}

export type AuthProfile = {
  ok: true
  user: {
    id: string
    phone: string
    createdAt: string
  }
  currentDeviceId: string
  device: {
    id: string
    displayName: string | null
    platform: ApiPlatform
  }
}

export type ApiDevice = {
  id: string
  displayName: string | null
  platform: ApiPlatform
  createdAt: string
  lastSeenAt: string
  current: boolean
}

export type SyncConflictResolution = {
  strategy: 'keep_local'
  expectedServerVersion: string
}

export type CloudSyncChange =
  | { entityType: 'task'; recordId: string; payload: Task; resolution?: SyncConflictResolution }
  | { entityType: 'class'; recordId: string; payload: ClassEvent; resolution?: SyncConflictResolution }
  | { entityType: 'deadline'; recordId: string; payload: Deadline; resolution?: SyncConflictResolution }

export type SyncPushResult = {
  entityType: 'task' | 'class' | 'deadline'
  recordId: string
  status: 'accepted' | 'ignored' | 'unchanged'
  serverVersion: string
  payload: Task | ClassEvent | Deadline
}

export type SyncPushResponse = {
  ok: true
  duplicate: boolean
  acceptedCount: number
  ignoredCount: number
  cursor: string | null
  results: SyncPushResult[]
}

export type SyncPullChange = {
  cursor: string
  entityType: 'task' | 'class' | 'deadline'
  recordId: string
  payload: Task | ClassEvent | Deadline
  serverVersion: string
  deleted: boolean
  changedAt: string
}

export type SyncPullResponse = {
  ok: true
  changes: SyncPullChange[]
  nextCursor: string
  hasMore: boolean
}

export class NavaNoteApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryAfterSeconds?: number
  readonly details?: unknown

  constructor(options: {
    status: number
    code: string
    retryAfterSeconds?: number
    details?: unknown
  }) {
    super(options.code)
    this.name = 'NavaNoteApiError'
    this.status = options.status
    this.code = options.code
    this.retryAfterSeconds = options.retryAfterSeconds
    this.details = options.details
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'DELETE'
  accessToken?: string
  body?: unknown
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function safeErrorCode(payload: unknown): string {
  if (!isObject(payload) || typeof payload.error !== 'string') {
    return 'unexpected_api_response'
  }
  return /^[a-z0-9_]{1,64}$/.test(payload.error)
    ? payload.error
    : 'unexpected_api_response'
}

function validateBaseUrl(value: string): string {
  let parsed: URL
  try {
    parsed = new URL(value.trim())
  } catch {
    throw new Error('نشانی API معتبر نیست.')
  }

  const localHost = parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1'

  if (
    (parsed.protocol !== 'https:' && !(localHost && parsed.protocol === 'http:')) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('نشانی API باید HTTPS باشد؛ فقط localhost می‌تواند HTTP باشد.')
  }

  return parsed.toString().replace(/\/+$/, '')
}

/**
 * Typed HTTP adapter for NavaNote's first-party API.
 * It deliberately does not persist access or refresh tokens.
 */
export class NavaNoteApi {
  private readonly baseUrl: string

  constructor(
    baseUrl: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly timeoutMs = 15000
  ) {
    this.baseUrl = validateBaseUrl(baseUrl)
  }

  private async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs)
    const headers = new Headers({ Accept: 'application/json' })

    if (options.body !== undefined) headers.set('Content-Type', 'application/json')
    if (options.accessToken) headers.set('Authorization', `Bearer ${options.accessToken}`)

    try {
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        cache: 'no-store',
        credentials: 'include',
        redirect: 'error',
        signal: controller.signal
      })

      let payload: unknown = null
      try {
        payload = await response.json()
      } catch {
        if (response.ok) {
          throw new NavaNoteApiError({
            status: response.status,
            code: 'invalid_server_response'
          })
        }
      }

      if (!response.ok) {
        const retryHeader = response.headers.get('Retry-After')
        const retryAfterSeconds = retryHeader && /^\d+$/.test(retryHeader)
          ? Number(retryHeader)
          : undefined

        throw new NavaNoteApiError({
          status: response.status,
          code: safeErrorCode(payload),
          retryAfterSeconds,
          details: payload
        })
      }

      if (!isObject(payload) || payload.ok !== true) {
        throw new NavaNoteApiError({
          status: response.status,
          code: 'invalid_server_response'
        })
      }

      return payload as T
    } catch (error) {
      if (error instanceof NavaNoteApiError) throw error
      if (error instanceof Error && error.name === 'AbortError') {
        throw new NavaNoteApiError({ status: 0, code: 'request_timeout' })
      }
      throw new NavaNoteApiError({ status: 0, code: 'network_error' })
    } finally {
      clearTimeout(timeout)
    }
  }

  requestOtp(phone: string): Promise<{
    ok: true
    expiresInSeconds: number
    resendAfterSeconds: number
  }> {
    return this.request('/v1/auth/otp/request', {
      method: 'POST',
      body: { phone }
    })
  }

  verifyOtp(input: {
    phone: string
    code: string
    deviceKey: string
    platform: ApiPlatform
    displayName?: string
    cookieSession?: boolean
  }): Promise<LoginSession> {
    return this.request('/v1/auth/otp/verify', {
      method: 'POST',
      body: input
    })
  }

  refresh(refreshToken?: string): Promise<RefreshedSession> {
    return this.request('/v1/auth/refresh', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : undefined
    })
  }

  logout(refreshToken?: string): Promise<{ ok: true }> {
    return this.request('/v1/auth/logout', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : undefined
    })
  }

  logoutAll(accessToken: string): Promise<{ ok: true }> {
    return this.request('/v1/auth/logout-all', {
      method: 'POST',
      accessToken
    })
  }

  me(accessToken: string): Promise<AuthProfile> {
    return this.request('/v1/auth/me', { accessToken })
  }

  devices(accessToken: string): Promise<{
    ok: true
    devices: ApiDevice[]
  }> {
    return this.request('/v1/auth/devices', { accessToken })
  }

  revokeDevice(accessToken: string, deviceId: string): Promise<{ ok: true }> {
    return this.request(`/v1/auth/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      accessToken
    })
  }

  pushSync(
    accessToken: string,
    operationId: string,
    changes: CloudSyncChange[]
  ): Promise<SyncPushResponse> {
    return this.request('/v1/sync/push', {
      method: 'POST',
      accessToken,
      body: { operationId, changes }
    })
  }

  pullSync(
    accessToken: string,
    cursor: string,
    limit = 500
  ): Promise<SyncPullResponse> {
    const query = new URLSearchParams({
      cursor,
      limit: String(limit)
    })
    return this.request(`/v1/sync/pull?${query.toString()}`, {
      accessToken
    })
  }
}
