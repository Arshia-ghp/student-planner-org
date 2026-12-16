import type { ClassEvent, Deadline, PlannerData, Task } from '../types'
import { loadSyncCursor, loadSyncedSnapshot, mergeData, saveData, saveSyncCursor, saveSyncedSnapshot } from '../storage'
import {
  NavaNoteApi,
  NavaNoteApiError,
  type CloudSyncChange,
  type SyncPullChange,
  type SyncPushResult
} from './api'

const PUSH_BATCH_SIZE = 100
const PULL_PAGE_SIZE = 500
const MAX_PULL_PAGES_PER_RUN = 1000

export type PlannerSyncResult = {
  data: PlannerData
  cursor: string
  sent: number
  received: number
  accepted: number
  ignored: number
}

function createOperationId(): string {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error('ساخت شناسه امن عملیات Sync در این محیط پشتیبانی نمی‌شود.')
  }
  return globalThis.crypto.randomUUID()
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const fields = Object.keys(record).sort().map(key =>
      `${JSON.stringify(key)}:${stableSerialize(record[key])}`
    )
    return `{${fields.join(',')}}`
  }

  return JSON.stringify(value) ?? 'undefined'
}

/**
 * Only send records that differ from the last state acknowledged by this
 * account on this installation. Stable serialization avoids false changes
 * when PostgreSQL JSONB returns object keys in a different order.
 */
function toOutboundChanges(
  data: PlannerData,
  lastSyncedData: PlannerData | null
): CloudSyncChange[] {
  const changes: CloudSyncChange[] = []

  const changed = <T extends { id: string }>(current: T[], previous: T[]) => {
    const previousById = new Map(previous.map(item => [item.id, stableSerialize(item)]))
    return current.filter(item => previousById.get(item.id) !== stableSerialize(item))
  }

  for (const payload of changed(data.tasks, lastSyncedData?.tasks ?? [])) {
    changes.push({ entityType: 'task', recordId: payload.id, payload })
  }
  for (const payload of changed(data.classes, lastSyncedData?.classes ?? [])) {
    changes.push({ entityType: 'class', recordId: payload.id, payload })
  }
  for (const payload of changed(data.deadlines, lastSyncedData?.deadlines ?? [])) {
    changes.push({ entityType: 'deadline', recordId: payload.id, payload })
  }

  return changes
}

function changesToPlannerData(
  changes: Array<Pick<SyncPullChange, 'entityType' | 'payload'>> |
    Array<Pick<SyncPushResult, 'entityType' | 'payload'>>,
  revision: number
): PlannerData {
  const tasks: Task[] = []
  const classes: ClassEvent[] = []
  const deadlines: Deadline[] = []

  for (const change of changes) {
    if (change.entityType === 'task') tasks.push(change.payload as Task)
    else if (change.entityType === 'class') classes.push(change.payload as ClassEvent)
    else deadlines.push(change.payload as Deadline)
  }

  return { tasks, classes, deadlines, revision }
}

function validateCursor(cursor: string): bigint {
  if (!/^\d{1,19}$/.test(cursor)) {
    throw new Error('سرور cursor نامعتبر برگرداند.')
  }

  const value = BigInt(cursor)
  if (value > 9223372036854775807n) {
    throw new Error('cursor از محدوده پشتیبانی سرور خارج است.')
  }
  return value
}

async function pushWithIdempotentRetry(
  api: NavaNoteApi,
  accessToken: string,
  operationId: string,
  changes: CloudSyncChange[]
) {
  try {
    return await api.pushSync(accessToken, operationId, changes)
  } catch (error) {
    const retryable = error instanceof NavaNoteApiError &&
      (error.status === 0 || error.status >= 500)

    if (!retryable) throw error

    // The operation ID is intentionally unchanged: the server returns the
    // stored response if the first request committed but its response was lost.
    await new Promise(resolve => setTimeout(resolve, 350))
    return api.pushSync(accessToken, operationId, changes)
  }
}

/**
 * Push local records in bounded idempotent batches, reconcile server results,
 * then pull the change log from the last saved cursor.
 *
 * Persist result.data before result.cursor. If persisting data fails, keep the
 * previous cursor so the same server page is replayed safely next time.
 */
export async function syncPlannerData(
  api: NavaNoteApi,
  accessToken: string,
  localData: PlannerData,
  savedCursor = '0',
  lastSyncedData: PlannerData | null = null
): Promise<PlannerSyncResult> {
  let merged = localData
  let accepted = 0
  let ignored = 0
  let sent = 0
  let received = 0
  let cursor = savedCursor
  let cursorValue = validateCursor(savedCursor)

  const outbound = toOutboundChanges(localData, lastSyncedData)

  for (let offset = 0; offset < outbound.length; offset += PUSH_BATCH_SIZE) {
    const batch = outbound.slice(offset, offset + PUSH_BATCH_SIZE)
    const response = await pushWithIdempotentRetry(
      api,
      accessToken,
      createOperationId(),
      batch
    )

    accepted += response.acceptedCount
    ignored += response.ignoredCount
    sent += batch.length

    const reconciled = changesToPlannerData(response.results, merged.revision)
    merged = mergeData(merged, reconciled)
  }

  for (let page = 0; page < MAX_PULL_PAGES_PER_RUN; page += 1) {
    const response = await api.pullSync(accessToken, cursor, PULL_PAGE_SIZE)
    const nextCursorValue = validateCursor(response.nextCursor)

    if (nextCursorValue < cursorValue) {
      throw new Error('cursor دریافتی از سرور به عقب برگشت؛ پیشرفت Sync متوقف شد.')
    }

    if (response.hasMore && nextCursorValue === cursorValue) {
      throw new Error('سرور صفحه بعدی را اعلام کرد اما cursor پیشرفت نکرد.')
    }

    const remote = changesToPlannerData(response.changes, merged.revision)
    merged = mergeData(merged, remote)
    received += response.changes.length
    cursor = response.nextCursor
    cursorValue = nextCursorValue

    if (!response.hasMore) {
      return {
        data: merged,
        cursor,
        sent,
        received,
        accepted,
        ignored
      }
    }
  }

  throw new Error('تعداد صفحه‌های Sync از حد ایمن این اجرا بیشتر شد؛ همگام‌سازی در اجرای بعدی ادامه پیدا می‌کند.')
}


/**
 * Production entry point: persist merged planner data first, then advance the
 * per-account cursor. A crash between these two writes only causes safe replay.
 */
export async function syncPlannerDataAndPersist(
  api: NavaNoteApi,
  userId: string,
  accessToken: string,
  localData: PlannerData
): Promise<PlannerSyncResult> {
  const [savedCursor, lastSyncedData] = await Promise.all([
    loadSyncCursor(userId),
    loadSyncedSnapshot(userId)
  ])
  const result = await syncPlannerData(
    api,
    accessToken,
    localData,
    savedCursor,
    lastSyncedData
  )

  // Persist the merged planner data before advancing the remote cursor. The
  // acknowledged snapshot is written last: a failed snapshot write only causes
  // safe duplicate sends on the next run, never a missed local change.
  await saveData(result.data)
  await saveSyncCursor(userId, result.cursor)
  await saveSyncedSnapshot(userId, result.data)

  return result
}
