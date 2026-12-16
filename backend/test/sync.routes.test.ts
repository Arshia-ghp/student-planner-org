import pg from 'pg'
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import type { OtpSmsMessage, SmsProvider } from '../src/auth/sms-provider.js'

const { Pool } = pg
const otpPepper = 'sync-integration-otp-pepper-with-32-characters'
const accessSecret = 'sync-integration-access-secret-with-32-characters'
const phoneA = '09123456789'
const phoneB = '09123456780'
const deliveredCodes: string[] = []

let pool: pg.Pool
let app: FastifyInstance

const smsProvider: SmsProvider = {
  sendOtp: vi.fn(async (message: OtpSmsMessage) => {
    deliveredCodes.push(message.code)
  })
}

function deviceKey(): string {
  return `device_${randomUUID().replace(/-/g, '')}`
}

async function makeApp(): Promise<FastifyInstance> {
  const config = loadConfig({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '8787',
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_SSL: 'disable',
    CORS_ORIGINS: 'http://localhost:5173,https://localhost',
    TRUST_PROXY_CIDRS: '',
    RATE_LIMIT_MAX: '1000',
    RATE_LIMIT_WINDOW_MS: '60000'
  })
  const instance = buildApp({
    config,
    pool,
    auth: {
      otpPepper,
      accessTokenSecret: accessSecret,
      smsProvider
    }
  })
  await instance.ready()
  return instance
}

async function login(phone: string) {
  const request = await app.inject({
    method: 'POST',
    url: '/v1/auth/otp/request',
    payload: { phone }
  })
  expect(request.statusCode).toBe(200)
  const code = deliveredCodes[deliveredCodes.length - 1]

  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/otp/verify',
    payload: {
      phone,
      code,
      deviceKey: deviceKey(),
      platform: 'web',
      displayName: 'Sync integration test'
    }
  })
  expect(verify.statusCode).toBe(200)
  return verify.json() as {
    accessToken: string
    refreshToken: string
    user: { id: string }
    device: { id: string }
  }
}

function authHeader(accessToken: string) {
  return { authorization: `Bearer ${accessToken}` }
}

async function push(
  accessToken: string,
  changes: Array<{ entityType: 'task' | 'class' | 'deadline'; recordId: string; payload: Record<string, unknown>; resolution?: { strategy: 'keep_local'; expectedServerVersion: string } }>,
  operationId = randomUUID()
) {
  return app.inject({
    method: 'POST',
    url: '/v1/sync/push',
    headers: authHeader(accessToken),
    payload: { operationId, changes }
  })
}

function task(id: string, updatedAt: number, patch: Record<string, unknown> = {}) {
  return {
    entityType: 'task' as const,
    recordId: id,
    payload: {
      id,
      title: 'Read digital logic chapter',
      priority: 'important',
      due: '2027-01-02',
      dueTime: '09:30',
      done: false,
      updatedAt,
      ...patch
    }
  }
}

function classEvent(id: string, updatedAt: number) {
  return {
    entityType: 'class' as const,
    recordId: id,
    payload: {
      id,
      title: 'Digital Logic',
      day: 2,
      start: '08:00',
      end: '09:30',
      color: '#3478F6',
      location: 'Room 204',
      updatedAt
    }
  }
}

function deadline(id: string, updatedAt: number) {
  return {
    entityType: 'deadline' as const,
    recordId: id,
    payload: {
      id,
      title: 'Electronics exam',
      date: '2027-01-12',
      time: '10:00',
      kind: 'exam',
      updatedAt
    }
  }
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set to run PostgreSQL sync integration tests.')
  }
  pool = new Pool({ connectionString: process.env.DATABASE_URL })
  await pool.query('SELECT 1')
})

beforeEach(async () => {
  await pool.query(`
    TRUNCATE TABLE
      sync_operations,
      sync_changes,
      planner_records,
      auth_refresh_sessions,
      user_devices,
      auth_otp_challenges,
      app_users
    RESTART IDENTITY CASCADE
  `)
  deliveredCodes.length = 0
  vi.clearAllMocks()
  app = await makeApp()
})

afterEach(async () => {
  await app.close()
})

afterAll(async () => {
  await pool.end()
})

describe('incremental planner sync', () => {
  it('pushes and pulls task, class and deadline records using a numeric-safe cursor', async () => {
    const user = await login(phoneA)
    const now = Date.now()
    const legacyClass = classEvent('class-blue-legacy', now + 2)
    legacyClass.payload.color = 'blue'
    const response = await push(user.accessToken, [
      task('task-1', now),
      classEvent('class-1', now + 1),
      legacyClass,
      deadline('deadline-1', now + 3)
    ])

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      ok: true,
      duplicate: false,
      acceptedCount: 4,
      ignoredCount: 0
    })
    expect(typeof response.json().cursor).toBe('string')

    const pull = await app.inject({
      method: 'GET',
      url: '/v1/sync/pull?cursor=0&limit=100',
      headers: authHeader(user.accessToken)
    })
    expect(pull.statusCode).toBe(200)
    expect(pull.json().changes).toHaveLength(4)
    expect(pull.json().changes.map((change: { entityType: string }) => change.entityType))
      .toEqual(['task', 'class', 'class', 'deadline'])
    expect(pull.json().changes.find((change: { recordId: string }) => change.recordId === 'class-blue-legacy').payload.color).toBe('blue')
    expect(pull.json().changes[0].payload.title).toBe('Read digital logic chapter')
    expect(pull.json().hasMore).toBe(false)
  })

  it('replays the same operation idempotently and rejects reuse with a different body', async () => {
    const user = await login(phoneA)
    const operationId = randomUUID()
    const changes = [task('task-idempotent', Date.now())]

    const first = await push(user.accessToken, changes, operationId)
    expect(first.statusCode).toBe(200)
    expect(first.json().acceptedCount).toBe(1)
    expect(first.json().results[0]).toMatchObject({
      entityType: 'task', recordId: 'task-idempotent', status: 'accepted',
      serverVersion: '1', payload: { title: 'Read digital logic chapter' }
    })

    const duplicate = await push(user.accessToken, changes, operationId)
    expect(duplicate.statusCode).toBe(200)
    expect(duplicate.json()).toMatchObject({
      ok: true,
      duplicate: true,
      acceptedCount: 1,
      results: [{ entityType: 'task', recordId: 'task-idempotent', status: 'accepted', serverVersion: '1' }]
    })

    const changedBody = await push(
      user.accessToken,
      [task('task-idempotent', Date.now() + 1000, { title: 'Different body' })],
      operationId
    )
    expect(changedBody.statusCode).toBe(409)
    expect(changedBody.json().error).toBe('idempotency_key_reused')

    const pull = await app.inject({
      method: 'GET',
      url: '/v1/sync/pull?cursor=0',
      headers: authHeader(user.accessToken)
    })
    expect(pull.json().changes).toHaveLength(1)
  })

  it('returns a conflict instead of silently discarding a stale local edit', async () => {
    const user = await login(phoneA)
    const timestamp = Date.now()
    const first = await push(user.accessToken, [task('task-conflict', timestamp)])
    expect(first.statusCode).toBe(200)

    const stale = await push(
      user.accessToken,
      [task('task-conflict', timestamp - 1, { title: 'Stale update' })]
    )
    expect(stale.statusCode).toBe(409)
    expect(stale.json()).toMatchObject({
      ok: false,
      error: 'record_conflict',
      entityType: 'task',
      recordId: 'task-conflict',
      current: {
        payload: { title: 'Read digital logic chapter' },
        serverVersion: '1'
      },
      incoming: { title: 'Stale update' }
    })

    const tie = await push(
      user.accessToken,
      [task('task-conflict', timestamp, { title: 'Concurrent update' })]
    )
    expect(tie.statusCode).toBe(409)
    expect(tie.json()).toMatchObject({
      ok: false,
      error: 'record_conflict',
      current: { payload: { title: 'Read digital logic chapter' }, serverVersion: '1' }
    })

    const stored = await pool.query(
      `SELECT payload, server_version
       FROM planner_records
       WHERE entity_type = 'task' AND record_id = 'task-conflict'`
    )
    expect(stored.rows[0].payload.title).toBe('Read digital logic chapter')
    expect(stored.rows[0].server_version).toBe('1')
  })

  it('accepts an explicit keep-local choice only for the server version the user reviewed', async () => {
    const user = await login(phoneA)
    const timestamp = Date.now()
    const first = await push(user.accessToken, [task('task-resolve', timestamp)])
    expect(first.statusCode).toBe(200)

    const conflict = await push(
      user.accessToken,
      [task('task-resolve', timestamp - 1, { title: 'Local version chosen by user' })]
    )
    expect(conflict.statusCode).toBe(409)
    const expectedVersion = conflict.json().current.serverVersion as string

    const resolved = await push(user.accessToken, [{
      ...task('task-resolve', timestamp - 1, { title: 'Local version chosen by user' }),
      resolution: {
        strategy: 'keep_local',
        expectedServerVersion: expectedVersion
      }
    }])
    expect(resolved.statusCode).toBe(200)
    expect(resolved.json()).toMatchObject({
      acceptedCount: 1,
      results: [{
        entityType: 'task',
        recordId: 'task-resolve',
        status: 'accepted',
        serverVersion: '2',
        payload: { title: 'Local version chosen by user' }
      }]
    })
    expect(resolved.json().results[0].payload.updatedAt).toBeGreaterThan(timestamp)

    const staleResolution = await push(user.accessToken, [{
      ...task('task-resolve', timestamp - 1, { title: 'Old local choice' }),
      resolution: {
        strategy: 'keep_local',
        expectedServerVersion: expectedVersion
      }
    }])
    expect(staleResolution.statusCode).toBe(409)
    expect(staleResolution.json()).toMatchObject({
      error: 'record_conflict',
      current: {
        payload: { title: 'Local version chosen by user' },
        serverVersion: '2'
      }
    })

    const stored = await pool.query(
      `SELECT payload, server_version
       FROM planner_records
       WHERE entity_type = 'task' AND record_id = 'task-resolve'`
    )
    expect(stored.rows[0].payload.title).toBe('Local version chosen by user')
    expect(stored.rows[0].server_version).toBe('2')
  })

  it('preserves deletion tombstones in the pull stream', async () => {
    const user = await login(phoneA)
    const timestamp = Date.now()
    const first = await push(user.accessToken, [task('task-deleted', timestamp)])
    expect(first.statusCode).toBe(200)

    const removed = await push(
      user.accessToken,
      [task('task-deleted', Date.now() + 1000, { deleted: true })]
    )
    expect(removed.statusCode).toBe(200)

    const pull = await app.inject({
      method: 'GET',
      url: '/v1/sync/pull?cursor=0&limit=100',
      headers: authHeader(user.accessToken)
    })
    expect(pull.json().changes).toHaveLength(2)
    expect(pull.json().changes[1]).toMatchObject({
      entityType: 'task',
      recordId: 'task-deleted',
      deleted: true,
      payload: { deleted: true }
    })

    const stored = await pool.query(
      `SELECT deleted_at FROM planner_records
       WHERE entity_type = 'task' AND record_id = 'task-deleted'`
    )
    expect(stored.rows[0].deleted_at).not.toBeNull()
  })

  it('isolates each account and its pull cursor from other users', async () => {
    const userA = await login(phoneA)
    const userB = await login(phoneB)

    const sent = await push(userA.accessToken, [task('private-task', Date.now())])
    expect(sent.statusCode).toBe(200)

    const pullA = await app.inject({
      method: 'GET',
      url: '/v1/sync/pull?cursor=0',
      headers: authHeader(userA.accessToken)
    })
    const pullB = await app.inject({
      method: 'GET',
      url: '/v1/sync/pull?cursor=0',
      headers: authHeader(userB.accessToken)
    })

    expect(pullA.json().changes).toHaveLength(1)
    expect(pullA.json().changes[0].recordId).toBe('private-task')
    expect(pullB.json().changes).toHaveLength(0)
  })

  it('paginates pull results without skipping events', async () => {
    const user = await login(phoneA)
    const now = Date.now()
    const sent = await push(user.accessToken, [
      task('page-1', now),
      task('page-2', now + 1),
      task('page-3', now + 2)
    ])
    expect(sent.statusCode).toBe(200)

    const firstPage = await app.inject({
      method: 'GET',
      url: '/v1/sync/pull?cursor=0&limit=2',
      headers: authHeader(user.accessToken)
    })
    expect(firstPage.json().changes).toHaveLength(2)
    expect(firstPage.json().hasMore).toBe(true)

    const secondPage = await app.inject({
      method: 'GET',
      url: `/v1/sync/pull?cursor=${firstPage.json().nextCursor}&limit=2`,
      headers: authHeader(user.accessToken)
    })
    expect(secondPage.json().changes).toHaveLength(1)
    expect(secondPage.json().hasMore).toBe(false)
    expect(secondPage.json().changes[0].recordId).toBe('page-3')
  })

  it('cleans idempotency responses older than thirty days for the active account', async () => {
    const user = await login(phoneA)
    const expiredOperationId = randomUUID()
    const currentOperationId = randomUUID()

    await pool.query(
      `INSERT INTO sync_operations (
         user_id, operation_id, request_hash, change_id, response, created_at
       )
       VALUES ($1, $2, $3, NULL, $4::jsonb, NOW() - INTERVAL '31 days')`,
      [
        user.user.id,
        expiredOperationId,
        Buffer.alloc(32),
        JSON.stringify({ ok: true, acceptedCount: 0 })
      ]
    )

    const response = await push(user.accessToken, [
      task('retention-test-task', Date.now())
    ], currentOperationId)
    expect(response.statusCode).toBe(200)

    const oldOperation = await pool.query(
      `SELECT operation_id
       FROM sync_operations
       WHERE user_id = $1 AND operation_id = $2`,
      [user.user.id, expiredOperationId]
    )
    expect(oldOperation.rowCount).toBe(0)

    const newOperation = await pool.query(
      `SELECT operation_id
       FROM sync_operations
       WHERE user_id = $1 AND operation_id = $2`,
      [user.user.id, currentOperationId]
    )
    expect(newOperation.rowCount).toBe(1)
  })

  it('validates record schemas, calendar dates, request ownership and cursor shape', async () => {
    const user = await login(phoneA)
    const invalidDate = await push(user.accessToken, [
      deadline('bad-date', Date.now() + 1)
    ].map(change => ({
      ...change,
      payload: { ...change.payload, date: '2027-02-31' }
    })))
    expect(invalidDate.statusCode).toBe(400)

    const future = await push(user.accessToken, [
      task('future-record', Date.now() + 10 * 60 * 1000)
    ])
    expect(future.statusCode).toBe(400)

    const invalidClass = await push(user.accessToken, [
      classEvent('invalid-class', Date.now() + 1)
    ].map(change => ({
      ...change,
      payload: { ...change.payload, end: '07:30' }
    })))
    expect(invalidClass.statusCode).toBe(400)

    const unauthenticated = await app.inject({
      method: 'POST',
      url: '/v1/sync/push',
      payload: { operationId: randomUUID(), changes: [task('unauthed', Date.now())] }
    })
    expect(unauthenticated.statusCode).toBe(401)

    const invalidCursor = await app.inject({
      method: 'GET',
      url: '/v1/sync/pull?cursor=-1',
      headers: authHeader(user.accessToken)
    })
    expect(invalidCursor.statusCode).toBe(400)
  })
})
