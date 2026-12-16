
import Fastify, { type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import type pg from 'pg'
import { loadConfig, type AppConfig } from './config.js'
import { createPool } from './db.js'
import { registerAuthRoutes } from './auth/routes.js'
import { registerSyncRoutes } from './sync/routes.js'
import type { SmsProvider } from './auth/sms-provider.js'

const API_VERSION = '0.1.0'

type AuthOptions = {
  otpPepper: string
  accessTokenSecret: string
  smsProvider: SmsProvider
  webSessionCookieOrigin?: string
}

type BuildAppOptions = {
  config?: AppConfig
  pool?: pg.Pool
  auth?: AuthOptions
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const config = options.config ?? loadConfig()
  const pool = options.pool ?? createPool(config)
  const ownsPool = Boolean(pool && !options.pool)

  if (options.auth && !pool) {
    throw new Error('A PostgreSQL connection is required to enable authentication.')
  }

  const app = Fastify({
    logger: {
      level: config.nodeEnv === 'production' ? 'info' : 'debug',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.body.otp',
          'req.body.code',
          'req.body.password',
          'req.body.refreshToken'
        ],
        censor: '[REDACTED]'
      }
    },
    trustProxy: config.trustProxy.length > 0 ? config.trustProxy : false,
    bodyLimit: 256 * 1024,
    requestTimeout: 15000
  })

  const allowedOrigins = new Set(config.corsOrigins)

  app.register(helmet)
  app.register(cors, {
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    maxAge: 600,
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true)
        return
      }
      callback(new Error('Origin is not allowed.'), false)
    }
  })
  app.register(rateLimit, {
    global: true,
    max: config.rateLimitMax,
    timeWindow: config.rateLimitWindowMs,
    errorResponseBuilder: () => ({
      ok: false,
      error: 'too_many_requests'
    })
  })

  // Planner records, account profiles and session responses are private.
  // Make non-caching an API/server guarantee rather than relying on fetch callers.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('Pragma', 'no-cache')
    return payload
  })

  app.get('/health/live', async () => ({
    ok: true,
    service: 'navanote-api',
    version: API_VERSION
  }))

  app.get('/health/ready', async (_request, reply) => {
    if (!pool) {
      return reply.code(503).send({
        ok: false,
        service: 'navanote-api',
        status: 'not_ready'
      })
    }

    try {
      await pool.query('SELECT 1')
      return {
        ok: true,
        service: 'navanote-api',
        status: 'ready'
      }
    } catch {
      app.log.warn('Database readiness check failed.')
      return reply.code(503).send({
        ok: false,
        service: 'navanote-api',
        status: 'not_ready'
      })
    }
  })

  if (options.auth && pool) {
    registerAuthRoutes(app, pool, options.auth)
    registerSyncRoutes(app, pool, options.auth.accessTokenSecret)
  }

  app.addHook('onClose', async () => {
    if (ownsPool && pool) await pool.end()
  })

  return app
}
