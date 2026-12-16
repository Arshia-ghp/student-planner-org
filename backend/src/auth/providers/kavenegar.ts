import { SmsDeliveryError, type OtpSmsMessage, type SmsProvider } from '../sms-provider.js'
import type { FetchLike } from './ghasedak.js'

export type KavenegarSmsConfig = {
  apiKey: string
  templateName: string
  timeoutMs?: number
}

type KavenegarResponse = {
  return?: {
    status?: number | string
  }
}

function toKavenegarReceptor(phoneE164: string): string {
  if (!/^\\+989\\d{9}$/.test(phoneE164)) {
    throw new SmsDeliveryError()
  }
  // Kavenegar's official VerifyLookup examples use Iranian local mobile
  // numbers (09xxxxxxxxx) as the receptor.
  return `0${phoneE164.slice(3)}`
}

export class KavenegarSmsProvider implements SmsProvider {
  private readonly timeoutMs: number

  constructor(
    private readonly config: KavenegarSmsConfig,
    private readonly fetcher: FetchLike = fetch
  ) {
    if (!config.apiKey.trim() || !/^[A-Za-z0-9-]+$/.test(config.templateName)) {
      throw new Error('Kavenegar API key and a valid approved OTP template are required.')
    }
    this.timeoutMs = config.timeoutMs ?? 10000
  }

  async sendOtp(message: OtpSmsMessage): Promise<void> {
    const endpoint = new URL(
      `https://api.kavenegar.com/v1/${encodeURIComponent(this.config.apiKey)}/verify/lookup.json`
    )
    endpoint.searchParams.set('receptor', toKavenegarReceptor(message.to))
    endpoint.searchParams.set('token', message.code)
    endpoint.searchParams.set('template', this.config.templateName)
    endpoint.searchParams.set('type', 'sms')

    try {
      const response = await this.fetcher(endpoint, {
        method: 'GET',
        signal: AbortSignal.timeout(this.timeoutMs)
      })

      const result = await response.json().catch(() => null) as KavenegarResponse | null
      if (!response.ok || Number(result?.return?.status) !== 200) {
        throw new SmsDeliveryError()
      }
    } catch (error) {
      if (error instanceof SmsDeliveryError) throw error
      // The API key is part of the endpoint path. Never log this URL or raw errors.
      throw new SmsDeliveryError()
    }
  }
}
