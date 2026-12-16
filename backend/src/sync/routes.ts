import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import { createSessionGuard } from '../auth/guard.js'

const recordIdSchema = z.string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_.:-]+$/)

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const commonPayload = z.object({
  id: recordIdSchema,
  updatedAt: z.number().int().positive().max(8640000000000000),
  deleted: z.boolean().optional()
})

const taskPayload = commonPayload.extend({
  title: z.string().trim().min(1).max(300),
  priority: z.enum(['urgent', 'important', 'normal']),
  due: z.string().refine(isValidIsoDate, 'Invalid due date.').optional(),
  dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  dueAt: z.union([
    z.number().int().positive().max(8640000000000000),
    z.string().trim().min(1).max(64)
  ]).optional(),
  dueDisplay: z.string().max(120).optional(),
  done: z.boolean(),
  notes: z.string().max(5000).optional()
}).strict()

const classColorSchema = z.union([
  z.string().regex(/^#[0-9a-fA-F]{6}$/),
  z.enum(['blue', 'green', 'red', 'purple', 'orange', 'teal', 'violet', 'indigo', 'emerald', 'rose'])
])

const classPayload = commonPayload.extend({
  title: z.string().trim().min(1).max(300),
  day: z.number().int().min(0).max(6),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  color: classColorSchema,
  location: z.string().max(300).optional(),
  notes: z.string().max(5000).optional()
}).strict()

const deadlinePayload = commonPayload.extend({
  title: z.string().trim().min(1).max(300),
  date: z.string().refine(isValidIsoDate, 'Invalid deadline date.'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  kind: z.enum(['exam', 'deadline', 'event']),
  notes: z.string().max(5000).optional()
}).strict()

const conflictResolutionSchema = z.object({
  strategy: z.literal('keep_local'),
  expectedServerVersion: z.string().regex(/^\\d{1,19}$/)
}).strict()

const changeSchema = z.discriminatedUnion('entityType', [
  z.object({
    entityType: z.literal('task'),
    recordId: recordIdSchema,
    payload: taskPayload,
    resolution: conflictResolutionSchema.optional()
  }),
  z.object({
    entityType: z.literal('class'),
    recordId: recordIdSchema,
    payload: classPayload,
    resolution: conflictResolutionSchema.optional()
  }),
  z.object({
    entityType: z.literal('deadline'),
    recordId: recordIdSchema,
    payload: deadlinePayload,
    resolution: conflictResolutionSchema.optional()
  })
]).superRefine((change, context) => {
  if (change.recordId !== change.payload.id) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['recordId'],
      message: 'recordId must match payload.id.'
    })
  }

  if (!change.resolution && change.payload.updatedAt > Date.now() + 5 * 60 * 1000) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['payload', 'updatedAt'],
      message: 'updatedAt is too far in the future.'
    })
  }

  if (
    change.entityType === 'class' &&
    change.payload.end <= change.payload.start
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['payload', 'end'],
      message: 'Class end time must be after its start time.'
    })
  }
})

function withoutUpdatedAt(value: Record<string, unknown>): Record<string, unknown> {
  const { updatedAt: _updatedAt, ...rest } = value
  return rest
}

function conflictReply(
  reply: FastifyReply,
  change: z.infer<typeof changeSchema>,
  current: StoredRecord
) {
  return reply.code(409).send({
    ok: false,
    error: 'record_conflict',
    entityType: change.entityType,
    recordId: change.recordId,
    current: {
      payload: current.payload,
      serverVersion: current.server_version
    },
    incoming: change.payload
  })
}

const pushSchema = z.object({
  operationId: z.string().uuid(),
  changes: z.array(changeSchema).min(1).max(100)
}).strict().superRefine((batch, context) => {
  const seen = new Set<string>()
  for (const [index, change] of batch.changes.entries()) {
    const key = `${change.entityType}:${change.recordId}`
    if (seen.has(key)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['changes', index, 'recordId'],
        message: 'A record can only be changed once per batch.'
      })
    }
    seen.add(key)
  }
})

const cursorQuerySchema = z.object({
  cursor: z.string().regex(/^\d{1,19}$/).default('0').refine(
    value => BigInt(value) <= 9223372036854775807n,
    'Cursor exceeds PostgreSQL BIGINT.'
  ),
  limit: z.coerce.number().int().min(1).max(500).default(100)
}).strict()

type StoredRecord = {
  payload: Record<string, unknown>
  server_version: string
}

type ChangeRow = {
  id: string
  entity_type: 'task' | 'class' | 'deadline'
  record_id: string
  payload: Record<string, unknown>
  server_version: string
  is_deleted: boolean
  changed_at: Date
}

function invalidBody(reply: FastifyReply) {
  return reply.code(400).send({ ok: false, error: 'invalid_request' })
}

export function registerSyncRoutes(
  app: FastifyInstance,
  pool: Pool,
  accessTokenSecret: string
): void {
  const requireSession = createSessionGuard(pool, accessTokenSecret)

  app.post('/v1/sync/push', { preHandler: requireSession }, async (request, reply) => {
    const auth = request.auth
    if (!auth) return reply.code(401).send({ ok: false, error: 'authentication_required' })

    const parsed = pushSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply)

    const requestHash = createHash('sha256')
      .update(JSON.stringify(parsed.data), 'utf8')
      .digest()

    const client = await pool.connect()
    let acceptedCount = 0
    let ignoredCount = 0
    let lastChangeId: string | null = null
    const results: Array<{
      entityType: 'task' | 'class' | 'deadline'
      recordId: string
      status: 'accepted' | 'ignored' | 'unchanged'
      serverVersion: string
      payload: Record<string, unknown>
    }> = []

    try {
      await client.query('BEGIN')
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, $2))',
        [`sync:user:${auth.userId}`, 842019319]
      )

      // Idempotency is guaranteed for 30 days; retain operation responses
      // long enough for offline retries without growing this table forever.
      await client.query(
        `DELETE FROM sync_operations
         WHERE user_id = $1
           AND created_at < NOW() - INTERVAL '30 days'`,
        [auth.userId]
      )

      const prior = await client.query<{
        request_hash: Buffer
        change_id: string | null
        response: Record<string, unknown>
      }>(
        `SELECT request_hash, change_id, response
         FROM sync_operations
         WHERE user_id = $1 AND operation_id = $2`,
        [auth.userId, parsed.data.operationId]
      )

      if (prior.rows[0]) {
        if (!Buffer.from(prior.rows[0].request_hash).equals(requestHash)) {
          await client.query('ROLLBACK')
          return reply.code(409).send({
            ok: false,
            error: 'idempotency_key_reused'
          })
        }

        await client.query('COMMIT')
        return reply.code(200).send({
          ...prior.rows[0].response,
          duplicate: true
        })
      }

      for (const change of parsed.data.changes) {
        const currentResult = await client.query<StoredRecord>(
          `SELECT payload, server_version
           FROM planner_records
           WHERE user_id = $1
             AND entity_type = $2
             AND record_id = $3
           FOR UPDATE`,
          [auth.userId, change.entityType, change.recordId]
        )
        const current = currentResult.rows[0]
        let incomingPayload = { ...(change.payload as Record<string, unknown>) }
        let nextVersion = '1'

        if (current) {
          const existingUpdatedAt = Number(current.payload.updatedAt)
          const incomingUpdatedAt = Number(incomingPayload.updatedAt)

          if (change.resolution) {
            // A deliberate "keep this device" choice is accepted only against
            // the exact server version the user reviewed. A concurrent update
            // therefore becomes a fresh conflict instead of being overwritten.
            if (change.resolution.expectedServerVersion !== current.server_version) {
              await client.query('ROLLBACK')
              return conflictReply(reply, change, current)
            }
            incomingPayload.updatedAt = Math.max(Date.now(), existingUpdatedAt + 1)
          } else if (incomingUpdatedAt < existingUpdatedAt) {
            if (isDeepStrictEqual(
              withoutUpdatedAt(incomingPayload),
              withoutUpdatedAt(current.payload)
            )) {
              ignoredCount += 1
              results.push({
                entityType: change.entityType,
                recordId: change.recordId,
                status: 'unchanged',
                serverVersion: current.server_version,
                payload: current.payload
              })
              continue
            }

            await client.query('ROLLBACK')
            return conflictReply(reply, change, current)
          } else if (incomingUpdatedAt === existingUpdatedAt) {
            if (isDeepStrictEqual(incomingPayload, current.payload)) {
              ignoredCount += 1
              results.push({
                entityType: change.entityType,
                recordId: change.recordId,
                status: 'unchanged',
                serverVersion: current.server_version,
                payload: current.payload
              })
              continue
            }

            await client.query('ROLLBACK')
            return conflictReply(reply, change, current)
          }

          // Keep updatedAt monotonic per record. For an explicit user choice,
          // the server timestamp is authoritative and never trusts device time.
          incomingPayload.updatedAt = change.resolution
            ? Math.max(Date.now(), existingUpdatedAt + 1)
            : Math.max(
                Date.now(),
                existingUpdatedAt + 1,
                Number(incomingPayload.updatedAt)
              )
          nextVersion = (BigInt(current.server_version) + 1n).toString()
          await client.query(
            `UPDATE planner_records
             SET payload = $4::jsonb,
                 server_version = $5::bigint,
                 updated_at = NOW(),
                 deleted_at = CASE WHEN $6 THEN NOW() ELSE NULL END
             WHERE user_id = $1 AND entity_type = $2 AND record_id = $3`,
            [
              auth.userId,
              change.entityType,
              change.recordId,
              JSON.stringify(incomingPayload),
              nextVersion,
              incomingPayload.deleted === true
            ]
          )
        } else {
          incomingPayload.updatedAt = Math.max(Date.now(), Number(incomingPayload.updatedAt))
          await client.query(
            `INSERT INTO planner_records (
               user_id, entity_type, record_id, payload, server_version, deleted_at
             )
             VALUES (
               $1, $2, $3, $4::jsonb, 1,
               CASE WHEN $5 THEN NOW() ELSE NULL END
             )`,
            [
              auth.userId,
              change.entityType,
              change.recordId,
              JSON.stringify(incomingPayload),
              incomingPayload.deleted === true
            ]
          )
        }

        const event = await client.query<{ id: string }>(
          `INSERT INTO sync_changes (
             user_id, device_id, entity_type, record_id,
             server_version, payload, is_deleted
           )
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
           RETURNING id::text`,
          [
            auth.userId,
            auth.deviceId,
            change.entityType,
            change.recordId,
            nextVersion,
            JSON.stringify(incomingPayload),
            incomingPayload.deleted === true
          ]
        )

        lastChangeId = event.rows[0]?.id ?? lastChangeId
        acceptedCount += 1
        results.push({
          entityType: change.entityType,
          recordId: change.recordId,
          status: 'accepted',
          serverVersion: nextVersion,
          payload: incomingPayload
        })
      }

      const responseBody = {
        ok: true,
        duplicate: false,
        acceptedCount,
        ignoredCount,
        cursor: lastChangeId,
        results
      }

      await client.query(
        `INSERT INTO sync_operations (
           user_id, operation_id, request_hash, change_id, response
         )
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [auth.userId, parsed.data.operationId, requestHash, lastChangeId, JSON.stringify(responseBody)]
      )

      await client.query('COMMIT')
      return reply.code(200).send(responseBody)
    } catch {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error('Sync push transaction failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    } finally {
      client.release()
    }
  })

  app.get('/v1/sync/pull', { preHandler: requireSession }, async (request, reply) => {
    const auth = request.auth
    if (!auth) return reply.code(401).send({ ok: false, error: 'authentication_required' })

    const parsed = cursorQuerySchema.safeParse(request.query)
    if (!parsed.success) return invalidBody(reply)

    try {
      const result = await pool.query<ChangeRow>(
        `SELECT
           id::text,
           entity_type,
           record_id,
           payload,
           server_version::text,
           is_deleted,
           changed_at
         FROM sync_changes
         WHERE user_id = $1 AND id > $2::bigint
         ORDER BY id ASC
         LIMIT $3`,
        [auth.userId, parsed.data.cursor, parsed.data.limit + 1]
      )

      const hasMore = result.rows.length > parsed.data.limit
      const changes = result.rows.slice(0, parsed.data.limit)
      const nextCursor = changes.length > 0
        ? changes[changes.length - 1].id
        : parsed.data.cursor

      return reply.code(200).send({
        ok: true,
        changes: changes.map(change => ({
          cursor: change.id,
          entityType: change.entity_type,
          recordId: change.record_id,
          payload: change.payload,
          serverVersion: change.server_version,
          deleted: change.is_deleted,
          changedAt: change.changed_at
        })),
        nextCursor,
        hasMore
      })
    } catch {
      request.log.error('Sync pull query failed.')
      return reply.code(503).send({ ok: false, error: 'service_unavailable' })
    }
  })
}
