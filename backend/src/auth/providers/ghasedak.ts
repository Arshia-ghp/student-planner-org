import { SmsDeliveryError, type OtpSmsMessage, type SmsProvider } from '../sms-provider.js'

export type FetchLike = typeof fetch

export type GhasedakSmsConfig = {
  apiKey: string
  templateName: string
  timeoutMs?: number
}

type GhasedakResponse = {
  IsSuccess?: boolean
  StatusCode?: number | string
}

export class GhasedakSmsProvider implements SmsProvider {
  private readonly timeoutMs: number

  constructor(
    private readonly config: GhasedakSmsConfig,
    private readonly fetcher: FetchLike = fetch
  ) {
    if (!config.apiKey.trim() || !config.templateName.trim()) {
      throw new Error('Ghasedak API key and approved OTP template are required.')
    }
    this.timeoutMs = config.timeoutMs ?? 10000
  }

  async sendOtp(message: OtpSmsMessage): Promise<void> {
    try {
      const response = await this.fetcher(
        'https://gateway.ghasedak.me/rest/api/v1/WebService/SendOtpWithParams',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ApiKey: this.config.apiKey
          },
          body: JSON.stringify({
            receptors: [message.to],
            templateName: this.config.templateName,
            param1: message.code
          }),
          signal: AbortSignal.timeout(this.timeoutMs)
        }
      )

      const result = await response.json().catch(() => null) as GhasedakResponse | null
      if (!response.ok || result?.IsSuccess !== true || Number(result.StatusCode) !== 200) {
        throw new SmsDeliveryError()
      }
    } catch (error) {
      if (error instanceof SmsDeliveryError) throw error
      throw new SmsDeliveryError()
    }
  }
}
