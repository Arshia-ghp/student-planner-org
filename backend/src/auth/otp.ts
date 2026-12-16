import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'

export const OTP_LENGTH = 6
export const OTP_TTL_SECONDS = 180
export const OTP_RESEND_SECONDS = 60
export const OTP_MAX_ATTEMPTS = 5
export const OTP_MAX_REQUESTS_PER_HOUR = 5

export function generateOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(OTP_LENGTH, '0')
}

export function hashOtp(code: string, pepper: string): string {
  if (pepper.length < 32) {
    throw new Error('OTP_PEPPER must contain at least 32 characters.')
  }
  if (!/^\d{6}$/.test(code)) {
    throw new Error('OTP must contain exactly six ASCII digits.')
  }

  return createHmac('sha256', pepper)
    .update(`navanote:otp:v1:${code}`, 'utf8')
    .digest('hex')
}

export function verifyOtp(code: string, expectedHash: string, pepper: string): boolean {
  if (!/^\d{6}$/.test(code) || !/^[a-f0-9]{64}$/i.test(expectedHash)) {
    return false
  }

  const actual = Buffer.from(hashOtp(code, pepper), 'hex')
  const expected = Buffer.from(expectedHash, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
