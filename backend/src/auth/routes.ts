import { createHmac, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import { normalizeDigits, normalizePhoneToE164 } from './phone.js'
import {
  generateOtp,
  hashOtp,
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_REQUESTS_PER_HOUR,
  OTP_RESEND_SECONDS,
  OTP_TTL_SECONDS,
  verifyOtp
} from './otp.js'
import type { SmsProvider } from './sms-provider.js'
import { createSessionGuard } from './guard.js'
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  REFRESH_FAMILY_MAX_AGE_SECONDS,
  generateRefreshToken,
  hashRefreshToken,
  isRefreshTokenFormatValid,
  issueAccessToken
} from './tokens.js'

const requestOtpSchema = z.object({
  phone: z.string().trim().min(1).max(32)
})

const verifyOtpSchema = z.object({
  phone: z.string().trim().min(1).max(32),
  code: z.string().trim().min(1).max(12),
  deviceKey: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  platform: z.enum(['web', 'android']),
  displayName: z.string().trim().max(80).optional(),
  cookieSession: z.boolean().optional()
})

const refreshSchema = z.object({
  refreshToken: z.string().min(40).max(64).optional()
}).strict()

type AuthRouteOptions = {
  otpPepper: string
  accessTokenSecret: string
  smsProvider: SmsProvider
  webSessionCookieOrigin?: string
}

type OtpChallengeRow = {
  id: string
  code_hash: Buffer
  attempts: number
  max_attempts: number
  expires_at: Date
  consumed_at: Date | null
}

type UserRow = {
  id: string
  phone_e164: string
  status: 'active' | 'locked' | 'deleted'
}

type DeviceRow = {
  id: string
  display_name: string | null
  platform: 'web' | 'android'
}

function hashRequestIp(ip: string, pepper: string): Buffer {
  return createHmac('sha256', pepper)
    .update(`navanote:auth-ip:v1:${ip}`, 'utf8')
    .digest()
}

function invalidBody(reply: FastifyReply) {
  return reply.code(400).send({ ok: false, error: 'invalid_request' })
}

function invalidOtp(reply: FastifyReply) {
  return reply.code(400).send({ ok: false, error: 'invalid_or_expired_code' })
}

function invalidRefresh(reply: FastifyReply) {
  return reply.code(401).send({ ok: false, error: 'invalid_session' })
}

const WEB_REFRESH_COOKIE_NAME = '__Host-navanote_refresh'

function isTrustedWebOrigin(
  request: { headers: { origin?: string } },
  options: AuthRouteOptions
): boolean {
  return Boolean(
    options.webSessionCookieOrigin &&
    request.headers.origin === options.webSessionCookieOrigin
  )
}

function readWebRefreshCookie(request: { headers: { cookie?: string } }): string | null {
  const cookieHeader = request.headers.cookie
  if (!cookieHeader) return null

  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    const name = part.slice(0, separator).trim()
    if (name !== WEB_REFRESH_COOKIE_NAME) continue
    try {
      return decodeURIComponent(part.slice(separator + 1).trim()) || null
    } catch {
      return null
    }
  }
  return null
}

function setWebRefreshCookie(reply: FastifyReply, token: string, maxAgeSeconds: number) {
  reply.header(
    'Set-Cookie',
    `${WEB_REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`
  )
}

function clearWebRefreshCookie(reply: FastifyReply) {
  reply.header(
    'Set-Cookie',
    `${WEB_REFRESH_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`
  )
}

function refreshCredential(
  request: { headers: { cookie?: string; origin?: string } },
  options: AuthRouteOptions,
  bodyToken?: string
): { token: string | null; cookieMode: boolean } {
  if (bodyToken) return { token: bodyToken, cookieMode: false }
  if (!isTrustedWebOrigin(request, options)) return { token: null, cookieMode: false }
  const cookieToken = readWebRefreshCookie(request)
  return { token: cookieToken, cookieMode: Boolean(cookieToken) }
}

export function registerAuthRoutes(
  app: FastifyInstance,
  pool: Pool,
  options: AuthRouteOptions
): void {
  if (options.otpPepper.length < 32 || options.accessTokenSecret.length < 32) {
    throw new Error('Authentication secrets must contain at least 32 characters.')
  }
  const requireSession = createSessionGuard(pool, options.accessTokenSecret)

  app.post('/v1/auth/otp/request', async (request, reply) => {
    const parsed = requestOtpSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply)

    let phone: string
    try {
      phone = normalizePhoneToE164(parsed.data.phone)
    } catch {
      return invalidBody(reply)
    }

    const ipHash = hashRequestIp(request.ip, options.otpPepper)
    const client = await pool.connect()
    let challengeId: string | undefined
    let code: string | undefined
    let retryAfterSeconds: number | undefined
    let rateLimited = false

    try {
      await client.query('BEGIN')
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, $2))',
        [`otp:phone:${phone}`, 842019317]
      )
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, $2))',
        [`otp:ip:${ipHash.toString('hex')}`, 842019318]
      )

      // Bound challenge-table growth while preserving the hourly rate-limit window.
      await client.query(
        `DELETE FROM auth_otp_challenges
         WHERE created_at < NOW() - INTERVAL '7 days'`
      )

      const counts = await client.query<{
        phone_count: string
        ip_count: string
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE phone_e164 = $1)::text AS phone_count,
           COUNT(*) FILTER (WHERE request_ip_hash = $2)::text AS ip_count
         FROM auth_otp_challenges
         WHERE purpose = 'signup_login'
           AND created_at >= NOW() - INTERVAL '1 hour'
           AND (phone_e164 = $1 OR request_ip_hash = $2)`,
        [phone, ipHash]
      )

      const phoneCount = Number(counts.rows[0]?.phone_count ?? 0)
      const ipCount = Number(counts.rows[0]?.ip_count ?? 0)

      const latest = await client.query<{ retry_after: number | null }>(
        `SELECT GREATEST(
           0,
           CEIL(EXTRACT(EPOCH FROM (resend_after - NOW())))
         )::int AS retry_after
         FROM auth_otp_challenges
         WHERE phone_e164 = $1 AND purpose = 'signup_login'
         ORDER BY created_at DESC
         LIMIT 1`,
        [phone]
      )

      const cooldown = Number(latest.rows[0]?.retry_after ?? 0)
      if (phoneCount >= OTP_MAX_REQUESTS_PER_HOUR || ipCount >= 30) {
        rateLimited = true
        retryAfterSeconds = 3600
      } else if (cooldown > 0) {
        rateLimited = true
        retryAfterSeconds = cooldown
      }

      if (rateLimited) {
        await client.query('COMMIT')
      } else {
        code = generateOtp()
        const codeHash = Buffer.from(hashOtp(code, options.otpPepper), 'hex')

        await client.query(
          `UPDATE auth_otp_challenges
           SET consumed_at = NOW()
           WHERE phone_e164 = $1
             AND purpose = 'signup_login'
             AND consumed_at IS NULL`,
          [phone]
        )

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO auth_otp_challenges (
             phone_e164, purpose, code_hash, attempts, max_attempts,
             resend_after, expires_at, request_ip_hash
           )
           VALUES (
             $1, 'signup_login', $2, 0, $3,
             NOW() + ($4 * INTERVAL '1 second'),
             NOW() + ($5 * INTERVAL '1 second'),
             $6
           )
           RETURNING id`,
          [
            phone,
            codeHash,
            OTP_MAX_ATTEMPTS,
            OTP_RESEND_SECONDS,
            OTP_TTL_SECONDS,
            ipHash
          ]
        )
        challengeId = inserted.rows[0]?.id
        await client.query('COMMIT')
      }
    } catch {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error('OTP request transaction failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    } finally {
      client.release()
    }

    if (rateLimited) {
      reply.header('Retry-After', String(retryAfterSeconds ?? OTP_RESEND_SECONDS))
      return reply.code(429).send({
        ok: false,
        error: 'otp_rate_limited',
        retryAfterSeconds
      })
    }

    if (!challengeId || !code) {
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    }

    try {
      await options.smsProvider.sendOtp({
        to: phone,
        code,
        expiresInSeconds: OTP_TTL_SECONDS
      })
    } catch {
      await pool.query(
        'UPDATE auth_otp_challenges SET consumed_at = NOW() WHERE id = $1',
        [challengeId]
      ).catch(() => {
        request.log.error('Failed to invalidate an undelivered OTP challenge.')
      })
      return reply.code(503).send({ ok: false, error: 'otp_delivery_failed' })
    }

    return reply.code(200).send({
      ok: true,
      expiresInSeconds: OTP_TTL_SECONDS,
      resendAfterSeconds: OTP_RESEND_SECONDS
    })
  })

  app.post('/v1/auth/otp/verify', async (request, reply) => {
    const parsed = verifyOtpSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply)

    let phone: string
    let code: string
    try {
      phone = normalizePhoneToE164(parsed.data.phone)
      code = normalizeDigits(parsed.data.code)
    } catch {
      return invalidBody(reply)
    }

    if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code)) {
      return invalidOtp(reply)
    }

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, $2))',
        [`otp:phone:${phone}`, 842019317]
      )

      const challengeResult = await client.query<OtpChallengeRow>(
        `SELECT id, code_hash, attempts, max_attempts, expires_at, consumed_at
         FROM auth_otp_challenges
         WHERE phone_e164 = $1 AND purpose = 'signup_login'
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [phone]
      )
      const challenge = challengeResult.rows[0]

      if (
        !challenge ||
        challenge.consumed_at ||
        new Date(challenge.expires_at).getTime() <= Date.now() ||
        challenge.attempts >= challenge.max_attempts
      ) {
        if (challenge && !challenge.consumed_at) {
          await client.query(
            'UPDATE auth_otp_challenges SET consumed_at = NOW() WHERE id = $1',
            [challenge.id]
          )
        }
        await client.query('COMMIT')
        return invalidOtp(reply)
      }

      const expectedHash = Buffer.from(challenge.code_hash).toString('hex')
      if (!verifyOtp(code, expectedHash, options.otpPepper)) {
        await client.query(
          `UPDATE auth_otp_challenges
           SET attempts = attempts + 1,
               consumed_at = CASE
                 WHEN attempts + 1 >= max_attempts THEN NOW()
                 ELSE consumed_at
               END
           WHERE id = $1`,
          [challenge.id]
        )
        await client.query('COMMIT')
        return invalidOtp(reply)
      }

      await client.query(
        'UPDATE auth_otp_challenges SET consumed_at = NOW() WHERE id = $1',
        [challenge.id]
      )

      const userResult = await client.query<UserRow>(
        `INSERT INTO app_users (phone_e164)
         VALUES ($1)
         ON CONFLICT (phone_e164)
         DO UPDATE SET updated_at = NOW()
         RETURNING id, phone_e164, status`,
        [phone]
      )
      const user = userResult.rows[0]
      if (!user || user.status !== 'active') {
        await client.query('COMMIT')
        return reply.code(403).send({ ok: false, error: 'account_unavailable' })
      }

      const deviceResult = await client.query<DeviceRow>(
        `INSERT INTO user_devices (
           user_id, device_key, display_name, platform
         )
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, device_key)
         DO UPDATE SET
           display_name = COALESCE(EXCLUDED.display_name, user_devices.display_name),
           platform = EXCLUDED.platform,
           last_seen_at = NOW(),
           revoked_at = NULL
         RETURNING id, display_name, platform`,
        [
          user.id,
          parsed.data.deviceKey,
          parsed.data.displayName ?? null,
          parsed.data.platform
        ]
      )
      const device = deviceResult.rows[0]
      if (!device) throw new Error('Device creation failed.')

      const sessionId = randomUUID()
      const familyId = randomUUID()
      const refreshToken = generateRefreshToken()
      const accessToken = await issueAccessToken({
        userId: user.id,
        deviceId: device.id,
        sessionId
      }, options.accessTokenSecret)

      await client.query(
        `INSERT INTO auth_refresh_sessions (
           id, user_id, device_id, token_hash, family_id, expires_at
         )
         VALUES ($1, $2, $3, $4, $5, NOW() + ($6 * INTERVAL '1 second'))`,
        [
          sessionId,
          user.id,
          device.id,
          hashRefreshToken(refreshToken),
          familyId,
          REFRESH_TOKEN_TTL_SECONDS
        ]
      )

      await client.query('COMMIT')

      const useWebCookie = parsed.data.platform === 'web' &&
        parsed.data.cookieSession === true &&
        isTrustedWebOrigin(request, options)
      if (useWebCookie) {
        setWebRefreshCookie(reply, refreshToken, REFRESH_TOKEN_TTL_SECONDS)
      }

      return reply.code(200).send({
        ok: true,
        tokenType: 'Bearer',
        refreshMode: useWebCookie ? 'cookie' : 'body',
        accessToken,
        ...(useWebCookie ? {} : { refreshToken }),
        accessExpiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
        refreshExpiresInSeconds: REFRESH_TOKEN_TTL_SECONDS,
        user: {
          id: user.id,
          phone: user.phone_e164
        },
        device: {
          id: device.id,
          displayName: device.display_name,
          platform: device.platform
        }
      })
    } catch {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error('OTP verification transaction failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    } finally {
      client.release()
    }
  })

  app.post('/v1/auth/refresh', async (request, reply) => {
    const parsed = refreshSchema.safeParse(request.body ?? {})
    if (!parsed.success) {
      if (isTrustedWebOrigin(request, options)) clearWebRefreshCookie(reply)
      return invalidRefresh(reply)
    }

    const credential = refreshCredential(request, options, parsed.data.refreshToken)
    const rejectRefresh = () => {
      if (credential.cookieMode) clearWebRefreshCookie(reply)
      return invalidRefresh(reply)
    }
    if (!credential.token || !isRefreshTokenFormatValid(credential.token)) {
      if (isTrustedWebOrigin(request, options)) clearWebRefreshCookie(reply)
      return rejectRefresh()
    }
    const refreshToken = credential.token

    const client = await pool.connect()
    try {
      await client.query('BEGIN')

      // Account-level lock serializes refresh with logout-all and device revocation.
      // Acquire it before locking the individual session row to keep one lock order.
      const ownerResult = await client.query<{ user_id: string }>(
        `SELECT u.id AS user_id
         FROM auth_refresh_sessions s
         JOIN app_users u ON u.id = s.user_id
         WHERE s.token_hash = $1
         FOR UPDATE OF u`,
        [hashRefreshToken(refreshToken)]
      )
      const owner = ownerResult.rows[0]
      if (!owner) {
        await client.query('COMMIT')
        return rejectRefresh()
      }

      const sessionResult = await client.query<{
        id: string
        user_id: string
        device_id: string
        family_id: string
        expires_at: Date
        family_issued_at: Date
        revoked_at: Date | null
        user_status: string
        device_revoked_at: Date | null
      }>(
        `SELECT
           s.id, s.user_id, s.device_id, s.family_id, s.expires_at,
           (SELECT MIN(root.issued_at)
            FROM auth_refresh_sessions root
            WHERE root.family_id = s.family_id) AS family_issued_at,
           s.revoked_at, u.status AS user_status, d.revoked_at AS device_revoked_at
         FROM auth_refresh_sessions s
         JOIN app_users u ON u.id = s.user_id
         JOIN user_devices d ON d.id = s.device_id
         WHERE s.token_hash = $1
         FOR UPDATE OF s`,
        [hashRefreshToken(refreshToken)]
      )
      const session = sessionResult.rows[0]

      if (!session) {
        await client.query('COMMIT')
        return rejectRefresh()
      }

      if (session.revoked_at) {
        await client.query(
          `UPDATE auth_refresh_sessions
           SET revoked_at = COALESCE(revoked_at, NOW()),
               revoke_reason = COALESCE(revoke_reason, 'refresh_token_reuse')
           WHERE family_id = $1`,
          [session.family_id]
        )
        await client.query('COMMIT')
        return rejectRefresh()
      }

      if (
        new Date(session.expires_at).getTime() <= Date.now() ||
        new Date(session.family_issued_at).getTime() + REFRESH_FAMILY_MAX_AGE_SECONDS * 1000 <= Date.now() ||
        session.user_status !== 'active' ||
        session.device_revoked_at
      ) {
        await client.query(
          `UPDATE auth_refresh_sessions
           SET revoked_at = NOW(), revoke_reason = 'session_invalid'
           WHERE family_id = $1 AND revoked_at IS NULL`,
          [session.family_id]
        )
        await client.query('COMMIT')
        return rejectRefresh()
      }

      const nextSessionId = randomUUID()
      const nextRefreshToken = generateRefreshToken()
      const accessToken = await issueAccessToken({
        userId: session.user_id,
        deviceId: session.device_id,
        sessionId: nextSessionId
      }, options.accessTokenSecret)

      // Insert the replacement before linking the old row to it (FK constraint).
      await client.query(
        `INSERT INTO auth_refresh_sessions (
           id, user_id, device_id, token_hash, family_id, expires_at
         )
         VALUES ($1, $2, $3, $4, $5, NOW() + ($6 * INTERVAL '1 second'))`,
        [
          nextSessionId,
          session.user_id,
          session.device_id,
          hashRefreshToken(nextRefreshToken),
          session.family_id,
          REFRESH_TOKEN_TTL_SECONDS
        ]
      )

      await client.query(
        `UPDATE auth_refresh_sessions
         SET revoked_at = NOW(),
             revoke_reason = 'rotated',
             replaced_by_session_id = $2,
             last_used_at = NOW()
         WHERE id = $1`,
        [session.id, nextSessionId]
      )

      await client.query(
        'UPDATE user_devices SET last_seen_at = NOW() WHERE id = $1',
        [session.device_id]
      )
      await client.query('COMMIT')

      const familyRemainingSeconds = Math.max(0, Math.floor(
        (new Date(session.family_issued_at).getTime() + REFRESH_FAMILY_MAX_AGE_SECONDS * 1000 - Date.now()) / 1000
      ))

      if (credential.cookieMode) {
        setWebRefreshCookie(reply, nextRefreshToken, Math.min(REFRESH_TOKEN_TTL_SECONDS, familyRemainingSeconds))
      }

      return reply.code(200).send({
        ok: true,
        tokenType: 'Bearer',
        refreshMode: credential.cookieMode ? 'cookie' : 'body',
        accessToken,
        ...(credential.cookieMode ? {} : { refreshToken: nextRefreshToken }),
        accessExpiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
        refreshExpiresInSeconds: Math.min(REFRESH_TOKEN_TTL_SECONDS, familyRemainingSeconds)
      })
    } catch {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error('Refresh token transaction failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    } finally {
      client.release()
    }
  })


  app.get('/v1/auth/me', { preHandler: requireSession }, async request => {
    const auth = request.auth
    if (!auth) return { ok: false, error: 'authentication_required' }

    const result = await pool.query<{
      id: string
      phone_e164: string
      created_at: Date
      device_id: string
      display_name: string | null
      platform: 'web' | 'android'
    }>(
      `SELECT
         u.id,
         u.phone_e164,
         u.created_at,
         d.id AS device_id,
         d.display_name,
         d.platform
       FROM app_users u
       JOIN user_devices d ON d.id = $2 AND d.user_id = u.id
       WHERE u.id = $1
         AND u.status = 'active'
         AND d.revoked_at IS NULL`,
      [auth.userId, auth.deviceId]
    )
    const user = result.rows[0]
    if (!user) return { ok: false, error: 'authentication_required' }

    return {
      ok: true,
      user: {
        id: user.id,
        phone: user.phone_e164,
        createdAt: user.created_at
      },
      currentDeviceId: auth.deviceId,
      device: {
        id: user.device_id,
        displayName: user.display_name,
        platform: user.platform
      }
    }
  })

  app.get('/v1/auth/devices', { preHandler: requireSession }, async request => {
    const auth = request.auth
    if (!auth) return { ok: false, error: 'authentication_required' }

    const result = await pool.query<{
      id: string
      display_name: string | null
      platform: 'web' | 'android'
      created_at: Date
      last_seen_at: Date
    }>(
      `SELECT id, display_name, platform, created_at, last_seen_at
       FROM user_devices
       WHERE user_id = $1 AND revoked_at IS NULL
       ORDER BY last_seen_at DESC`,
      [auth.userId]
    )

    return {
      ok: true,
      devices: result.rows.map(device => ({
        id: device.id,
        displayName: device.display_name,
        platform: device.platform,
        createdAt: device.created_at,
        lastSeenAt: device.last_seen_at,
        current: device.id === auth.deviceId
      }))
    }
  })

  app.delete('/v1/auth/devices/:deviceId', { preHandler: requireSession }, async (request, reply) => {
    const auth = request.auth
    if (!auth) return invalidRefresh(reply)

    const params = z.object({ deviceId: z.string().uuid() }).safeParse(request.params)
    if (!params.success) return invalidBody(reply)

    const client = await pool.connect()
    try {
      await client.query('BEGIN')

      // Match refresh/logout-all lock ordering: account first, then device/session rows.
      const account = await client.query<{ id: string }>(
        `SELECT id
         FROM app_users
         WHERE id = $1 AND status = 'active'
         FOR UPDATE`,
        [auth.userId]
      )
      if (!account.rows[0]) {
        await client.query('ROLLBACK')
        return invalidRefresh(reply)
      }

      const revoked = await client.query(
        `UPDATE user_devices
         SET revoked_at = NOW()
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
        [params.data.deviceId, auth.userId]
      )

      if (revoked.rowCount !== 1) {
        await client.query('ROLLBACK')
        return reply.code(404).send({ ok: false, error: 'device_not_found' })
      }

      await client.query(
        `UPDATE auth_refresh_sessions
         SET revoked_at = NOW(), revoke_reason = 'device_revoked'
         WHERE device_id = $1 AND revoked_at IS NULL`,
        [params.data.deviceId]
      )
      await client.query('COMMIT')
      return reply.code(200).send({ ok: true })
    } catch {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error('Device revocation failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    } finally {
      client.release()
    }
  })

  app.post('/v1/auth/logout-all', { preHandler: requireSession }, async (request, reply) => {
    const auth = request.auth
    if (!auth) return invalidRefresh(reply)

    const client = await pool.connect()
    try {
      await client.query('BEGIN')

      // Refresh and device revocation acquire this same account lock first.
      // The UPDATE therefore sees any replacement session created by a
      // refresh that completed before logout-all acquired the lock.
      const account = await client.query<{ id: string }>(
        `SELECT id
         FROM app_users
         WHERE id = $1 AND status = 'active'
         FOR UPDATE`,
        [auth.userId]
      )
      if (!account.rows[0]) {
        await client.query('ROLLBACK')
        return invalidRefresh(reply)
      }

      await client.query(
        `UPDATE auth_refresh_sessions
         SET revoked_at = NOW(), revoke_reason = 'logout_all'
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [auth.userId]
      )

      await client.query('COMMIT')
      if (isTrustedWebOrigin(request, options)) clearWebRefreshCookie(reply)
      return { ok: true }
    } catch {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error('Logout-all transaction failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    } finally {
      client.release()
    }
  })

  app.post('/v1/auth/logout', async (request, reply) => {
    const parsed = refreshSchema.safeParse(request.body ?? {})
    if (!parsed.success) return invalidRefresh(reply)

    const credential = refreshCredential(request, options, parsed.data.refreshToken)
    if (!credential.token || !isRefreshTokenFormatValid(credential.token)) {
      if (isTrustedWebOrigin(request, options)) clearWebRefreshCookie(reply)
      return invalidRefresh(reply)
    }
    const refreshToken = credential.token

    // Serialize logout with refresh on the original session row. Read the
    // family in one statement, then revoke it in a second statement so a
    // replacement committed while this SELECT waited is visible at
    // READ COMMITTED isolation.
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const target = await client.query<{ family_id: string }>(
        `SELECT family_id
         FROM auth_refresh_sessions
         WHERE token_hash = $1
         FOR UPDATE`,
        [hashRefreshToken(refreshToken)]
      )

      const familyId = target.rows[0]?.family_id
      if (familyId) {
        await client.query(
          `UPDATE auth_refresh_sessions
           SET revoked_at = COALESCE(revoked_at, NOW()),
               revoke_reason = COALESCE(revoke_reason, 'logout')
           WHERE family_id = $1 AND revoked_at IS NULL`,
          [familyId]
        )
      }

      await client.query('COMMIT')
    } catch {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error('Logout transaction failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    } finally {
      client.release()
    }

    if (credential.cookieMode) clearWebRefreshCookie(reply)
    return reply.code(200).send({ ok: true })
  })
}
