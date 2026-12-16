import type {
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler
} from 'fastify'
import type { Pool } from 'pg'
import type { AccessTokenClaims } from './tokens.js'
import { verifyAccessToken } from './tokens.js'
import { REFRESH_FAMILY_MAX_AGE_SECONDS } from './tokens.js'

declare module 'fastify' {
  interface FastifyRequest {
    auth: AccessTokenClaims | null
  }
}

function unauthorized(reply: FastifyReply) {
  return reply.code(401).send({ ok: false, error: 'authentication_required' })
}

export function createSessionGuard(
  pool: Pool,
  accessTokenSecret: string
): preHandlerHookHandler {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const authorization = request.headers.authorization
    if (!authorization) return unauthorized(reply)

    const match = /^Bearer ([A-Za-z0-9._~-]+)$/i.exec(authorization)
    if (!match) return unauthorized(reply)

    let claims: AccessTokenClaims
    try {
      claims = await verifyAccessToken(match[1], accessTokenSecret)
    } catch {
      return unauthorized(reply)
    }

    try {
      const result = await pool.query<{ active: boolean }>(
        `SELECT EXISTS (
           SELECT 1
           FROM auth_refresh_sessions s
           JOIN app_users u ON u.id = s.user_id
           JOIN user_devices d ON d.id = s.device_id
           WHERE s.id = $1
             AND s.user_id = $2
             AND s.device_id = $3
             AND s.revoked_at IS NULL
             AND s.expires_at > NOW()
             AND u.status = 'active'
             AND d.revoked_at IS NULL
             AND (SELECT MIN(root.issued_at)
                  FROM auth_refresh_sessions root
                  WHERE root.family_id = s.family_id)
                 > NOW() - ($4 * INTERVAL '1 second')
         ) AS active`,
        [
          claims.sessionId,
          claims.userId,
          claims.deviceId,
          REFRESH_FAMILY_MAX_AGE_SECONDS
        ]
      )

      if (result.rows[0]?.active !== true) {
        return unauthorized(reply)
      }
    } catch {
      request.log.error('Access session validation failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    }

    request.auth = claims
  }
}
