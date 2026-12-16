import { emptyData, type PlannerData, type Task, type ClassEvent, type Deadline, type Priority } from './types'
import { persianToGregorian } from './date'

const KEY = 'student-planner-data-v1'
const LEGACY_KEYS = ['arshia_planner_data', 'planner_local_data']

function normalizeDigits(value: string) {
  return value.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
}

function normalizeDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const raw = normalizeDigits(value.trim())

  // User-facing slash dates and 13xx/14xx hyphen dates are Solar Hijri.
  // ISO Gregorian dates (normally 19xx/20xx) remain an internal interchange format.
  const separated = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(raw)
  if (separated) {
    const year = Number(separated[1])
    const month = Number(separated[3])
    const day = Number(separated[4])
    if (separated[2] === '/' || (year >= 1200 && year <= 1499)) {
      try { return persianToGregorian(year, month, day) }
      catch { return undefined }
    }
  }

  // Validate a real YYYY-MM-DD Gregorian ISO date before accepting it internally.
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (!iso) return undefined
  const year = Number(iso[1]), month = Number(iso[2]), day = Number(iso[3])
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= lengths[month - 1] ? raw : undefined
}

function normalizePriority(value: unknown): Priority {
  if (value === 1 || value === '1' || value === 'urgent' || value === 'فوری') return 'urgent'
  if (value === 2 || value === '2' || value === 'important' || value === 'مهم') return 'important'
  return 'normal'
}

function finiteNumber(value: unknown, fallback: number): number {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

/** Converts both the current format and the earlier Gemini planner JSON format. */
export function normalizePlannerData(input: unknown): PlannerData | null {
  if (!input || typeof input !== 'object') return null
  const wrapper=input as Record<string, unknown>
  const raw=(wrapper.data && typeof wrapper.data === 'object' ? wrapper.data : wrapper) as Record<string, unknown>
  const hasCurrent=Array.isArray(raw.tasks) || Array.isArray(raw.deadlines)
  const hasLegacy=Array.isArray(raw.todos) || Array.isArray(raw.exams)
  if (!Array.isArray(raw.classes) || (!hasCurrent && !hasLegacy)) return null

  const now=Date.now()
  const classes=(raw.classes as any[]).filter(Boolean).map((item,index):ClassEvent=>({
    id:String(item.id || `legacy-class-${index}`),
    title:String(item.title ?? item.name ?? 'برنامه بدون عنوان'),
    day:Math.max(0,Math.min(6,Number(item.day)||0)),
    start:String(item.start || '08:00'),
    end:String(item.end || '09:00'),
    color:String(item.color || 'blue'),
    ...(item.location ? {location:String(item.location)} : {}),
    ...(item.notes ? {notes:String(item.notes)} : {}),
    updatedAt:finiteNumber(item.updatedAt,now+index),
    ...(item.deleted ? {deleted:true} : {})
  }))

  const currentDeadlines=Array.isArray(raw.deadlines) ? raw.deadlines as any[] : []
  const oldExams=Array.isArray(raw.exams) ? raw.exams as any[] : []
  const deadlines:Deadline[]=[
    ...currentDeadlines.filter(Boolean).map((item,index):Deadline|null=>{
      const date=normalizeDate(item.date)
      if(!date) return null
      return {
        id:String(item.id || `deadline-${index}`),
        title:String(item.title || 'رویداد بدون عنوان'),
        date,
        ...(item.time ? {time:String(item.time)} : {}),
        kind:(item.kind==='deadline'||item.kind==='event'?item.kind:'exam') as Deadline['kind'],
        ...(item.notes ? {notes:String(item.notes)} : {}),
        updatedAt:finiteNumber(item.updatedAt,now+index),
        ...(item.deleted ? {deleted:true} : {})
      }
    }).filter((item):item is Deadline=>item!==null),
    ...oldExams.map((item,index):Deadline|null=>{
      const date=normalizeDate(item.date)
      if(!date) return null
      const type=String(item.type || '')
      const kind:Deadline['kind']=/ددلاین|پروژه/i.test(type)?'deadline':/کوییز/i.test(type)?'event':'exam'
      return {id:String(item.id || `legacy-exam-${index}`),title:String(item.title || 'امتحان بدون عنوان'),date,...(item.time?{time:String(item.time)}:{}),kind,updatedAt:finiteNumber(item.updatedAt,now+1000+index),...(item.deleted?{deleted:true}:{})}
    }).filter((item):item is Deadline=>item!==null)
  ]

  const currentTasks=Array.isArray(raw.tasks) ? raw.tasks as any[] : []
  const oldTodos=Array.isArray(raw.todos) ? raw.todos as any[] : []
  const normalizeTask=(item:any,index:number,legacy=false):Task=>{
    const due=normalizeDate(item.due)
    const requestedTime=typeof item.dueTime==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.dueTime) ? item.dueTime : undefined
    // Existing tasks that only had a date are interpreted as due at the end of that day.
    const dueTime=due ? (requestedTime || '23:59') : undefined
    let dueAt:string|undefined
    const timestampToISO=(timestamp:number):string|undefined=>{
      if(!Number.isFinite(timestamp)||timestamp<=0) return undefined
      const date=new Date(timestamp)
      return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
    }
    if(typeof item.dueAt==='number') dueAt=timestampToISO(item.dueAt)
    else if(typeof item.dueAt==='string' && item.dueAt.trim()) {
      const numeric=Number(item.dueAt)
      const parsed=Number.isFinite(numeric) && numeric>0 ? numeric : Date.parse(item.dueAt)
      dueAt=timestampToISO(parsed)
    }
    if(due && !dueAt) {
      const [year,month,day]=due.split('-').map(Number)
      const [hour,minute]=(dueTime || '23:59').split(':').map(Number)
      dueAt=new Date(year,month-1,day,hour,minute,0,0).toISOString()
    }
    return {
      id:String(item.id || `${legacy?'legacy-task':'task'}-${index}`),
      title:String(item.title ?? item.text ?? 'وظیفه بدون عنوان'),
      priority:normalizePriority(item.priority),
      ...(due ? {due,dueTime} : {}),
      ...(dueAt ? {dueAt} : {}),
      done:Boolean(item.done),
      ...(item.notes ? {notes:String(item.notes)} : {}),
      updatedAt:finiteNumber(item.updatedAt,now+(legacy?2000:0)+index),
      ...(item.deleted?{deleted:true}:{})
    }
  }
  const tasks:Task[]=[...currentTasks.filter(Boolean).map((item,index)=>normalizeTask(item,index)),...oldTodos.filter(Boolean).map((item,index)=>normalizeTask(item,index,true))]

  return {tasks,classes,deadlines,revision:finiteNumber(raw.revision,now)}
}

function hasAnyRecords(data:PlannerData) {
  return data.tasks.length+data.classes.length+data.deadlines.length>0
}

const DB_NAME = 'navanote-local'
const DB_VERSION = 1
const STORE_NAME = 'records'
const DATA_RECORD_KEY = 'planner-data'
const FALLBACK_KEY = 'navanote-storage-fallback-v1'

export type StorageStatus = {
  engine: 'indexeddb' | 'localstorage'
  persistent: boolean
  migration: 'pending' | 'ready' | 'migrated' | 'recovered' | 'fallback'
  message: string
}

type StoredRecord = {
  schemaVersion: 1
  savedAt: number
  payload: PlannerData
}

let cachedData: PlannerData | null = null
let databasePromise: Promise<IDBDatabase> | null = null
let writeQueue: Promise<void> = Promise.resolve()
let storageStatus: StorageStatus = {
  engine: 'localstorage',
  persistent: false,
  migration: 'pending',
  message: 'در حال آماده‌سازی ذخیره‌سازی محلی…'
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise
  databasePromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB در این محیط در دسترس نیست.'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => reject(request.error || new Error('بازکردن پایگاه داده محلی ناموفق بود.'))
    request.onblocked = () => reject(new Error('پایگاه داده محلی توسط زبانه دیگری مسدود شده است.'))
  })
  return databasePromise
}

function readRecord(db: IDBDatabase, key: string): Promise<unknown | null> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly')
    const request = transaction.objectStore(STORE_NAME).get(key)
    request.onsuccess = () => resolve(request.result ?? null)
    request.onerror = () => reject(request.error || new Error('خواندن اطلاعات محلی ناموفق بود.'))
    transaction.onabort = () => reject(transaction.error || new Error('تراکنش خواندن اطلاعات لغو شد.'))
  })
}

function writeRecord(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(value, key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || new Error('نوشتن اطلاعات محلی ناموفق بود.'))
    transaction.onabort = () => reject(transaction.error || new Error('تراکنش ذخیره‌سازی لغو شد.'))
  })
}

function parseStoredRecord(value: unknown): { data: PlannerData; savedAt: number } | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const data = normalizePlannerData(record.payload ?? record.data ?? value)
  if (!data) return null
  const savedAt = typeof record.savedAt === 'number' && Number.isFinite(record.savedAt) ? record.savedAt : 0
  return { data, savedAt }
}

function readFallbackRecord(): { data: PlannerData; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY)
    if (!raw) return null
    return parseStoredRecord(JSON.parse(raw))
  } catch {
    return null
  }
}

function preserveDamagedLocalData(key: string, raw: string) {
  try {
    const recoveryKey = 'student-planner-recovery-' + Date.now() + '-' + key
    localStorage.setItem(recoveryKey, raw)
  } catch { /* Preserve the original key if storage is unavailable or full. */ }
}

function readLegacyLocalData(): { data: PlannerData; source: string } {
  let current: PlannerData | null = null
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) current = normalizePlannerData(JSON.parse(raw))
  } catch {
    try {
      const damaged = localStorage.getItem(KEY)
      if (damaged) preserveDamagedLocalData(KEY, damaged)
    } catch { /* Keep the original payload untouched. */ }
  }

  if (current && hasAnyRecords(current)) return { data: current, source: KEY }

  for (const legacyKey of LEGACY_KEYS) {
    try {
      const raw = localStorage.getItem(legacyKey)
      if (!raw) continue
      const migrated = normalizePlannerData(JSON.parse(raw))
      if (migrated && hasAnyRecords(migrated)) return { data: migrated, source: legacyKey }
    } catch {
      try {
        const damaged = localStorage.getItem(legacyKey)
        if (damaged) preserveDamagedLocalData(legacyKey, damaged)
      } catch { /* Keep the original payload untouched. */ }
    }
  }

  return { data: current || emptyData, source: current ? KEY : 'empty' }
}

function createStoredRecord(data: PlannerData, savedAt = Date.now()): StoredRecord {
  return {
    schemaVersion: 1,
    savedAt,
    payload: JSON.parse(JSON.stringify(data)) as PlannerData
  }
}

async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.persist !== 'function') return false
    if (typeof navigator.storage.persisted === 'function' && await navigator.storage.persisted()) return true
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

/**
 * Opens the versioned IndexedDB store and migrates the existing localStorage
 * payload exactly once. The original localStorage values are deliberately kept
 * as a recovery mirror until a later cleanup release.
 */
export async function initializeStorage(): Promise<StorageStatus> {
  const local = readLegacyLocalData()
  const fallback = readFallbackRecord()

  try {
    const db = await openDatabase()
    const rawCurrent = await readRecord(db, DATA_RECORD_KEY)
    let current = parseStoredRecord(rawCurrent)

    if (rawCurrent && !current) {
      await writeRecord(db, 'recovery-' + Date.now(), rawCurrent)
    }

    if (fallback && (!current || fallback.savedAt > current.savedAt)) {
      const recoveredRecord = createStoredRecord(fallback.data, fallback.savedAt || Date.now())
      await writeRecord(db, DATA_RECORD_KEY, recoveredRecord)
      const verified = parseStoredRecord(await readRecord(db, DATA_RECORD_KEY))
      if (!verified || JSON.stringify(verified.data) !== JSON.stringify(fallback.data)) {
        throw new Error('تأیید بازیابی نسخه پشتیبان محلی ناموفق بود.')
      }
      cachedData = verified.data
      try { localStorage.removeItem(FALLBACK_KEY) } catch { /* The verified database copy is authoritative. */ }
      storageStatus = {
        engine: 'indexeddb',
        persistent: false,
        migration: 'recovered',
        message: 'اطلاعات نسخه پشتیبان بازیابی و در IndexedDB تأیید شد.'
      }
    } else if (current) {
      cachedData = current.data
      if (fallback) {
        try { localStorage.removeItem(FALLBACK_KEY) } catch { /* Ignore cleanup failure. */ }
      }
      storageStatus = {
        engine: 'indexeddb',
        persistent: false,
        migration: 'ready',
        message: 'اطلاعات از پایگاه داده محلی نسخه‌دار بارگذاری شد.'
      }
    } else {
      const initialRecord = createStoredRecord(local.data)
      await writeRecord(db, DATA_RECORD_KEY, initialRecord)
      const verified = parseStoredRecord(await readRecord(db, DATA_RECORD_KEY))
      if (!verified || JSON.stringify(verified.data) !== JSON.stringify(local.data)) {
        throw new Error('تأیید انتقال اطلاعات قدیمی به پایگاه داده جدید ناموفق بود.')
      }
      cachedData = verified.data
      storageStatus = {
        engine: 'indexeddb',
        persistent: false,
        migration: local.source === 'empty' ? 'ready' : 'migrated',
        message: local.source === 'empty'
          ? 'پایگاه داده محلی آماده شد.'
          : 'اطلاعات قدیمی با موفقیت منتقل و با خواندن مجدد تأیید شد.'
      }
    }

    const persistent = await requestPersistentStorage()
    storageStatus = {
      ...storageStatus,
      persistent,
      message: persistent
        ? storageStatus.message + ' نگهداری پایدار فضای ذخیره‌سازی نیز تأیید شد.'
        : storageStatus.message + ' مرورگر نگهداری پایدار را تضمین نکرد؛ نسخه پشتیبان دوره‌ای نگه دار.'
    }
  } catch (error) {
    const newestFallback = readFallbackRecord()
    cachedData = newestFallback?.data || local.data
    storageStatus = {
      engine: 'localstorage',
      persistent: false,
      migration: 'fallback',
      message: 'IndexedDB در دسترس نبود؛ ذخیره‌سازی جایگزین فعال شد. ' +
        (error instanceof Error ? error.message : 'خطای ناشناخته')
    }
  }

  return getStorageStatus()
}

export function getStorageStatus(): StorageStatus {
  return { ...storageStatus }
}

/** Synchronous read from the cache after initializeStorage() has completed. */
export function loadData(): PlannerData {
  if (cachedData) return cachedData
  const local = readLegacyLocalData()
  cachedData = local.data
  return cachedData
}

/**
 * Serializes writes and verifies each IndexedDB write by reading it back.
 * A localStorage recovery record is kept if IndexedDB becomes unavailable.
 */
export function saveData(data: PlannerData): Promise<void> {
  const cloned = JSON.parse(JSON.stringify(data)) as PlannerData
  // Normalize before persistence so read-back verification compares one canonical representation.
  const canonical = normalizePlannerData(cloned) || cloned
  const snapshot: PlannerData = {
    ...canonical,
    revision: Math.max(Date.now(), finiteNumber(canonical.revision, 0) + 1)
  }
  cachedData = snapshot
  const record = createStoredRecord(snapshot)

  const run = async () => {
    if (storageStatus.engine === 'indexeddb' && databasePromise) {
      try {
        const db = await databasePromise
        await writeRecord(db, DATA_RECORD_KEY, record)
        const verified = parseStoredRecord(await readRecord(db, DATA_RECORD_KEY))
        if (!verified || JSON.stringify(verified.data) !== JSON.stringify(snapshot)) {
          throw new Error('اطلاعات ذخیره شد اما تأیید خواندن مجدد مطابقت نداشت.')
        }
        try {
          localStorage.setItem(KEY, JSON.stringify(snapshot))
          localStorage.removeItem(FALLBACK_KEY)
        } catch { /* IndexedDB remains the verified primary store. */ }
        storageStatus = {
          ...storageStatus,
          engine: 'indexeddb',
          message: storageStatus.persistent
            ? 'اطلاعات روی دستگاه ذخیره و صحت آن با خواندن مجدد تأیید شد.'
            : 'اطلاعات در IndexedDB ذخیره شد؛ نگهداری پایدار مرورگر تأیید نشده است.'
        }
        return
      } catch (error) {
        try {
          localStorage.setItem(FALLBACK_KEY, JSON.stringify(record))
          localStorage.setItem(KEY, JSON.stringify(snapshot))
          storageStatus = {
            engine: 'localstorage',
            persistent: false,
            migration: 'fallback',
            message: 'ذخیره‌سازی اصلی موقتاً در دسترس نبود؛ نسخه جایگزین محلی ثبت شد. ' +
              (error instanceof Error ? error.message : '')
          }
          return
        } catch {
          throw new Error('ذخیره اطلاعات در پایگاه داده و نسخه جایگزین محلی هر دو ناموفق بودند.')
        }
      }
    }

    try {
      localStorage.setItem(FALLBACK_KEY, JSON.stringify(record))
      localStorage.setItem(KEY, JSON.stringify(snapshot))
      storageStatus = {
        engine: 'localstorage',
        persistent: false,
        migration: 'fallback',
        message: 'اطلاعات در ذخیره‌سازی جایگزین محلی ثبت شد؛ از فایل پشتیبان نیز استفاده کن.'
      }
    } catch {
      throw new Error('فضای ذخیره‌سازی دستگاه در دسترس نیست؛ فوراً از اطلاعات خروجی پشتیبان بگیر.')
    }
  }

  const next = writeQueue.then(run, run)
  writeQueue = next.catch(() => undefined)
  return next
}

type SyncCursorRecord = {
  schemaVersion: 1
  accountId: string
  cursor: string
  savedAt: number
}

const DEVICE_KEY_RECORD = 'device-key-v1'

function validCursor(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\\d{1,19}$/.test(value)) return false
  try { return BigInt(value) <= 9223372036854775807n }
  catch { return false }
}

function syncCursorRecordKey(accountId: string): string {
  const normalized = accountId.trim()
  if (!normalized || normalized.length > 128) {
    throw new Error('شناسه حساب برای ذخیره وضعیت همگام‌سازی معتبر نیست.')
  }
  return `sync-cursor-v1:${normalized}`
}

/** Cursor is non-secret metadata and is stored separately for each account. */
export async function loadSyncCursor(accountId: string): Promise<string> {
  const key = syncCursorRecordKey(accountId)
  const fallbackKey = `navanote-${key}`

  try {
    const db = await openDatabase()
    const value = await readRecord(db, key)
    const indexedCursor = value && typeof value === 'object'
      ? (value as Partial<SyncCursorRecord>)
      : null
    const indexedValue = indexedCursor?.schemaVersion === 1 &&
      indexedCursor.accountId === accountId &&
      validCursor(indexedCursor.cursor)
      ? indexedCursor.cursor
      : '0'

    // If an IndexedDB write failed after planner data was saved, a newer
    // fallback cursor must win; otherwise prefer the verified IndexedDB value.
    let fallbackValue = '0'
    try {
      const fallback = localStorage.getItem(fallbackKey)
      if (fallback && validCursor(fallback)) fallbackValue = fallback
    } catch { /* IndexedDB remains usable when browser storage is restricted. */ }
    const selected = BigInt(fallbackValue) > BigInt(indexedValue)
      ? fallbackValue
      : indexedValue

    if (selected !== indexedValue) {
      await writeRecord(db, key, {
        schemaVersion: 1,
        accountId,
        cursor: selected,
        savedAt: Date.now()
      } satisfies SyncCursorRecord)
      const verified = await readRecord(db, key) as Partial<SyncCursorRecord> | null
      if (
        !verified ||
        verified.schemaVersion !== 1 ||
        verified.accountId !== accountId ||
        verified.cursor !== selected
      ) throw new Error('تأیید بازیابی cursor همگام‌سازی ناموفق بود.')
    }

    if (selected !== '0') return selected
    return '0'
  } catch {
    try {
      const fallback = localStorage.getItem(fallbackKey)
      return validCursor(fallback) ? fallback : '0'
    } catch {
      return '0'
    }
  }
}

/**
 * Persist the cursor only after planner data has been saved successfully.
 * Replaying a page is safe; advancing the cursor before saving its payload is not.
 */
export async function saveSyncCursor(accountId: string, cursor: string): Promise<void> {
  if (!validCursor(cursor)) throw new Error('مقدار cursor همگام‌سازی معتبر نیست.')
  const key = syncCursorRecordKey(accountId)
  const fallbackKey = `navanote-${key}`
  const record: SyncCursorRecord = {
    schemaVersion: 1,
    accountId,
    cursor,
    savedAt: Date.now()
  }

  try {
    const db = await openDatabase()
    await writeRecord(db, key, record)
    const verified = await readRecord(db, key) as Partial<SyncCursorRecord> | null
    if (
      !verified ||
      verified.schemaVersion !== 1 ||
      verified.accountId !== accountId ||
      verified.cursor !== cursor
    ) throw new Error('تأیید ذخیره cursor با خواندن مجدد ناموفق بود.')

    try { localStorage.removeItem(fallbackKey) } catch { /* Optional fallback cleanup. */ }
  } catch (error) {
    try {
      localStorage.setItem(fallbackKey, cursor)
    } catch {
      throw new Error(
        'ذخیره وضعیت همگام‌سازی ناموفق بود؛ اطلاعات برنامه حذف نشده‌اند. ' +
        (error instanceof Error ? error.message : '')
      )
    }
  }
}


type SyncedSnapshotRecord = {
  schemaVersion: 1
  accountId: string
  savedAt: number
  payload: PlannerData
}

function syncedSnapshotRecordKey(accountId: string): string {
  const normalized = accountId.trim()
  if (!normalized || normalized.length > 128) {
    throw new Error('شناسه حساب برای ثبت وضعیت همگام‌سازی معتبر نیست.')
  }
  return `synced-snapshot-v1:${normalized}`
}

function parseSyncedSnapshot(value: unknown, accountId: string): PlannerData | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Partial<SyncedSnapshotRecord>
  if (
    record.schemaVersion !== 1 ||
    record.accountId !== accountId ||
    typeof record.savedAt !== 'number' ||
    !Number.isFinite(record.savedAt) ||
    !record.payload
  ) return null
  return normalizePlannerData(record.payload)
}

/**
 * Last acknowledged cloud state for this account on this installation.
 * It is non-secret metadata used to calculate outbound deltas; it is never
 * included in user backups or shared between accounts.
 */
export async function loadSyncedSnapshot(accountId: string): Promise<PlannerData | null> {
  const key = syncedSnapshotRecordKey(accountId)
  const fallbackKey = `navanote-${key}`

  try {
    const db = await openDatabase()
    const indexed = parseSyncedSnapshot(await readRecord(db, key), accountId)
    if (indexed) return indexed

    let fallback: PlannerData | null = null
    try {
      const raw = localStorage.getItem(fallbackKey)
      fallback = raw ? parseSyncedSnapshot(JSON.parse(raw), accountId) : null
    } catch { /* IndexedDB remains the primary metadata store. */ }

    if (!fallback) return null

    const record: SyncedSnapshotRecord = {
      schemaVersion: 1,
      accountId,
      savedAt: Date.now(),
      payload: fallback
    }
    await writeRecord(db, key, record)
    const verified = parseSyncedSnapshot(await readRecord(db, key), accountId)
    if (!verified || JSON.stringify(verified) !== JSON.stringify(fallback)) {
      throw new Error('تأیید بازیابی وضعیت همگام‌سازی ناموفق بود.')
    }
    return verified
  } catch {
    try {
      const raw = localStorage.getItem(fallbackKey)
      return raw ? parseSyncedSnapshot(JSON.parse(raw), accountId) : null
    } catch {
      return null
    }
  }
}

export async function saveSyncedSnapshot(accountId: string, data: PlannerData): Promise<void> {
  const key = syncedSnapshotRecordKey(accountId)
  const fallbackKey = `navanote-${key}`
  const payload = normalizePlannerData(data)
  if (!payload) throw new Error('داده برای ثبت وضعیت همگام‌سازی معتبر نیست.')

  const record: SyncedSnapshotRecord = {
    schemaVersion: 1,
    accountId,
    savedAt: Date.now(),
    payload
  }
  let indexedError: unknown = null

  try {
    const db = await openDatabase()
    await writeRecord(db, key, record)
    const verified = parseSyncedSnapshot(await readRecord(db, key), accountId)
    if (!verified || JSON.stringify(verified) !== JSON.stringify(payload)) {
      throw new Error('تأیید ذخیره وضعیت همگام‌سازی با خواندن مجدد ناموفق بود.')
    }
    try { localStorage.removeItem(fallbackKey) } catch { /* IndexedDB is authoritative. */ }
    return
  } catch (error) {
    indexedError = error
  }

  try {
    localStorage.setItem(fallbackKey, JSON.stringify(record))
    const verified = parseSyncedSnapshot(
      JSON.parse(localStorage.getItem(fallbackKey) || 'null'),
      accountId
    )
    if (!verified || JSON.stringify(verified) !== JSON.stringify(payload)) {
      throw new Error('تأیید ذخیره جایگزین وضعیت همگام‌سازی ناموفق بود.')
    }
  } catch {
    throw new Error(
      'ذخیره وضعیت همگام‌سازی ناموفق بود؛ در اجرای بعدی ممکن است برخی موارد دوباره ارسال شوند. ' +
      (indexedError instanceof Error ? indexedError.message : '')
    )
  }
}

type CloudBootstrapRecord = {
  schemaVersion: 1
  accountId: string
  completedAt: number
}

function cloudBootstrapRecordKey(accountId: string): string {
  const normalized = accountId.trim()
  if (!normalized || normalized.length > 128) {
    throw new Error('شناسه حساب برای ثبت وضعیت انتقال اولیه معتبر نیست.')
  }
  return `cloud-bootstrap-v1:${normalized}`
}

/**
 * Initial legacy-to-cloud migration is device-local metadata. Each installation
 * must complete its own bootstrap before automatic account sync takes over.
 */
export async function hasCompletedCloudBootstrap(accountId: string): Promise<boolean> {
  const key = cloudBootstrapRecordKey(accountId)
  const isComplete = (value: unknown): value is CloudBootstrapRecord => {
    if (!value || typeof value !== 'object') return false
    const record = value as Partial<CloudBootstrapRecord>
    return record.schemaVersion === 1 &&
      record.accountId === accountId &&
      typeof record.completedAt === 'number' &&
      Number.isFinite(record.completedAt) &&
      record.completedAt > 0
  }

  try {
    const db = await openDatabase()
    const indexed = await readRecord(db, key)
    if (isComplete(indexed)) return true

    let fallback: unknown = null
    try {
      const raw = localStorage.getItem(`navanote-${key}`)
      fallback = raw ? JSON.parse(raw) : null
    } catch { /* IndexedDB remains the primary metadata store. */ }

    if (!isComplete(fallback)) return false

    await writeRecord(db, key, fallback)
    const verified = await readRecord(db, key)
    return isComplete(verified)
  } catch {
    try {
      const raw = localStorage.getItem(`navanote-${key}`)
      return isComplete(raw ? JSON.parse(raw) : null)
    } catch {
      return false
    }
  }
}

export async function markCloudBootstrapComplete(accountId: string): Promise<void> {
  const key = cloudBootstrapRecordKey(accountId)
  const record: CloudBootstrapRecord = {
    schemaVersion: 1,
    accountId,
    completedAt: Date.now()
  }
  let indexedError: unknown = null

  try {
    const db = await openDatabase()
    await writeRecord(db, key, record)
    const verified = await readRecord(db, key)
    if (
      !verified ||
      typeof verified !== 'object' ||
      (verified as Partial<CloudBootstrapRecord>).schemaVersion !== 1 ||
      (verified as Partial<CloudBootstrapRecord>).accountId !== accountId ||
      (verified as Partial<CloudBootstrapRecord>).completedAt !== record.completedAt
    ) {
      throw new Error('تأیید ذخیره وضعیت انتقال اولیه ناموفق بود.')
    }
    return
  } catch (error) {
    indexedError = error
  }

  try {
    localStorage.setItem(`navanote-${key}`, JSON.stringify(record))
    const verified = JSON.parse(localStorage.getItem(`navanote-${key}`) || 'null') as unknown
    if (
      !verified ||
      typeof verified !== 'object' ||
      (verified as Partial<CloudBootstrapRecord>).schemaVersion !== 1 ||
      (verified as Partial<CloudBootstrapRecord>).accountId !== accountId ||
      (verified as Partial<CloudBootstrapRecord>).completedAt !== record.completedAt
    ) {
      throw new Error('تأیید ذخیره جایگزین انتقال اولیه ناموفق بود.')
    }
  } catch {
    throw new Error(
      'وضعیت انتقال اولیه ذخیره نشد؛ Sync خودکار فعال نشد. ' +
      (indexedError instanceof Error ? indexedError.message : '')
    )
  }
}

/** Device identity is not a credential; it is a stable per-installation identifier. */
const fallbackDeviceKey = 'navanote-device-key-v1'
let deviceKeyPromise: Promise<string> | null = null

function isValidDeviceKey(value: unknown): value is string {
  return typeof value === 'string' && /^device_[A-Za-z0-9_-]{16,96}$/.test(value)
}

function createDeviceKey(): string {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error('ساخت شناسه پایدار دستگاه در این محیط پشتیبانی نمی‌شود.')
  }
  return `device_${globalThis.crypto.randomUUID().replace(/-/g, '')}`
}

async function resolveDeviceKey(): Promise<string> {
  try {
    const db = await openDatabase()
    // A single read-write transaction serializes competing tabs so they
    // converge on the same installation identifier.
    return await new Promise<string>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      const request = store.get(DEVICE_KEY_RECORD)
      let selected: string | null = null
      request.onsuccess = () => {
        if (isValidDeviceKey(request.result)) {
          selected = request.result
          return
        }

        let recovered: string | null = null
        try {
          const value = localStorage.getItem(fallbackDeviceKey)
          if (isValidDeviceKey(value)) recovered = value
        } catch { /* Generate a new persistent identifier below. */ }

        selected = recovered || createDeviceKey()
        store.put(selected, DEVICE_KEY_RECORD)
      }
      request.onerror = () => reject(request.error || new Error('خواندن شناسه دستگاه ناموفق بود.'))
      transaction.oncomplete = () => {
        if (selected) resolve(selected)
        else reject(new Error('تراکنش شناسه دستگاه بدون نتیجه پایان یافت.'))
      }
      transaction.onerror = () => reject(transaction.error || new Error('ذخیره شناسه دستگاه ناموفق بود.'))
      transaction.onabort = () => reject(transaction.error || new Error('تراکنش شناسه دستگاه لغو شد.'))
    })
  } catch (error) {
    try {
      const current = localStorage.getItem(fallbackDeviceKey)
      if (isValidDeviceKey(current)) return current

      const generated = createDeviceKey()
      localStorage.setItem(fallbackDeviceKey, generated)
      if (localStorage.getItem(fallbackDeviceKey) !== generated) {
        throw new Error('تأیید شناسه جایگزین دستگاه ناموفق بود.')
      }
      return generated
    } catch {
      throw new Error(
        'ساخت یا ذخیره شناسه پایدار دستگاه ناموفق بود. ' +
        (error instanceof Error ? error.message : '')
      )
    }
  }
}

export function getOrCreateDeviceKey(): Promise<string> {
  if (!deviceKeyPromise) {
    deviceKeyPromise = resolveDeviceKey().catch(error => {
      deviceKeyPromise = null
      throw error
    })
  }
  return deviceKeyPromise
}

export function mergeData(local: PlannerData, remote: PlannerData): PlannerData {
  const mergeList = <T extends {id:string; updatedAt:number; deleted?:boolean}>(a:T[], b:T[]) => {
    const map = new Map<string,T>()
    for (const item of [...a, ...b]) {
      const old = map.get(item.id)
      if (!old || item.updatedAt >= old.updatedAt) map.set(item.id, item)
    }
    return [...map.values()]
  }
  return {
    tasks: mergeList(local.tasks, remote.tasks),
    classes: mergeList(local.classes, remote.classes),
    deadlines: mergeList(local.deadlines, remote.deadlines),
    revision: Math.max(local.revision, remote.revision)
  }
}
