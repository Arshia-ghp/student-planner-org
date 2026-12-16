import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { verifyOtp } from '../src/auth/otp.js'
import { hashRefreshToken, verifyAccessToken } from '../src/auth/tokens.js'
import type { FastifyInstance } from 'fastify'
import type { OtpSmsMessage, SmsProvider } from '../src/auth/sms-provider.js'

const { Pool } = pg
const otpPepper = 'integration-test-otp-pepper-32-chars-minimum'
const accessSecret = 'integration-test-access-secret-32-chars-minimum'
const phone = ['09', '123456789'].join('')
const deviceKey = 'device_test_key_1234567890'
const deliveredCodes: string[] = []

let pool: pg.Pool
let app: FastifyInstance
let shouldFailDelivery = false

const smsProvider: SmsProvider = {
  sendOtp: vi.fn(async (message: OtpSmsMessage) => {
    if (shouldFailDelivery) throw new Error('test provider failure')
    deliveredCodes.push(message.code)
  })
}

function toPersianDigits(value: string): string {
  const digits = '۰۱۲۳۴۵۶۷۸۹'
  return value.replace(/[0-9]/g, digit => digits[Number(digit)])
}

async function createApp(): Promise<FastifyInstance> {
  const config = loadConfig({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '8787',
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_SSL: 'disable',
    CORS_ORIGINS: 'http://localhost:5173,https://localhost,https://app.navanote.test,https://arshia-ghp.github.io',
    WEB_SESSION_COOKIE_ORIGIN: 'https://app.navanote.test',
    TRUST_PROXY_CIDRS: '',
    RATE_LIMIT_MAX: '500',
    RATE_LIMIT_WINDOW_MS: '60000',
    OTP_PEPPER: otpPepper,
    ACCESS_TOKEN_SECRET: accessSecret,
    SMS_PROVIDER: 'ghasedak',
    SMS_API_KEY: 'test-provider-key',
    SMS_TEMPLATE_NAME: 'navanoteLogin'
  })

  const instance = buildApp({
    config,
    pool,
    auth: {
      otpPepper,
      accessTokenSecret: accessSecret,
      webSessionCookieOrigin: config.webSessionCookieOrigin,
      smsProvider
    }
  })
  await instance.ready()
  return instance
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set to run PostgreSQL integration tests.')
  }
  pool = new Pool({ connectionString: process.env.DATABASE_URL })
  await pool.query('SELECT 1')
})

beforeEach(async () => {
  await pool.query(`
    TRUNCATE TABLE
      sync_operations,
      sync_changes,
      planner_records,
      auth_refresh_sessions,
      user_devices,
      auth_otp_challenges,
      app_users
    RESTART IDENTITY CASCADE
  `)
  deliveredCodes.length = 0
  shouldFailDelivery = false
  vi.clearAllMocks()
  app = await createApp()
})

afterEach(async () => {
  await app.close()
})

afterAll(async () => {
  await pool.end()
})

async function loginAdditionalDevice() {
  await pool.query(
    `UPDATE auth_otp_challenges
     SET resend_after = NOW() - INTERVAL '1 second'
     WHERE phone_e164 = $1 AND purpose = 'signup_login'`,
    ['+98' + phone.slice(1)]
  )

  const requestResponse = await app.inject({
    method: 'POST',
    url: '/v1/auth/otp/request',
    payload: { phone }
  })
  expect(requestResponse.statusCode).toBe(200)

  const code = deliveredCodes[deliveredCodes.length - 1]
  const verifyResponse = await app.inject({
    method: 'POST',
    url: '/v1/auth/otp/verify',
    payload: {
      phone,
      code,
      deviceKey: 'device_second_test_key_123456',
      platform: 'android',
      displayName: 'Second test device'
    }
  })
  expect(verifyResponse.statusCode).toBe(200)
  return verifyResponse.json()
}

describe('OTP authentication routes', () => {
  it('uses a same-site HttpOnly cookie for browser refresh tokens and rotates it', async () => {
    const origin = 'https://app.navanote.test'
    const originHeaders = { origin }

    const requested = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      headers: originHeaders,
      payload: { phone }
    })
    expect(requested.statusCode).toBe(200)

    const verified = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      headers: originHeaders,
      payload: {
        phone,
        code: deliveredCodes[0],
        deviceKey,
        platform: 'web',
        displayName: 'NavaNote browser',
        cookieSession: true
      }
    })
    expect(verified.statusCode).toBe(200)
    expect(verified.json()).toMatchObject({
      ok: true,
      refreshMode: 'cookie',
      device: { platform: 'web' }
    })
    expect(verified.json()).not.toHaveProperty('refreshToken')

    const firstCookie = verified.headers['set-cookie'] as string
    expect(firstCookie).toContain('__Host-navanote_refresh=')
    expect(firstCookie).toContain('HttpOnly')
    expect(firstCookie).toContain('Secure')
    expect(firstCookie).toContain('SameSite=Strict')
    expect(firstCookie).toContain('Path=/')
    const cookiePair = firstCookie.split(';', 1)[0]

    const refreshed = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      headers: { ...originHeaders, cookie: cookiePair },
      payload: {}
    })
    expect(refreshed.statusCode).toBe(200)
    expect(refreshed.json()).toMatchObject({
      ok: true,
      refreshMode: 'cookie'
    })
    expect(refreshed.json()).not.toHaveProperty('refreshToken')

    const secondCookie = refreshed.headers['set-cookie'] as string
    expect(secondCookie).toContain('__Host-navanote_refresh=')
    expect(secondCookie).not.toBe(firstCookie)
    const secondCookiePair = secondCookie.split(';', 1)[0]

    const newAccess = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${refreshed.json().accessToken}` }
    })
    expect(newAccess.statusCode).toBe(200)

    const logout = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { ...originHeaders, cookie: secondCookiePair },
      payload: {}
    })
    expect(logout.statusCode).toBe(200)
    expect(logout.headers['set-cookie']).toContain('Max-Age=0')

    const activeSessions = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM auth_refresh_sessions
       WHERE revoked_at IS NULL`
    )
    expect(activeSessions.rows[0].count).toBe(0)
  })

  it('does not accept a refresh cookie from an untrusted origin', async () => {
    const request = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    expect(request.statusCode).toBe(200)

    const verified = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      headers: { origin: 'https://arshia-ghp.github.io' },
      payload: {
        phone,
        code: deliveredCodes[0],
        deviceKey,
        platform: 'web',
        cookieSession: true
      }
    })
    expect(verified.statusCode).toBe(200)
    expect(verified.json()).toMatchObject({ refreshMode: 'body' })
    expect(verified.json()).toHaveProperty('refreshToken')
    expect(verified.headers['set-cookie']).toBeUndefined()

    const cookieLogin = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      headers: { origin: 'https://app.navanote.test' },
      payload: { phone: '09123456780' }
    })
    expect(cookieLogin.statusCode).toBe(200)
  })


  it('requests OTP, verifies a Persian-digit code, creates a device and rotates refresh tokens', async () => {
    const requestResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })

    expect(requestResponse.statusCode).toBe(200)
    expect(requestResponse.json()).toMatchObject({
      ok: true,
      expiresInSeconds: 180,
      resendAfterSeconds: 60
    })
    expect(deliveredCodes).toHaveLength(1)

    const stored = await pool.query(
      `SELECT code_hash, attempts, max_attempts
       FROM auth_otp_challenges
       WHERE phone_e164 = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      ['+98' + phone.slice(1)]
    )
    expect(stored.rows).toHaveLength(1)
    expect(verifyOtp(
      deliveredCodes[0],
      Buffer.from(stored.rows[0].code_hash).toString('hex'),
      otpPepper
    )).toBe(true)
    expect(stored.rows[0].attempts).toBe(0)
    expect(stored.rows[0].max_attempts).toBe(5)

    const verifyResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: toPersianDigits(deliveredCodes[0]),
        deviceKey,
        platform: 'android',
        displayName: 'Test phone'
      }
    })

    expect(verifyResponse.statusCode).toBe(200)
    const verified = verifyResponse.json()
    expect(verified).toMatchObject({
      ok: true,
      tokenType: 'Bearer',
      accessExpiresInSeconds: 900,
      refreshExpiresInSeconds: 2592000,
      user: { phone: '+98' + phone.slice(1) },
      device: { platform: 'android', displayName: 'Test phone' }
    })
    const accessClaims = await verifyAccessToken(verified.accessToken, accessSecret)
    expect(accessClaims.userId).toBe(verified.user.id)
    expect(accessClaims.deviceId).toBe(verified.device.id)

    const unauthenticatedMe = await app.inject({
      method: 'GET',
      url: '/v1/auth/me'
    })
    expect(unauthenticatedMe.statusCode).toBe(401)

    const authenticatedMe = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${verified.accessToken}` }
    })
    expect(authenticatedMe.statusCode).toBe(200)
    expect(authenticatedMe.json().user.phone).toBe('+98' + phone.slice(1))
    expect(authenticatedMe.json().device).toMatchObject({
      id: verified.device.id,
      platform: 'android',
      displayName: 'Test phone'
    })

    const devices = await app.inject({
      method: 'GET',
      url: '/v1/auth/devices',
      headers: { authorization: `Bearer ${verified.accessToken}` }
    })
    expect(devices.statusCode).toBe(200)
    expect(devices.json().devices).toHaveLength(1)
    expect(devices.json().devices[0].current).toBe(true)

    const refreshResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: verified.refreshToken }
    })
    expect(refreshResponse.statusCode).toBe(200)
    const refreshed = refreshResponse.json()
    expect(refreshed.refreshToken).not.toBe(verified.refreshToken)

    const oldAccessAfterRotation = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${verified.accessToken}` }
    })
    expect(oldAccessAfterRotation.statusCode).toBe(401)

    const newAccessAfterRotation = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${refreshed.accessToken}` }
    })
    expect(newAccessAfterRotation.statusCode).toBe(200)

    const replayResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: verified.refreshToken }
    })
    expect(replayResponse.statusCode).toBe(401)

    const familyResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: refreshed.refreshToken }
    })
    expect(familyResponse.statusCode).toBe(401)
  })

  it('enforces phone cooldown and the maximum number of incorrect OTP attempts', async () => {
    const requestResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    expect(requestResponse.statusCode).toBe(200)

    const secondRequest = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    expect(secondRequest.statusCode).toBe(429)
    expect(deliveredCodes).toHaveLength(1)

    const wrongCode = deliveredCodes[0] === '000000' ? '111111' : '000000'
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/auth/otp/verify',
        payload: {
          phone,
          code: wrongCode,
          deviceKey,
          platform: 'web'
        }
      })
      expect(response.statusCode).toBe(400)
    }

    const challenge = await pool.query(
      `SELECT attempts, consumed_at
       FROM auth_otp_challenges
       WHERE phone_e164 = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      ['+98' + phone.slice(1)]
    )
    expect(challenge.rows[0].attempts).toBe(5)
    expect(challenge.rows[0].consumed_at).not.toBeNull()
  })

  it('invalidates an OTP challenge when the SMS provider fails', async () => {
    shouldFailDelivery = true
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    expect(response.statusCode).toBe(503)

    const challenge = await pool.query(
      `SELECT consumed_at
       FROM auth_otp_challenges
       WHERE phone_e164 = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      ['+98' + phone.slice(1)]
    )
    expect(challenge.rows[0].consumed_at).not.toBeNull()
  })

  it('revokes the entire refresh family when logout races after token rotation', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })

    const verifiedResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: deliveredCodes[0],
        deviceKey,
        platform: 'web'
      }
    })
    expect(verifiedResponse.statusCode).toBe(200)
    const verified = verifiedResponse.json()

    // Run refresh and logout at the same time to exercise their shared
    // row-lock protocol. Refresh may win or lose, but neither token family
    // member may remain usable after logout completes.
    const [rotatedResponse, logout] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: verified.refreshToken }
      }),
      app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        payload: { refreshToken: verified.refreshToken }
      })
    ])

    expect([200, 401]).toContain(rotatedResponse.statusCode)
    expect(logout.statusCode).toBe(200)
    expect(logout.json()).toEqual({ ok: true })

    const rotated = rotatedResponse.statusCode === 200
      ? rotatedResponse.json()
      : null

    const oldRefresh = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: verified.refreshToken }
    })
    expect(oldRefresh.statusCode).toBe(401)

    if (rotated) {
      expect(rotated.refreshToken).not.toBe(verified.refreshToken)

      const newRefresh = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: rotated.refreshToken }
      })
      const newAccess = await app.inject({
        method: 'GET',
        url: '/v1/auth/me',
        headers: { authorization: `Bearer ${rotated.accessToken}` }
      })

      expect(newRefresh.statusCode).toBe(401)
      expect(newAccess.statusCode).toBe(401)
    }

    const secondLogout = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      payload: { refreshToken: verified.refreshToken }
    })
    expect(secondLogout.statusCode).toBe(200)
  })

  it('revokes a device and all of its sessions', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })

    const verifiedResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: deliveredCodes[0],
        deviceKey,
        platform: 'android'
      }
    })
    expect(verifiedResponse.statusCode).toBe(200)
    const verified = verifiedResponse.json()

    const revokeResponse = await app.inject({
      method: 'DELETE',
      url: `/v1/auth/devices/${verified.device.id}`,
      headers: { authorization: `Bearer ${verified.accessToken}` }
    })
    expect(revokeResponse.statusCode).toBe(200)

    const meAfterRevoke = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${verified.accessToken}` }
    })
    expect(meAfterRevoke.statusCode).toBe(401)

    const refreshAfterRevoke = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: verified.refreshToken }
    })
    expect(refreshAfterRevoke.statusCode).toBe(401)
  })

  it('revokes every active device session on logout-all', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    const verifiedResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: deliveredCodes[0],
        deviceKey,
        platform: 'web'
      }
    })
    const verified = verifiedResponse.json()

    const logoutAll = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout-all',
      headers: { authorization: `Bearer ${verified.accessToken}` }
    })
    expect(logoutAll.statusCode).toBe(200)

    const meAfterLogout = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${verified.accessToken}` }
    })
    expect(meAfterLogout.statusCode).toBe(401)
  })

  it('serializes logout-all with a concurrent refresh on another device', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    const firstResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: deliveredCodes[0],
        deviceKey,
        platform: 'web'
      }
    })
    expect(firstResponse.statusCode).toBe(200)
    const first = firstResponse.json()
    const second = await loginAdditionalDevice()

    const [refreshResponse, logoutAll] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: second.refreshToken }
      }),
      app.inject({
        method: 'POST',
        url: '/v1/auth/logout-all',
        headers: { authorization: `Bearer ${first.accessToken}` }
      })
    ])

    expect([200, 401]).toContain(refreshResponse.statusCode)
    expect(logoutAll.statusCode).toBe(200)

    const activeSessions = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM auth_refresh_sessions
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [first.user.id]
    )
    expect(activeSessions.rows[0].count).toBe(0)

    const firstAccess = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${first.accessToken}` }
    })
    expect(firstAccess.statusCode).toBe(401)

    if (refreshResponse.statusCode === 200) {
      const rotated = refreshResponse.json()
      const replay = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: rotated.refreshToken }
      })
      const newAccess = await app.inject({
        method: 'GET',
        url: '/v1/auth/me',
        headers: { authorization: `Bearer ${rotated.accessToken}` }
      })
      expect(replay.statusCode).toBe(401)
      expect(newAccess.statusCode).toBe(401)
    }
  })

  it('serializes device revocation with a concurrent refresh on that device', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    const firstResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: deliveredCodes[0],
        deviceKey,
        platform: 'web'
      }
    })
    expect(firstResponse.statusCode).toBe(200)
    const first = firstResponse.json()
    const second = await loginAdditionalDevice()

    const [refreshResponse, revokeResponse] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: second.refreshToken }
      }),
      app.inject({
        method: 'DELETE',
        url: `/v1/auth/devices/${second.device.id}`,
        headers: { authorization: `Bearer ${first.accessToken}` }
      })
    ])

    expect([200, 401]).toContain(refreshResponse.statusCode)
    expect(revokeResponse.statusCode).toBe(200)

    const activeDeviceSessions = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM auth_refresh_sessions
       WHERE device_id = $1 AND revoked_at IS NULL`,
      [second.device.id]
    )
    expect(activeDeviceSessions.rows[0].count).toBe(0)

    const firstAccess = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${first.accessToken}` }
    })
    expect(firstAccess.statusCode).toBe(200)

    if (refreshResponse.statusCode === 200) {
      const rotated = refreshResponse.json()
      const replay = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: rotated.refreshToken }
      })
      const newAccess = await app.inject({
        method: 'GET',
        url: '/v1/auth/me',
        headers: { authorization: `Bearer ${rotated.accessToken}` }
      })
      expect(replay.statusCode).toBe(401)
      expect(newAccess.statusCode).toBe(401)
    }
  })

  it('enforces the 90-day absolute refresh-family lifetime', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    const verifiedResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: deliveredCodes[0],
        deviceKey,
        platform: 'web'
      }
    })
    const verified = verifiedResponse.json()

    await pool.query(
      `UPDATE auth_refresh_sessions
       SET issued_at = NOW() - INTERVAL '91 days'
       WHERE token_hash = $1`,
      [hashRefreshToken(verified.refreshToken)]
    )

    const refresh = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: verified.refreshToken }
    })
    expect(refresh.statusCode).toBe(401)
  })

  it('removes OTP challenges older than seven days before evaluating new requests', async () => {
    await pool.query(
      `INSERT INTO auth_otp_challenges (
         phone_e164, purpose, code_hash, attempts, max_attempts,
         resend_after, expires_at, request_ip_hash, created_at
       )
       VALUES (
         $1, 'signup_login', $2, 0, 5,
         NOW() - INTERVAL '8 days',
         NOW() - INTERVAL '8 days' + INTERVAL '3 minutes',
         $3,
         NOW() - INTERVAL '8 days'
       )`,
      [phone, Buffer.alloc(32), Buffer.alloc(32)]
    )

    const request = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone }
    })
    expect(request.statusCode).toBe(200)

    const oldRows = await pool.query(
      `SELECT id FROM auth_otp_challenges
       WHERE phone_e164 = $1 AND created_at < NOW() - INTERVAL '7 days'`,
      [phone]
    )
    expect(oldRows.rowCount).toBe(0)
    expect(deliveredCodes).toHaveLength(1)
  })

  it('rejects malformed phone and code inputs', async () => {
    const badPhone = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone: 'not-a-phone' }
    })
    expect(badPhone.statusCode).toBe(400)

    const badCode = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: '12 34',
        deviceKey,
        platform: 'web'
      }
    })
    expect(badCode.statusCode).toBe(400)
  })
})
