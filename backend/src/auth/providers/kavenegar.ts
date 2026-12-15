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
  return phoneE164.startsWith('+') ? `00${phoneE164.slice(1)}` : phoneE164
}

export class KavenegarSmsProvider implements SmsProvider {
  private readonly timeoutMs: number

  constructor(
    private readonly config: KavenegarSmsConfig,
    private readonly fetcher: FetchLike = fetch
  ) {
    if (!config.apiKey.trim() || !config.templateName.trim()) {
      throw new Error('Kavenegar API key and approved OTP template are required.')
    }
    this.timeoutMs = config.timeoutMs ?? 10000
  }

  async sendOtp(message: OtpSmsMessage): Promise<void> {
    const endpoint = new URL(
      `https://api.kavenegar.com/v1/${encodeURIComponent(this.config.apiKey)}/verify/lookup.json`
    )
    const body = new URLSearchParams({
      receptor: toKavenegarReceptor(message.to),
      token: message.code,
      template: this.config.templateName,
      type: 'sms'
    })

    try {
      const response = await this.fetcher(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(this.timeoutMs)
      })

      const result = await response.json().catch(() => null) as KavenegarResponse | null
      if (!response.ok || Number(result?.return?.status) !== 200) {
        throw new SmsDeliveryError()
      }
    } catch (error) {
      if (error instanceof SmsDeliveryError) throw error
      throw new SmsDeliveryError()
    }
  }
}
