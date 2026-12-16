import { afterEach, describe, expect, it } from 'vitest'
import type pg from 'pg'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import type { AppConfig } from '../src/config.js'

const testConfig: AppConfig = {
  nodeEnv: 'test',
  host: '127.0.0.1',
  port: 8787,
  databaseSsl: false,
  corsOrigins: ['https://localhost', 'http://localhost:5173'],
  trustProxy: [],
  rateLimitMax: 120,
  rateLimitWindowMs: 60000
}

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('health endpoints', () => {
  it('serves liveness without requiring a database', async () => {
    app = buildApp({ config: testConfig })

    const response = await app.inject({
      method: 'GET',
      url: '/health/live'
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      ok: true,
      service: 'navanote-api',
      version: '0.1.0'
    })
  })

  it('marks API responses as non-cacheable on the server', async () => {
    app = buildApp({ config: testConfig })

    const response = await app.inject({
      method: 'GET',
      url: '/health/live'
    })

    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.headers.pragma).toBe('no-cache')
  })

  it('reports not-ready when the database is not configured', async () => {
    app = buildApp({ config: testConfig })

    const response = await app.inject({
      method: 'GET',
      url: '/health/ready'
    })

    expect(response.statusCode).toBe(503)
    expect(response.json()).toMatchObject({
      ok: false,
      status: 'not_ready'
    })
  })

  it('reports ready only after a successful database query', async () => {
    const fakePool = {
      query: async () => ({ rows: [{ result: 1 }], rowCount: 1 })
    } as unknown as pg.Pool

    app = buildApp({ config: testConfig, pool: fakePool })

    const response = await app.inject({
      method: 'GET',
      url: '/health/ready'
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      ok: true,
      status: 'ready'
    })
  })

  it('does not report ready when the database query fails', async () => {
    const fakePool = {
      query: async () => {
        throw new Error('database unavailable')
      }
    } as unknown as pg.Pool

    app = buildApp({ config: testConfig, pool: fakePool })

    const response = await app.inject({
      method: 'GET',
      url: '/health/ready'
    })

    expect(response.statusCode).toBe(503)
    expect(response.json()).toMatchObject({
      ok: false,
      status: 'not_ready'
    })
  })
})
