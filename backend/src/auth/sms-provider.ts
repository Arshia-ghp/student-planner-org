export type OtpSmsMessage = {
  to: string
  code: string
  expiresInSeconds: number
}

export interface SmsProvider {
  /**
   * Implementations must never persist or log OTP values.
   * A provider failure must reject so the challenge can be invalidated.
   */
  sendOtp(message: OtpSmsMessage): Promise<void>
}

export class SmsDeliveryError extends Error {
  constructor(message = 'ارسال پیامک ناموفق بود.') {
    super(message)
    this.name = 'SmsDeliveryError'
  }
}
