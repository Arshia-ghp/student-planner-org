import { describe, expect, it } from 'vitest'
import { normalizePhoneToE164 } from '../src/auth/phone.js'
import {
  generateOtp,
  hashOtp,
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_REQUESTS_PER_HOUR,
  OTP_RESEND_SECONDS,
  OTP_TTL_SECONDS,
  verifyOtp
} from '../src/auth/otp.js'

const pepper = 'test-only-pepper-with-at-least-32-characters'

describe('Iranian phone normalization', () => {
  it('normalizes local mobile numbers', () => {
    expect(normalizePhoneToE164('09123456789')).toBe('+989123456789')
    expect(normalizePhoneToE164('9123456789')).toBe('+989123456789')
  })

  it('normalizes Persian and Arabic digits', () => {
    expect(normalizePhoneToE164('۰۹۱۲۳۴۵۶۷۸۹')).toBe('+989123456789')
    expect(normalizePhoneToE164('٠٩١٢٣٤٥٦٧٨٩')).toBe('+989123456789')
  })

  it('normalizes international Iranian input and formatting', () => {
    expect(normalizePhoneToE164('0098 912 345 6789')).toBe('+989123456789')
    expect(normalizePhoneToE164('+98 (912) 345-6789')).toBe('+989123456789')
  })

  it('accepts explicit E.164 numbers for other countries', () => {
    expect(normalizePhoneToE164('+447700900123')).toBe('+447700900123')
  })

  it('rejects malformed or ambiguous national formats', () => {
    expect(() => normalizePhoneToE164('12345')).toThrow()
    expect(() => normalizePhoneToE164('02112345678')).toThrow()
    expect(() => normalizePhoneToE164('+0123456789')).toThrow()
  })
})

describe('OTP cryptography and policy', () => {
  it('generates six-digit codes including leading zeroes', () => {
    for (let index = 0; index < 100; index += 1) {
      expect(generateOtp()).toMatch(/^\d{6}$/)
    }
    expect(OTP_LENGTH).toBe(6)
  })

  it('hashes codes with a keyed HMAC and verifies them', () => {
    const code = '004281'
    const digest = hashOtp(code, pepper)

    expect(digest).toMatch(/^[a-f0-9]{64}$/)
    expect(verifyOtp(code, digest, pepper)).toBe(true)
    expect(verifyOtp('004282', digest, pepper)).toBe(false)
    expect(verifyOtp(code, digest, 'a-different-pepper-with-more-than-32-chars')).toBe(false)
  })

  it('rejects invalid codes and weak peppers', () => {
    expect(() => hashOtp('4281', pepper)).toThrow()
    expect(() => hashOtp('123456', 'weak')).toThrow()
    expect(verifyOtp('abcdef', 'not-a-hash', pepper)).toBe(false)
  })

  it('keeps expiry and retry limits explicit', () => {
    expect(OTP_TTL_SECONDS).toBe(180)
    expect(OTP_RESEND_SECONDS).toBe(60)
    expect(OTP_MAX_ATTEMPTS).toBe(5)
    expect(OTP_MAX_REQUESTS_PER_HOUR).toBe(5)
  })
})
