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
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000)
}).superRefine((value, context) => {
  if (value.NODE_ENV === 'production' && !value.DATABASE_URL) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DATABASE_URL'],
      message: 'DATABASE_URL is required in production.'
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
  rateLimitMax: number
  rateLimitWindowMs: number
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

  return {
    nodeEnv: value.NODE_ENV,
    host: value.HOST,
    port: value.PORT,
    databaseUrl: value.DATABASE_URL,
    databaseSsl: value.DATABASE_SSL === 'require',
    corsOrigins,
    rateLimitMax: value.RATE_LIMIT_MAX,
    rateLimitWindowMs: value.RATE_LIMIT_WINDOW_MS
  }
}
