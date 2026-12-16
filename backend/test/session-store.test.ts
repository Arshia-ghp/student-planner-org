import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NavaNoteApiError, type NavaNoteApi, type LoginSession, type RefreshedSession } from '../../src/cloud/api.js'
import {
  createAuthSession,
  NavaNoteSessionStore,
  SessionStoreError
} from '../../src/cloud/session-store.js'
import {
  mockNativeStore,
  mockStoredValue,
  resetCapacitorMock,
  setMockPlatform
} from './mocks/capacitor-core.js'

const login: LoginSession = {
  ok: true,
  tokenType: 'Bearer',
  accessToken: 'access-token-value-that-is-long-enough',
  refreshToken: 'r'.repeat(43),
  accessExpiresInSeconds: 900,
  refreshExpiresInSeconds: 2592000,
  user: {
    id: '11111111-1111-4111-8111-111111111111',
    phone: '+989123456789'
  },
  device: {
    id: '22222222-2222-4222-8222-222222222222',
    displayName: 'NavaNote Android',
    platform: 'android'
  }
}

const refreshed: RefreshedSession = {
  ok: true,
  tokenType: 'Bearer',
  accessToken: 'new-access-token-value-that-is-long-enough',
  refreshToken: 'n'.repeat(43),
  accessExpiresInSeconds: 900,
  refreshExpiresInSeconds: 2592000
}

beforeEach(() => {
  resetCapacitorMock()
})

describe('NavaNote secure session store', () => {
  it('keeps browser credentials in memory only and clears them on logout', async () => {
    const store = new NavaNoteSessionStore()
    const session = createAuthSession({ ...login, device: { ...login.device, platform: 'web' } })

    expect(store.mode).toBe('memory-only')
    await store.save(session)
    await expect(store.load()).resolves.toEqual(session)

    await store.clear()
    await expect(store.load()).resolves.toBeNull()
  })

  it('refreshes browser sessions through HttpOnly cookies without a JS refresh token', async () => {
    const store = new NavaNoteSessionStore()
    const cookieLogin: LoginSession = {
      ...login,
      refreshToken: undefined,
      refreshMode: 'cookie',
      device: { ...login.device, platform: 'web' }
    }
    const session = createAuthSession(cookieLogin)
    expect(session.refreshMode).toBe('cookie')
    expect(session.refreshToken).toBe('')
    await store.save({
      ...session,
      accessExpiresAt: Date.now() - 1
    })

    const cookieRefreshed: RefreshedSession = {
      ok: true,
      tokenType: 'Bearer',
      refreshMode: 'cookie',
      accessToken: 'cookie-refreshed-access-token-long-enough',
      accessExpiresInSeconds: 900,
      refreshExpiresInSeconds: 2592000
    }
    const refresh = vi.fn().mockResolvedValue(cookieRefreshed)
    const api = { refresh } as unknown as NavaNoteApi

    await expect(store.getFreshAccessToken(api))
      .resolves.toBe(cookieRefreshed.accessToken)
    expect(refresh).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledWith()

    const saved = await store.load()
    expect(saved?.refreshToken).toBe('')
    expect(saved?.refreshMode).toBe('cookie')
    expect(saved?.accessToken).toBe(cookieRefreshed.accessToken)
    await store.clear()
  })

  it('uses the native secure bridge on Android and round-trips one atomic session value', async () => {
    setMockPlatform('android')
    const store = new NavaNoteSessionStore()
    const session = createAuthSession(login)

    expect(store.mode).toBe('android-keystore')
    await store.save(session)

    expect(mockNativeStore.setSession).toHaveBeenCalledOnce()
    expect(JSON.parse(mockStoredValue ?? 'null')).toEqual(session)
    await expect(store.load()).resolves.toEqual(session)

    await store.clear()
    expect(mockNativeStore.clearSession).toHaveBeenCalledOnce()
    await expect(store.load()).resolves.toBeNull()
  })

  it('does not downgrade to browser storage when Android secure storage fails', async () => {
    setMockPlatform('android')
    mockNativeStore.setSession.mockRejectedValueOnce(new Error('native bridge failure'))

    const store = new NavaNoteSessionStore()
    await expect(store.save(createAuthSession(login))).rejects.toBeInstanceOf(SessionStoreError)

    setMockPlatform('web')
    const browserStore = new NavaNoteSessionStore()
    await expect(browserStore.load()).resolves.toBeNull()
  })

  it('single-flights concurrent refresh calls and persists the rotated token pair', async () => {
    const store = new NavaNoteSessionStore()
    const expired = {
      ...createAuthSession(login),
      accessExpiresAt: Date.now() - 120_000
    }
    expect(store.mode).toBe('memory-only')
    await store.save(expired)
    const savedBeforeRefresh = await store.load()
    expect(savedBeforeRefresh?.accessExpiresAt).toBeLessThan(Date.now() - 60_000)
    expect(savedBeforeRefresh?.refreshExpiresAt).toBeGreaterThan(Date.now())

    let resolveRefresh!: (value: RefreshedSession) => void
    const refresh = vi.fn(() => new Promise<RefreshedSession>(resolve => {
      resolveRefresh = resolve
    }))
    const api = { refresh } as unknown as NavaNoteApi

    const first = store.getFreshAccessToken(api)
    const second = store.getFreshAccessToken(api)
    await vi.waitFor(() => {
      expect(refresh).toHaveBeenCalledOnce()
    })
    resolveRefresh(refreshed)

    await expect(Promise.all([first, second])).resolves.toEqual([
      refreshed.accessToken,
      refreshed.accessToken
    ])

    const saved = await store.load()
    expect(saved?.accessToken).toBe(refreshed.accessToken)
    expect(saved?.refreshToken).toBe(refreshed.refreshToken)
  })

  it('force-rotates a still-unexpired token after an authenticated API request returns 401', async () => {
    const store = new NavaNoteSessionStore()
    const current = createAuthSession(login)
    expect(current.accessExpiresAt).toBeGreaterThan(Date.now() + 60_000)
    await store.save(current)

    const refresh = vi.fn().mockResolvedValue(refreshed)
    const api = { refresh } as unknown as NavaNoteApi

    await expect(store.getFreshAccessToken(api, 60_000, true))
      .resolves.toBe(refreshed.accessToken)
    expect(refresh).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledWith(current.refreshToken)

    const saved = await store.load()
    expect(saved?.accessToken).toBe(refreshed.accessToken)
    expect(saved?.refreshToken).toBe(refreshed.refreshToken)
  })

  it('clears only an invalid session after a 401 and preserves it on network failure', async () => {
    const store = new NavaNoteSessionStore()
    const expired = {
      ...createAuthSession(login),
      accessExpiresAt: Date.now() - 1
    }
    await store.save(expired)

    const unauthorizedApi = {
      refresh: vi.fn().mockRejectedValue(
        new NavaNoteApiError({ status: 401, code: 'invalid_session' })
      )
    } as unknown as NavaNoteApi

    await expect(store.getFreshAccessToken(unauthorizedApi))
      .rejects.toBeInstanceOf(SessionStoreError)
    await expect(store.load()).resolves.toBeNull()

    await store.save(expired)
    const offlineApi = {
      refresh: vi.fn().mockRejectedValue(
        new NavaNoteApiError({ status: 0, code: 'network_error' })
      )
    } as unknown as NavaNoteApi

    await expect(store.getFreshAccessToken(offlineApi))
      .rejects.toMatchObject({ status: 0, code: 'network_error' })
    await expect(store.load()).resolves.toEqual(expired)
  })
})
