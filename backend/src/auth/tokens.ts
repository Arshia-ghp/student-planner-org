import { createHash, randomBytes } from 'node:crypto'
import { jwtVerify, SignJWT } from 'jose'

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60
export const REFRESH_FAMILY_MAX_AGE_SECONDS = 90 * 24 * 60 * 60

const TOKEN_ISSUER = 'navanote-api'
const TOKEN_AUDIENCE = 'navanote-app'

function signingKey(secret: string): Uint8Array {
  if (secret.length < 32) {
    throw new Error('ACCESS_TOKEN_SECRET must contain at least 32 characters.')
  }
  return new TextEncoder().encode(secret)
}

export type AccessTokenClaims = {
  userId: string
  deviceId: string
  sessionId: string
}

export async function issueAccessToken(
  claims: AccessTokenClaims,
  secret: string
): Promise<string> {
  return new SignJWT({
    tokenUse: 'access',
    deviceId: claims.deviceId,
    sessionId: claims.sessionId
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setSubject(claims.userId)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(signingKey(secret))
}

export async function verifyAccessToken(
  token: string,
  secret: string
): Promise<AccessTokenClaims> {
  const { payload } = await jwtVerify(token, signingKey(secret), {
    algorithms: ['HS256'],
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCE
  })

  if (
    payload.tokenUse !== 'access' ||
    typeof payload.sub !== 'string' ||
    typeof payload.deviceId !== 'string' ||
    typeof payload.sessionId !== 'string'
  ) {
    throw new Error('Invalid access token claims.')
  }

  return {
    userId: payload.sub,
    deviceId: payload.deviceId,
    sessionId: payload.sessionId
  }
}

export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashRefreshToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest()
}

export function isRefreshTokenFormatValid(token: string): boolean {
  return /^[A-Za-z0-9_-]{40,64}$/.test(token)
}
