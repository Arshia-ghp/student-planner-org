import { describe, expect, it, vi } from 'vitest'
import type { PlannerData } from '../../src/types.js'
import { NavaNoteApi, NavaNoteApiError } from '../../src/cloud/api.js'
import { syncPlannerData } from '../../src/cloud/sync.js'

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

const now = Date.now()

function sampleData(count = 1): PlannerData {
  return {
    tasks: Array.from({ length: count }, (_, index) => ({
      id: `task-${index}`,
      title: `Task ${index}`,
      priority: 'normal' as const,
      done: false,
      updatedAt: now + index
    })),
    classes: [],
    deadlines: [],
    revision: 1
  }
}

function acceptedResults(data: PlannerData) {
  return data.tasks.map(task => ({
    entityType: 'task',
    recordId: task.id,
    status: 'accepted',
    serverVersion: '1',
    payload: task
  }))
}

describe('NavaNote API client', () => {
  it('uses the configured HTTPS API and never sends browser credentials', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        ok: true,
        expiresInSeconds: 180,
        resendAfterSeconds: 60
      })
    )
    const api = new NavaNoteApi('https://api.example.test/', fetcher)

    const result = await api.requestOtp('09123456789')

    expect(result.ok).toBe(true)
    expect(fetcher).toHaveBeenCalledOnce()
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toBe('https://api.example.test/v1/auth/otp/request')
    expect(init?.credentials).toBe('omit')
    expect(init?.cache).toBe('no-store')
    expect(JSON.parse(String(init?.body))).toEqual({ phone: '09123456789' })
  })

  it('rejects insecure non-local API URLs', () => {
    expect(() => new NavaNoteApi('http://api.example.test')).toThrow()
    expect(() => new NavaNoteApi('https://user:pass@api.example.test')).toThrow()
    expect(() => new NavaNoteApi('http://localhost:8787')).not.toThrow()
  })

  it('returns stable, sanitized error codes for API failures', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ ok: false, error: 'otp_rate_limited', debug: 'private detail' }, 429)
    )
    const api = new NavaNoteApi('https://api.example.test', fetcher)

    let caught: unknown
    try {
      await api.requestOtp('09123456789')
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(NavaNoteApiError)
    expect(caught).toMatchObject({
      status: 429,
      code: 'otp_rate_limited'
    })
    expect((caught as Error).message).toBe('otp_rate_limited')
    expect((caught as Error).message).not.toContain('private detail')
  })
})

describe('resumable planner sync client', () => {
  it('pushes local data and merges records pulled from another device', async () => {
    const local = sampleData(1)
    const calls: string[] = []
    const remoteClass = {
      id: 'class-from-laptop',
      title: 'Digital Logic',
      day: 2,
      start: '08:00',
      end: '09:30',
      color: 'blue',
      updatedAt: now + 10
    }

    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      calls.push(`${init?.method ?? 'GET'} ${url.pathname}`)

      if (url.pathname.endsWith('/v1/sync/push')) {
        return jsonResponse({
          ok: true,
          duplicate: false,
          acceptedCount: 1,
          ignoredCount: 0,
          cursor: '10',
          results: acceptedResults(local)
        })
      }

      if (url.pathname.endsWith('/v1/sync/pull')) {
        expect(url.searchParams.get('cursor')).toBe('0')
        return jsonResponse({
          ok: true,
          changes: [{
            cursor: '10',
            entityType: 'class',
            recordId: remoteClass.id,
            payload: remoteClass,
            serverVersion: '1',
            deleted: false,
            changedAt: new Date().toISOString()
          }],
          nextCursor: '10',
          hasMore: false
        })
      }

      throw new Error('Unexpected API request')
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      local,
      '0'
    )

    expect(result.cursor).toBe('10')
    expect(result.sent).toBe(1)
    expect(result.received).toBe(1)
    expect(result.data.tasks).toHaveLength(1)
    expect(result.data.classes).toHaveLength(1)
    expect(result.data.classes[0].id).toBe('class-from-laptop')
    expect(calls).toEqual([
      'POST /v1/sync/push',
      'GET /v1/sync/pull'
    ])
  })

  it('retries a possibly committed push with exactly the same operationId', async () => {
    const local = sampleData(1)
    const operationIds: string[] = []
    let firstPush = true

    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/v1/sync/push')) {
        const body = JSON.parse(String(init?.body))
        operationIds.push(body.operationId)
        if (firstPush) {
          firstPush = false
          throw new TypeError('simulated lost network response')
        }

        return jsonResponse({
          ok: true,
          duplicate: true,
          acceptedCount: 1,
          ignoredCount: 0,
          cursor: '5',
          results: acceptedResults(local)
        })
      }

      return jsonResponse({
        ok: true,
        changes: [],
        nextCursor: '5',
        hasMore: false
      })
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      local,
      '0'
    )

    expect(operationIds).toHaveLength(2)
    expect(operationIds[0]).toBe(operationIds[1])
    expect(result.cursor).toBe('5')
  })

  it('splits more than 100 records into bounded server batches', async () => {
    const local = sampleData(205)
    const batchSizes: number[] = []
    let eventCursor = 0

    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/v1/sync/push')) {
        const body = JSON.parse(String(init?.body))
        batchSizes.push(body.changes.length)
        eventCursor += body.changes.length
        return jsonResponse({
          ok: true,
          duplicate: false,
          acceptedCount: body.changes.length,
          ignoredCount: 0,
          cursor: String(eventCursor),
          results: body.changes.map((change: { entityType: string; recordId: string; payload: unknown }) => ({
            ...change,
            status: 'accepted',
            serverVersion: '1'
          }))
        })
      }

      return jsonResponse({
        ok: true,
        changes: [],
        nextCursor: '0',
        hasMore: false
      })
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      local,
      '0'
    )

    expect(batchSizes).toEqual([100, 100, 5])
    expect(result.sent).toBe(205)
  })

  it('pulls every page and does not advance through an invalid cursor', async () => {
    const cursors: string[] = []
    let page = 0
    const fetcher: typeof fetch = async input => {
      const url = new URL(String(input))
      cursors.push(url.searchParams.get('cursor') ?? '')
      page += 1

      if (page === 1) {
        return jsonResponse({
          ok: true,
          changes: [],
          nextCursor: '12',
          hasMore: true
        })
      }

      return jsonResponse({
        ok: true,
        changes: [],
        nextCursor: '15',
        hasMore: false
      })
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      sampleData(0),
      '10'
    )

    expect(cursors).toEqual(['10', '12'])
    expect(result.cursor).toBe('15')
  })

  it('does not retry or silently discard a record conflict', async () => {
    let calls = 0
    const fetcher: typeof fetch = async () => {
      calls += 1
      return jsonResponse({
        ok: false,
        error: 'record_conflict',
        current: { payload: { id: 'task-0' }, serverVersion: '3' }
      }, 409)
    }

    const api = new NavaNoteApi('https://api.example.test', fetcher)
    await expect(syncPlannerData(api, 'access-token', sampleData(), '0'))
      .rejects.toMatchObject({
        status: 409,
        code: 'record_conflict'
      })
    expect(calls).toBe(1)
  })
})
