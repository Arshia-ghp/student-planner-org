import { describe, expect, it } from 'vitest'
import {
  generateRefreshToken,
  hashRefreshToken,
  isRefreshTokenFormatValid,
  issueAccessToken,
  verifyAccessToken
} from '../src/auth/tokens.js'

const secret = 'token-integration-test-secret-with-32-bytes'

describe('session tokens', () => {
  it('issues verifiable short-lived access JWTs bound to user, device and session', async () => {
    const claims = {
      userId: '11111111-1111-4111-8111-111111111111',
      deviceId: '22222222-2222-4222-8222-222222222222',
      sessionId: '33333333-3333-4333-8333-333333333333'
    }
    const token = await issueAccessToken(claims, secret)

    await expect(verifyAccessToken(token, secret)).resolves.toEqual(claims)
    await expect(verifyAccessToken(token, 'a-different-secret-with-at-least-32-chars')).rejects.toThrow()
  })

  it('generates opaque refresh tokens and stores only one-way hashes', () => {
    const first = generateRefreshToken()
    const second = generateRefreshToken()

    expect(first).not.toBe(second)
    expect(isRefreshTokenFormatValid(first)).toBe(true)
    expect(hashRefreshToken(first)).toHaveLength(32)
    expect(hashRefreshToken(first).equals(hashRefreshToken(second))).toBe(false)
    expect(isRefreshTokenFormatValid('short')).toBe(false)
  })
})
