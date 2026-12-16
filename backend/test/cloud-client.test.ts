import { describe, expect, it, vi } from 'vitest'
import type { PlannerData } from '../../src/types.js'
import { NavaNoteApi, NavaNoteApiError } from '../../src/cloud/api.js'
import { resolvePlannerSyncConflict, syncPlannerData, syncPlannerDataAndPersist, type PlannerSyncConflict } from '../../src/cloud/sync.js'
import * as storage from '../../src/storage.js'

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
    expect(init?.credentials).toBe('include')
    expect(init?.cache).toBe('no-store')
    expect(JSON.parse(String(init?.body))).toEqual({ phone: '09123456789' })
  })

  it('sends cookie refresh requests without exposing a refresh token in the request body', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        ok: true,
        tokenType: 'Bearer',
        refreshMode: 'cookie',
        accessToken: 'access-token-value-that-is-long-enough',
        accessExpiresInSeconds: 900,
        refreshExpiresInSeconds: 2592000
      })
    )
    const api = new NavaNoteApi('https://api.example.test', fetcher)

    const refreshed = await api.refresh()

    expect(refreshed.refreshMode).toBe('cookie')
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toBe('https://api.example.test/v1/auth/refresh')
    expect(init?.method).toBe('POST')
    expect(init?.credentials).toBe('include')
    expect(init?.body).toBeUndefined()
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

  it('sends only records that differ from the last acknowledged account snapshot', async () => {
    const baseline = sampleData(3)
    const local = sampleData(3)
    local.tasks[1] = {
      ...local.tasks[1],
      title: 'Updated task 1',
      updatedAt: now + 500
    }

    let pushed: Array<{ entityType: string; recordId: string }> = []
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/v1/sync/push')) {
        const body = JSON.parse(String(init?.body))
        pushed = body.changes.map((change: { entityType: string; recordId: string }) => ({
          entityType: change.entityType,
          recordId: change.recordId
        }))
        return jsonResponse({
          ok: true,
          duplicate: false,
          acceptedCount: body.changes.length,
          ignoredCount: 0,
          cursor: '4',
          results: body.changes.map((change: { entityType: string; recordId: string; payload: unknown }) => ({
            ...change,
            status: 'accepted',
            serverVersion: '2'
          }))
        })
      }

      return jsonResponse({
        ok: true,
        changes: [],
        nextCursor: '4',
        hasMore: false
      })
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      local,
      '4',
      baseline
    )

    expect(pushed).toEqual([{ entityType: 'task', recordId: 'task-1' }])
    expect(result.sent).toBe(1)
    expect(result.data.tasks).toHaveLength(3)
    expect(result.data.tasks.find(task => task.id === 'task-1')?.title).toBe('Updated task 1')
  })

  it('pushes a tombstone when a previously synced record is physically missing locally', async () => {
    const baseline = sampleData(1)
    const local: PlannerData = {
      ...sampleData(0),
      revision: baseline.revision
    }
    let pushed: Array<{ entityType: string; recordId: string; payload: Record<string, unknown> }> = []

    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/v1/sync/push')) {
        const body = JSON.parse(String(init?.body))
        pushed = body.changes
        return jsonResponse({
          ok: true,
          duplicate: false,
          acceptedCount: body.changes.length,
          ignoredCount: 0,
          cursor: '10',
          results: body.changes.map((change: { entityType: string; recordId: string; payload: unknown }) => ({
            ...change,
            status: 'accepted',
            serverVersion: '2'
          }))
        })
      }

      return jsonResponse({
        ok: true,
        changes: [],
        nextCursor: '10',
        hasMore: false
      })
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      local,
      '9',
      baseline
    )

    expect(pushed).toHaveLength(1)
    expect(pushed[0]).toMatchObject({
      entityType: 'task',
      recordId: 'task-0',
      payload: {
        id: 'task-0',
        deleted: true
      }
    })
    expect(pushed[0].payload.updatedAt).toBeGreaterThan(baseline.tasks[0].updatedAt)
    expect(result.sent).toBe(1)
    expect(result.data.tasks).toHaveLength(1)
    expect(result.data.tasks[0]).toMatchObject({
      id: 'task-0',
      deleted: true
    })
  })

  it('does not make an empty push when all local records are already acknowledged', async () => {
    const local = sampleData(2)
    const methods: string[] = []

    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      methods.push(`${init?.method ?? 'GET'} ${url.pathname}`)
      if (url.pathname.endsWith('/v1/sync/push')) {
        throw new Error('An empty or unnecessary push must not be sent')
      }
      return jsonResponse({
        ok: true,
        changes: [],
        nextCursor: '9',
        hasMore: false
      })
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      local,
      '9',
      local
    )

    expect(methods).toEqual(['GET /v1/sync/pull'])
    expect(result.sent).toBe(0)
    expect(result.received).toBe(0)
    expect(result.cursor).toBe('9')
  })

  it('treats JSON object key ordering as irrelevant when calculating local changes', async () => {
    const local = sampleData(1)
    const baseline: PlannerData = {
      tasks: [{
        done: false,
        updatedAt: now,
        priority: 'normal',
        title: 'Task 0',
        id: 'task-0'
      }],
      classes: [],
      deadlines: [],
      revision: 1
    }
    let pushCount = 0

    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/v1/sync/push')) {
        pushCount += 1
        return jsonResponse({
          ok: true,
          duplicate: false,
          acceptedCount: 1,
          ignoredCount: 0,
          cursor: '1',
          results: []
        })
      }
      return jsonResponse({ ok: true, changes: [], nextCursor: '0', hasMore: false })
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      local,
      '0',
      baseline
    )

    expect(pushCount).toBe(0)
    expect(result.sent).toBe(0)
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

  it('splits batches by the actual JSON byte budget as well as the record count', async () => {
    const local = sampleData(50)
    local.tasks = local.tasks.map(task => ({
      ...task,
      notes: 'x'.repeat(5000)
    }))
    const batchSizes: number[] = []
    const bodySizes: number[] = []
    const pushedIds: string[] = []
    let cursor = 0

    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/v1/sync/push')) {
        const rawBody = String(init?.body)
        const body = JSON.parse(rawBody)
        batchSizes.push(body.changes.length)
        bodySizes.push(new TextEncoder().encode(rawBody).byteLength)
        pushedIds.push(...body.changes.map((change: { recordId: string }) => change.recordId))
        cursor += body.changes.length
        return jsonResponse({
          ok: true,
          duplicate: false,
          acceptedCount: body.changes.length,
          ignoredCount: 0,
          cursor: String(cursor),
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
        nextCursor: String(cursor),
        hasMore: false
      })
    }

    const result = await syncPlannerData(
      new NavaNoteApi('https://api.example.test', fetcher),
      'access-token',
      local,
      '0'
    )

    expect(batchSizes.length).toBeGreaterThan(1)
    expect(batchSizes.every(size => size <= 100)).toBe(true)
    expect(bodySizes.every(size => size <= 220 * 1024)).toBe(true)
    expect(pushedIds).toHaveLength(50)
    expect(new Set(pushedIds).size).toBe(50)
    expect(result.sent).toBe(50)
    expect(result.data.tasks).toHaveLength(50)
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
  it('preserves a newer local edit made while a conflict resolution request is in flight', async () => {
    const initial = sampleData(2)
    const conflict: PlannerSyncConflict = {
      entityType: 'task',
      recordId: initial.tasks[0].id,
      localPayload: initial.tasks[0],
      remotePayload: {
        ...initial.tasks[0],
        title: 'Cloud version',
        updatedAt: now + 100
      },
      serverVersion: '4'
    }
    let latestLocal: PlannerData = initial
    let releaseRequest: (() => void) | undefined
    let markRequestStarted: (() => void) | undefined
    const requestStarted = new Promise<void>(resolve => {
      markRequestStarted = resolve
    })
    const blockedRequest = new Promise<void>(resolve => {
      releaseRequest = resolve
    })
    const acceptedPayload = {
      ...initial.tasks[0],
      updatedAt: now + 200
    }
    const fetcher: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body))
      expect(body.changes[0].resolution).toEqual({
        strategy: 'keep_local',
        expectedServerVersion: '4'
      })
      markRequestStarted?.()
      await blockedRequest
      return jsonResponse({
        ok: true,
        duplicate: false,
        acceptedCount: 1,
        ignoredCount: 0,
        cursor: '25',
        results: [{
          entityType: 'task',
          recordId: conflict.recordId,
          status: 'accepted',
          serverVersion: '5',
          payload: acceptedPayload
        }]
      })
    }

    const saveDataSpy = vi.spyOn(storage, 'saveData').mockResolvedValue()
    const loadSnapshotSpy = vi.spyOn(storage, 'loadSyncedSnapshot').mockResolvedValue(initial)
    const saveSnapshotSpy = vi.spyOn(storage, 'saveSyncedSnapshot').mockResolvedValue()
    let appliedData: PlannerData | null = null

    try {
      const pendingResolution = resolvePlannerSyncConflict(
        new NavaNoteApi('https://api.example.test', fetcher),
        'user-1',
        'access-token',
        conflict,
        'keep_local',
        () => latestLocal,
        next => {
          latestLocal = next
          appliedData = next
        }
      )

      await requestStarted
      latestLocal = {
        ...latestLocal,
        tasks: [
          {
            ...latestLocal.tasks[0],
            title: 'Edited again while waiting',
            updatedAt: now + 300
          },
          {
            ...latestLocal.tasks[1],
            title: 'Unrelated edit while waiting',
            updatedAt: now + 301
          }
        ]
      }
      releaseRequest?.()

      const result = await pendingResolution
      expect(result.tasks[0].title).toBe('Edited again while waiting')
      expect(result.tasks[1].title).toBe('Unrelated edit while waiting')
      expect(appliedData).toEqual(result)
      expect(saveDataSpy).toHaveBeenCalledWith(result)
      expect(loadSnapshotSpy).toHaveBeenCalledOnce()
      expect(saveSnapshotSpy).toHaveBeenCalledOnce()
      const savedBaseline = saveSnapshotSpy.mock.calls[0][1]
      expect(savedBaseline.tasks[0]).toEqual(acceptedPayload)
      expect(savedBaseline.tasks[1]).toEqual(initial.tasks[1])
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('rebases edits made during network sync and keeps the acknowledged baseline separate', async () => {
    const initial = sampleData(1)
    let latestLocal = initial
    let markRequestStarted: (() => void) | undefined
    let releaseRequest: (() => void) | undefined
    const requestStarted = new Promise<void>(resolve => { markRequestStarted = resolve })
    const blockedRequest = new Promise<void>(resolve => { releaseRequest = resolve })
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/v1/sync/push')) {
        const body = JSON.parse(String(init?.body))
        markRequestStarted?.()
        await blockedRequest
        return jsonResponse({
          ok: true,
          duplicate: false,
          acceptedCount: body.changes.length,
          ignoredCount: 0,
          cursor: '11',
          results: body.changes.map((change: { entityType: string; recordId: string; payload: unknown }) => ({
            entityType: change.entityType,
            recordId: change.recordId,
            status: 'accepted',
            serverVersion: '1',
            payload: change.payload
          }))
        })
      }
      if (url.pathname.endsWith('/v1/sync/pull')) {
        return jsonResponse({ ok: true, changes: [], nextCursor: '11', hasMore: false })
      }
      throw new Error('Unexpected API request')
    }

    const saveDataSpy = vi.spyOn(storage, 'saveData').mockResolvedValue()
    const loadCursorSpy = vi.spyOn(storage, 'loadSyncCursor').mockResolvedValue('0')
    const loadSnapshotSpy = vi.spyOn(storage, 'loadSyncedSnapshot').mockResolvedValue(null)
    const saveCursorSpy = vi.spyOn(storage, 'saveSyncCursor').mockResolvedValue()
    const saveSnapshotSpy = vi.spyOn(storage, 'saveSyncedSnapshot').mockResolvedValue()
    let appliedData: PlannerData | null = null

    try {
      const pendingSync = syncPlannerDataAndPersist(
        new NavaNoteApi('https://api.example.test', fetcher),
        'user-1',
        'access-token',
        initial,
        () => latestLocal,
        merged => {
          latestLocal = merged
          appliedData = merged
        }
      )

      await requestStarted
      latestLocal = {
        ...latestLocal,
        tasks: [
          { ...latestLocal.tasks[0], title: 'Edited during sync', updatedAt: now + 500 },
          { id: 'new-during-sync', title: 'Added during sync', priority: 'normal', done: false, updatedAt: now + 501 }
        ]
      }
      releaseRequest?.()

      const result = await pendingSync
      expect(result.data.tasks.find(task => task.id === 'task-0')?.title).toBe('Edited during sync')
      expect(result.data.tasks.some(task => task.id === 'new-during-sync')).toBe(true)
      expect(appliedData).toEqual(result.data)
      expect(saveDataSpy).toHaveBeenCalledWith(result.data)
      expect(saveCursorSpy).toHaveBeenCalledWith('user-1', '11')
      expect(saveSnapshotSpy).toHaveBeenCalledOnce()
      const acknowledged = saveSnapshotSpy.mock.calls[0][1]
      expect(acknowledged.tasks).toHaveLength(1)
      expect(acknowledged.tasks[0].title).toBe(initial.tasks[0].title)
      expect(acknowledged.tasks.some(task => task.id === 'new-during-sync')).toBe(false)
    } finally {
      vi.restoreAllMocks()
    }
  })

})
