import type { AppConfig } from '../../config.js'
import { GhasedakSmsProvider } from './providers/ghasedak.js'
import { KavenegarSmsProvider } from './providers/kavenegar.js'
import type { SmsProvider } from './sms-provider.js'

export function createSmsProvider(config: AppConfig): SmsProvider | undefined {
  if (
    !config.smsProvider ||
    !config.smsApiKey ||
    !config.smsTemplateName
  ) {
    return undefined
  }

  if (config.smsProvider === 'ghasedak') {
    return new GhasedakSmsProvider({
      apiKey: config.smsApiKey,
      templateName: config.smsTemplateName
    })
  }

  return new KavenegarSmsProvider({
    apiKey: config.smsApiKey,
    templateName: config.smsTemplateName
  })
}
