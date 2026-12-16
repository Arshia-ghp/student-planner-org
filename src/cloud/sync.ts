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
// Keep JSON under Fastify's 256 KiB body limit with margin for future headers/fields.
const MAX_PUSH_BODY_BYTES = 220 * 1024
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

export type PlannerSyncConflict = {
  entityType: 'task' | 'class' | 'deadline'
  recordId: string
  localPayload: Task | ClassEvent | Deadline
  remotePayload: Task | ClassEvent | Deadline
  serverVersion: string
}

export class PlannerSyncConflictError extends Error {
  readonly conflict: PlannerSyncConflict

  constructor(conflict: PlannerSyncConflict) {
    super('record_conflict')
    this.name = 'PlannerSyncConflictError'
    this.conflict = conflict
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizePushError(
  error: unknown,
  changes: CloudSyncChange[]
): unknown {
  if (
    !(error instanceof NavaNoteApiError) ||
    error.status !== 409 ||
    error.code !== 'record_conflict' ||
    !isRecord(error.details)
  ) return error

  const details = error.details
  if (
    (details.entityType !== 'task' && details.entityType !== 'class' && details.entityType !== 'deadline') ||
    typeof details.recordId !== 'string' ||
    !isRecord(details.current) ||
    typeof details.current.serverVersion !== 'string' ||
    !isRecord(details.current.payload) ||
    typeof details.current.payload.id !== 'string'
  ) return error

  const local = changes.find(change =>
    change.entityType === details.entityType && change.recordId === details.recordId
  )
  if (!local) return error

  return new PlannerSyncConflictError({
    entityType: details.entityType,
    recordId: details.recordId,
    localPayload: local.payload,
    remotePayload: details.current.payload as Task | ClassEvent | Deadline,
    serverVersion: details.current.serverVersion
  })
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

  const changed = <T extends { id: string; updatedAt: number; deleted?: boolean }>(
    current: T[],
    previous: T[]
  ): T[] => {
    const currentById = new Map(current.map(item => [item.id, item]))
    const previousById = new Map(previous.map(item => [item.id, stableSerialize(item)]))
    const updated = current.filter(item =>
      previousById.get(item.id) !== stableSerialize(item)
    )

    // A record can be physically absent after importing/replacing a backup.
    // Convert that absence into a tombstone so it is removed on every device.
    const removed = previous
      .filter(item => !currentById.has(item.id))
      .map(item => item.deleted
        ? item
        : {
            ...item,
            deleted: true,
            updatedAt: Math.max(Date.now(), item.updatedAt + 1)
          } as T
      )

    return [...updated, ...removed]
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

    if (!retryable) throw normalizePushError(error, changes)

    // The operation ID is intentionally unchanged: the server returns the
    // stored response if the first request committed but its response was lost.
    await new Promise(resolve => setTimeout(resolve, 350))
    try {
      return await api.pushSync(accessToken, operationId, changes)
    } catch (retryError) {
      throw normalizePushError(retryError, changes)
    }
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
  const batches: CloudSyncChange[][] = []
  let pendingBatch: CloudSyncChange[] = []

  const bodyBytes = (changes: CloudSyncChange[]) => new TextEncoder().encode(
    JSON.stringify({
      operationId: '00000000-0000-0000-0000-000000000000',
      changes
    })
  ).byteLength

  for (const change of outbound) {
    const candidate = [...pendingBatch, change]
    if (
      candidate.length > PUSH_BATCH_SIZE ||
      bodyBytes(candidate) > MAX_PUSH_BODY_BYTES
    ) {
      if (pendingBatch.length === 0) {
        throw new Error('یک مورد برنامه از سقف اندازه مجاز درخواست Sync بزرگ‌تر است.')
      }
      batches.push(pendingBatch)
      pendingBatch = [change]
      if (bodyBytes(pendingBatch) > MAX_PUSH_BODY_BYTES) {
        throw new Error('یک مورد برنامه از سقف اندازه مجاز درخواست Sync بزرگ‌تر است.')
      }
    } else {
      pendingBatch = candidate
    }
  }
  if (pendingBatch.length > 0) batches.push(pendingBatch)

  for (const batch of batches) {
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
  localData: PlannerData,
  getLatestLocalData: () => PlannerData = () => localData,
  onMergedDataChange?: (data: PlannerData) => void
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

  // Rebase the network result onto the latest in-memory state. The user may
  // have edited or added records while push/pull was in flight; persisting the
  // original request snapshot here would briefly overwrite those newer edits.
  const latestLocalData = getLatestLocalData()
  const persistedData = mergeData(latestLocalData, result.data)
  onMergedDataChange?.(persistedData)

  // Persist the rebased local data before advancing the remote cursor. Keep the
  // acknowledged baseline equal to what the server actually confirmed, not the
  // rebased data: newer local edits must remain eligible for the next push.
  await saveData(persistedData)
  await saveSyncCursor(userId, result.cursor)
  await saveSyncedSnapshot(userId, result.data)

  return { ...result, data: persistedData }
}

function replaceConflictRecord(
  data: PlannerData,
  entityType: PlannerSyncConflict['entityType'],
  payload: Task | ClassEvent | Deadline
): PlannerData {
  if (entityType === 'task') {
    const item = payload as Task
    return {
      ...data,
      tasks: data.tasks.some(x => x.id === item.id)
        ? data.tasks.map(x => x.id === item.id ? item : x)
        : [...data.tasks, item]
    }
  }
  if (entityType === 'class') {
    const item = payload as ClassEvent
    return {
      ...data,
      classes: data.classes.some(x => x.id === item.id)
        ? data.classes.map(x => x.id === item.id ? item : x)
        : [...data.classes, item]
    }
  }
  const item = payload as Deadline
  return {
    ...data,
    deadlines: data.deadlines.some(x => x.id === item.id)
      ? data.deadlines.map(x => x.id === item.id ? item : x)
      : [...data.deadlines, item]
  }
}

/**
 * Resolve a record conflict only after the user chooses which version to keep.
 * "Keep cloud" updates this device and its baseline for that one record.
 * "Keep local" asks the server to overwrite only if the reviewed serverVersion
 * is still current; the server assigns a monotonic timestamp.
 */
export async function resolvePlannerSyncConflict(
  api: NavaNoteApi,
  userId: string,
  accessToken: string,
  conflict: PlannerSyncConflict,
  choice: 'keep_local' | 'keep_cloud',
  getLatestLocalData: () => PlannerData,
  onLocalDataChange: (data: PlannerData) => void
): Promise<PlannerData> {
  let chosenPayload: Task | ClassEvent | Deadline

  if (choice === 'keep_local') {
    const change: CloudSyncChange = {
      entityType: conflict.entityType,
      recordId: conflict.recordId,
      payload: conflict.localPayload as never,
      resolution: {
        strategy: 'keep_local',
        expectedServerVersion: conflict.serverVersion
      }
    }
    const response = await pushWithIdempotentRetry(
      api,
      accessToken,
      createOperationId(),
      [change]
    )
    const accepted = response.results.find(result =>
      result.entityType === conflict.entityType &&
      result.recordId === conflict.recordId
    )
    if (!accepted || accepted.status !== 'accepted') {
      throw new Error('سرور نسخه انتخاب‌شده را تأیید نکرد؛ دوباره همگام‌سازی کن.')
    }
    chosenPayload = accepted.payload
  } else {
    chosenPayload = conflict.remotePayload
  }

  // Rebase the user's choice onto the latest in-memory planner state.
  // The user may continue editing while the server accepts the resolution.
  const latestLocalData = getLatestLocalData()
  const latestConflictRecord = conflict.entityType === 'task'
    ? latestLocalData.tasks.find(item => item.id === conflict.recordId)
    : conflict.entityType === 'class'
      ? latestLocalData.classes.find(item => item.id === conflict.recordId)
      : latestLocalData.deadlines.find(item => item.id === conflict.recordId)
  const changedWhileResolving = !latestConflictRecord ||
    stableSerialize(latestConflictRecord) !== stableSerialize(conflict.localPayload)

  // Never replace a record edited or deleted after the user opened the
  // conflict prompt. Its new local version will be synced against this
  // acknowledged baseline on the next pass.
  const nextLocalData = changedWhileResolving
    ? latestLocalData
    : replaceConflictRecord(
        latestLocalData,
        conflict.entityType,
        chosenPayload
      )

  // Update the caller's ref/state synchronously before awaiting persistence,
  // so any subsequent UI edit is based on this rebased result.
  onLocalDataChange(nextLocalData)

  const previousSnapshot = await loadSyncedSnapshot(userId)
  const baseline = previousSnapshot ?? {
    tasks: [],
    classes: [],
    deadlines: [],
    revision: 0
  }
  const nextSnapshot = replaceConflictRecord(
    baseline,
    conflict.entityType,
    chosenPayload
  )

  await saveData(nextLocalData)
  await saveSyncedSnapshot(userId, nextSnapshot)
  return nextLocalData
}
