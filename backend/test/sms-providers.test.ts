import { describe, expect, it, vi } from 'vitest'
import { GhasedakSmsProvider } from '../src/auth/providers/ghasedak.js'
import { KavenegarSmsProvider } from '../src/auth/providers/kavenegar.js'
import { SmsDeliveryError, type OtpSmsMessage } from '../src/auth/sms-provider.js'
import type { FetchLike } from '../src/auth/providers/ghasedak.js'

const message: OtpSmsMessage = {
  to: '+989123456789',
  code: '004281',
  expiresInSeconds: 180
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('Ghasedak SMS adapter', () => {
  it('sends a parameterized OTP request', async () => {
    const fetcher = vi.fn<FetchLike>().mockResolvedValue(
      jsonResponse({ IsSuccess: true, StatusCode: 200 })
    )
    const provider = new GhasedakSmsProvider({
      apiKey: 'test-ghasedak-api-key',
      templateName: 'navanote_login'
    }, fetcher)

    await provider.sendOtp(message)

    expect(fetcher).toHaveBeenCalledOnce()
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toBe(
      'https://gateway.ghasedak.me/rest/api/v1/WebService/SendOtpWithParams'
    )
    expect(new Headers(init?.headers).get('ApiKey')).toBe('test-ghasedak-api-key')
    expect(JSON.parse(String(init?.body))).toEqual({
      receptors: ['+989123456789'],
      templateName: 'navanote_login',
      param1: '004281'
    })
  })

  it('rejects provider-level failures with a sanitized error', async () => {
    const fetcher = vi.fn<FetchLike>().mockResolvedValue(
      jsonResponse({ IsSuccess: false, StatusCode: 401, Message: 'private detail' })
    )
    const provider = new GhasedakSmsProvider({
      apiKey: 'test-key',
      templateName: 'navanote_login'
    }, fetcher)

    await expect(provider.sendOtp(message)).rejects.toBeInstanceOf(SmsDeliveryError)
  })
})

describe('Kavenegar SMS adapter', () => {
  it('uses Verify Lookup with an international receiver in 00 format', async () => {
    const fetcher = vi.fn<FetchLike>().mockResolvedValue(
      jsonResponse({ return: { status: 200 } })
    )
    const provider = new KavenegarSmsProvider({
      apiKey: 'test-kavenegar-api-key',
      templateName: 'navanote_login'
    }, fetcher)

    await provider.sendOtp(message)

    expect(fetcher).toHaveBeenCalledOnce()
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toBe(
      'https://api.kavenegar.com/v1/test-kavenegar-api-key/verify/lookup.json'
    )
    expect(init?.method).toBe('POST')
    const body = new URLSearchParams(String(init?.body))
    expect(body.get('receptor')).toBe('00989123456789')
    expect(body.get('token')).toBe('004281')
    expect(body.get('template')).toBe('navanote_login')
    expect(body.get('type')).toBe('sms')
  })

  it('rejects provider failures without returning raw provider data', async () => {
    const fetcher = vi.fn<FetchLike>().mockResolvedValue(
      jsonResponse({ return: { status: 418, message: 'private detail' } })
    )
    const provider = new KavenegarSmsProvider({
      apiKey: 'test-key',
      templateName: 'navanote_login'
    }, fetcher)

    await expect(provider.sendOtp(message)).rejects.toBeInstanceOf(SmsDeliveryError)
  })
})
