import { z } from 'zod'

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  DATABASE_URL: z.string().trim().url().optional(),
  DATABASE_SSL: z.enum(['disable', 'require']).default('disable'),
  CORS_ORIGINS: z.string().trim().min(1).default(
    'http://localhost:5173,http://127.0.0.1:5173,https://localhost,https://arshia-ghp.github.io'
  ),
  WEB_SESSION_COOKIE_ORIGIN: z.string().trim().default(''),
  TRUST_PROXY_CIDRS: z.string().default(''),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  OTP_PEPPER: z.string().min(32).optional(),
  ACCESS_TOKEN_SECRET: z.string().min(32).optional(),
  SMS_PROVIDER: z.enum(['ghasedak', 'kavenegar']).optional(),
  SMS_API_KEY: z.string().trim().min(1).optional(),
  SMS_TEMPLATE_NAME: z.string().trim().min(1).optional()
}).superRefine((value, context) => {
  if (value.NODE_ENV === 'production' && !value.DATABASE_URL) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DATABASE_URL'],
      message: 'DATABASE_URL is required in production.'
    })
  }

  const authValues = [
    value.OTP_PEPPER,
    value.ACCESS_TOKEN_SECRET,
    value.SMS_PROVIDER,
    value.SMS_API_KEY,
    value.SMS_TEMPLATE_NAME
  ]
  const authConfigured = authValues.some(Boolean)
  const authComplete = authValues.every(Boolean)

  if (authConfigured && !authComplete) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['SMS_PROVIDER'],
      message: 'OTP_PEPPER, ACCESS_TOKEN_SECRET, SMS_PROVIDER, SMS_API_KEY and SMS_TEMPLATE_NAME must be configured together.'
    })
  }

  if (value.NODE_ENV === 'production' && !authComplete) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['SMS_PROVIDER'],
      message: 'Production requires complete OTP and SMS provider configuration.'
    })
  }
})

export type AppConfig = {
  nodeEnv: 'development' | 'test' | 'production'
  host: string
  port: number
  databaseUrl?: string
  databaseSsl: boolean
  corsOrigins: string[]
  webSessionCookieOrigin?: string
  trustProxy: string[]
  rateLimitMax: number
  rateLimitWindowMs: number
  otpPepper?: string
  accessTokenSecret?: string
  smsProvider?: 'ghasedak' | 'kavenegar'
  smsApiKey?: string
  smsTemplateName?: string
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const value = environmentSchema.parse(source)
  const corsOrigins = value.CORS_ORIGINS
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)

  if (corsOrigins.length === 0) {
    throw new Error('CORS_ORIGINS must contain at least one explicit origin.')
  }

  if (corsOrigins.includes('*')) {
    throw new Error('Wildcard CORS origins are not permitted.')
  }

  let webSessionCookieOrigin: string | undefined
  if (value.WEB_SESSION_COOKIE_ORIGIN) {
    let parsedOrigin: URL
    try {
      parsedOrigin = new URL(value.WEB_SESSION_COOKIE_ORIGIN)
    } catch {
      throw new Error('WEB_SESSION_COOKIE_ORIGIN must be a valid HTTPS origin.')
    }
    if (
      parsedOrigin.protocol !== 'https:' ||
      parsedOrigin.origin !== value.WEB_SESSION_COOKIE_ORIGIN ||
      !corsOrigins.includes(parsedOrigin.origin)
    ) {
      throw new Error('WEB_SESSION_COOKIE_ORIGIN must be an exact HTTPS origin listed in CORS_ORIGINS.')
    }
    webSessionCookieOrigin = parsedOrigin.origin
  }

  const trustProxy = value.TRUST_PROXY_CIDRS
    .split(',')
    .map(address => address.trim())
    .filter(Boolean)

  return {
    nodeEnv: value.NODE_ENV,
    host: value.HOST,
    port: value.PORT,
    databaseUrl: value.DATABASE_URL,
    databaseSsl: value.DATABASE_SSL === 'require',
    corsOrigins,
    webSessionCookieOrigin,
    trustProxy,
    rateLimitMax: value.RATE_LIMIT_MAX,
    rateLimitWindowMs: value.RATE_LIMIT_WINDOW_MS,
    otpPepper: value.OTP_PEPPER,
    accessTokenSecret: value.ACCESS_TOKEN_SECRET,
    smsProvider: value.SMS_PROVIDER,
    smsApiKey: value.SMS_API_KEY,
    smsTemplateName: value.SMS_TEMPLATE_NAME
  }
}
