import { Capacitor } from '@capacitor/core'
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications'
import type { Deadline, ReminderOffset, Task } from './types'
import { PRODUCT_NAME } from './brand'

const CHANNEL_ID = 'navanote-record-reminders-v2'
const REMINDER_SOURCE = 'navanote-record-reminder-v2'
const LEGACY_REMINDER_SOURCE = 'planner-task-reminder'
const IDS_KEY = 'navanote-native-reminder-ids-v2'
const LEGACY_IDS_KEY = 'planner-native-reminder-ids-v1'
const DEADLINE_KIND_LABEL: Record<Deadline['kind'], string> = {
  exam: 'امتحان',
  deadline: 'ددلاین',
  event: 'رویداد'
}

export type LocalReminderStatus = {
  supported: boolean
  enabled: boolean
  exact: boolean
  message: string
  scheduled?: number
}

function isAndroidApp() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

function readIds(key: string): number[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(parsed) ? parsed.filter((value): value is number => Number.isInteger(value) && value > 0) : []
  } catch {
    return []
  }
}

function stableNotificationId(recordType: 'task'|'deadline', recordId: string, minutesBefore: number): number {
  const value = `${recordType}|${recordId}|${minutesBefore}`
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return ((hash >>> 0) % 1_900_000_000) + 1
}

function getTaskDueAt(task: Task): number | undefined {
  if (typeof task.dueAt === 'number' && Number.isFinite(task.dueAt) && task.dueAt > 0 && Number.isFinite(new Date(task.dueAt).getTime())) return task.dueAt
  if (typeof task.dueAt === 'string' && task.dueAt.trim()) {
    const numeric = Number(task.dueAt)
    if (Number.isFinite(numeric) && numeric > 0 && Number.isFinite(new Date(numeric).getTime())) return numeric
    const parsed = Date.parse(task.dueAt)
    if (Number.isFinite(parsed) && Number.isFinite(new Date(parsed).getTime())) return parsed
  }
  if (!task.due) return undefined
  const time = task.dueTime || '23:59'
  const value = new Date(`${task.due}T${time}:00`).getTime()
  return Number.isFinite(value) ? value : undefined
}

function getDeadlineDueAt(item: Deadline): number | undefined {
  // Date-only exams/events are anchored at 09:00 local time, not midnight.
  const value = new Date(`${item.date}T${item.time || '09:00'}:00`).getTime()
  return Number.isFinite(value) ? value : undefined
}

function formatLead(minutes: number): string {
  if (minutes % 10080 === 0) return `${minutes / 10080} هفته`
  if (minutes % 1440 === 0) return `${minutes / 1440} روز`
  if (minutes % 60 === 0) return `${minutes / 60} ساعت`
  return `${minutes} دقیقه`
}

async function ensureChannel() {
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'یادآوری‌های NavaNote',
    description: 'یادآوری آفلاین وظایف، امتحان‌ها، ددلاین‌ها و رویدادها',
    importance: 4,
    sound: 'planner_reminder.wav',
    vibration: true,
    lights: true,
    lightColor: '#14B8A6'
  })
}

export async function inspectLocalReminderStatus(): Promise<LocalReminderStatus> {
  if (!isAndroidApp()) return {
    supported: false, enabled: false, exact: false,
    message: 'اعلان آفلاین هنگام بسته‌بودن برنامه فقط در نسخه اندرویدی APK فعال می‌شود.'
  }
  try {
    const permission = await LocalNotifications.checkPermissions()
    if (permission.display !== 'granted') return { supported: true, enabled: false, exact: false, message: 'مجوز اعلان برنامه در Android صادر نشده است.' }
    const systemStatus = await LocalNotifications.areEnabled()
    if (!systemStatus.value) return { supported: true, enabled: false, exact: false, message: 'اعلان‌های NavaNote در تنظیمات Android خاموش شده‌اند؛ آن‌ها را فعال کن.' }

    await ensureChannel()
    const channels = await LocalNotifications.listChannels()
    const channel = channels.channels.find(item => item.id === CHANNEL_ID)
    if (channel && channel.importance === 0) return { supported: true, enabled: false, exact: false, message: 'کانال «یادآوری‌های NavaNote» در تنظیمات Android مسدود شده است؛ آن را فعال کن.' }

    const exactPermission = await LocalNotifications.checkExactNotificationSetting()
    const exact = exactPermission.exact_alarm === 'granted'
    const pending = await LocalNotifications.getPending()
    const count = pending.notifications.filter(item => item.extra?.source === REMINDER_SOURCE).length
    const quiet = Boolean(channel && typeof channel.importance === 'number' && channel.importance < 3)
    const message = exact
      ? `اعلان‌ها فعال‌اند و ${count} یادآوری وظیفه/موعد در صف گوشی قرار دارد؛ زمان‌بندی دقیق مجاز است.`
      : `اعلان‌ها فعال‌اند و ${count} یادآوری در صف گوشی قرار دارد؛ دسترسی آلارم دقیق فعال نیست و Android ممکن است آن‌ها را با تأخیر نمایش دهد.`
    return { supported: true, enabled: true, exact, scheduled: count, message: quiet ? message + ' اهمیت کانال پایین است؛ آن را در تنظیمات Android روی پیش‌فرض یا بالا قرار بده.' : message }
  } catch (error) {
    return { supported: true, enabled: false, exact: false, message: `بررسی مجوز اعلان‌ها ناموفق بود: ${error instanceof Error ? error.message : String(error)}` }
  }
}

export async function requestLocalReminderPermissions(): Promise<LocalReminderStatus> {
  if (!isAndroidApp()) return inspectLocalReminderStatus()
  let permission = await LocalNotifications.checkPermissions()
  if (permission.display !== 'granted') permission = await LocalNotifications.requestPermissions()
  if (permission.display !== 'granted') return { supported: true, enabled: false, exact: false, message: 'مجوز اعلان داده نشد. از تنظیمات Android، اعلان‌های NavaNote را فعال کن.' }
  await ensureChannel()
  let exactPermission = await LocalNotifications.checkExactNotificationSetting()
  if (exactPermission.exact_alarm !== 'granted') {
    try { await LocalNotifications.changeExactNotificationSetting() } catch { /* Inexact alarms remain available. */ }
    exactPermission = await LocalNotifications.checkExactNotificationSetting()
  }
  const exact = exactPermission.exact_alarm === 'granted'
  return { supported: true, enabled: true, exact, message: exact ? 'مجوز اعلان و آلارم دقیق فعال شد.' : 'مجوز اعلان فعال شد؛ آلارم دقیق فعال نیست و ممکن است یادآوری‌ها کمی دیرتر نمایش داده شوند.' }
}

let scheduleQueue: Promise<LocalReminderStatus> = Promise.resolve({
  supported: false, enabled: false, exact: false, message: 'هنوز بررسی نشده است.'
})

async function reconcileLocalRemindersNow(tasks: Task[], deadlines: Deadline[]): Promise<LocalReminderStatus> {
  if (!isAndroidApp()) return inspectLocalReminderStatus()
  const permission = await LocalNotifications.checkPermissions()
  if (permission.display !== 'granted') return { supported: true, enabled: false, exact: false, message: 'برای زمان‌بندی یادآوری‌ها، مجوز اعلان گوشی لازم است.' }
  const systemStatus = await LocalNotifications.areEnabled()
  if (!systemStatus.value) return { supported: true, enabled: false, exact: false, message: 'اعلان‌های NavaNote در تنظیمات Android خاموش‌اند؛ ابتدا آن‌ها را روشن کن.' }

  await ensureChannel()
  const channelStatus = await LocalNotifications.listChannels()
  const channel = channelStatus.channels.find(item => item.id === CHANNEL_ID)
  if (channel && channel.importance === 0) return { supported: true, enabled: false, exact: false, message: 'کانال یادآوری‌های NavaNote در Android مسدود است؛ آن را از تنظیمات اعلان برنامه فعال کن.' }

  let exact = false
  try { exact = (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted' } catch { exact = false }

  const previousIds = [...readIds(IDS_KEY), ...readIds(LEGACY_IDS_KEY)]
  try {
    const pending = await LocalNotifications.getPending()
    const ownedIds = pending.notifications
      .filter(item => item.extra?.source === REMINDER_SOURCE || item.extra?.source === LEGACY_REMINDER_SOURCE || previousIds.includes(item.id))
      .map(item => item.id)
    const cancelIds = [...new Set([...previousIds, ...ownedIds])]
    if (cancelIds.length) await LocalNotifications.cancel({ notifications: cancelIds.map(id => ({ id })) })
  } catch {
    if (previousIds.length) {
      try { await LocalNotifications.cancel({ notifications: [...new Set(previousIds)].map(id => ({ id })) }) } catch { /* Continue scheduling. */ }
    }
  }

  const now = Date.now()
  const notifications: LocalNotificationSchema[] = []
  const addReminders = (recordType: 'task'|'deadline', recordId: string, title: string, dueAt: number | undefined, offsets: ReminderOffset[], kindLabel: string) => {
    if (!dueAt || dueAt <= now) return
    const safeOffsets = [...new Set((Array.isArray(offsets) ? offsets : []).filter(value => Number.isInteger(value) && value >= 1 && value <= 525600))].slice(0,20)
    for (const minutesBefore of safeOffsets) {
      const remindAt = dueAt - minutesBefore * 60_000
      if (remindAt <= now + 5_000) continue
      const lead = formatLead(minutesBefore)
      notifications.push({
        id: stableNotificationId(recordType, recordId, minutesBefore),
        title: `${PRODUCT_NAME} · ${kindLabel} · ${lead} مانده`,
        body: recordType === 'task'
          ? `برای انجام «${title}» ${lead} تا پایان مهلت باقی مانده است.`
          : `${kindLabel} «${title}» ${lead} دیگر برگزار/موعدش فرا می‌رسد.`,
        channelId: CHANNEL_ID,
        smallIcon: 'ic_stat_planner',
        iconColor: '#14B8A6',
        schedule: { at: new Date(remindAt), allowWhileIdle: true },
        foreground: true,
        isExactNotification: exact,
        extra: { source: REMINDER_SOURCE, recordType, recordId, minutesBefore }
      })
    }
  }

  for (const task of tasks) {
    if (!task || task.done || task.deleted) continue
    addReminders('task', task.id, task.title, getTaskDueAt(task), task.reminders || [1440,720,360,120], 'وظیفه')
  }
  for (const item of deadlines) {
    if (!item || item.deleted) continue
    addReminders('deadline', item.id, item.title, getDeadlineDueAt(item), item.reminders || [1440,120], DEADLINE_KIND_LABEL[item.kind])
  }

  if (notifications.length) {
    const result = await LocalNotifications.schedule({ notifications })
    const ids = result.notifications.map(item => item.id)
    localStorage.setItem(IDS_KEY, JSON.stringify(ids))
    localStorage.setItem(LEGACY_IDS_KEY, '[]')
    const warning = result.warning?.message
    return {
      supported: true, enabled: true, exact, scheduled: ids.length,
      message: warning
        ? `تعداد ${ids.length} اعلان ثبت شد؛ بعضی اعلان‌ها ممکن است دقیق نباشند: ${warning}`
        : `تعداد ${ids.length} یادآوری برای وظایف، امتحان‌ها و رویدادها روی گوشی ثبت شد${exact ? ' و زمان‌بندی دقیق فعال است.' : '.'}`
    }
  }
  localStorage.setItem(IDS_KEY, '[]')
  localStorage.setItem(LEGACY_IDS_KEY, '[]')
  return { supported: true, enabled: true, exact, scheduled: 0, message: 'مجوز اعلان فعال است؛ در حال حاضر هیچ موردی با زمان یادآوری آینده برای زمان‌بندی وجود ندارد.' }
}

export function reconcileLocalReminders(tasks: Task[], deadlines: Deadline[]): Promise<LocalReminderStatus> {
  const run = scheduleQueue.then(
    () => reconcileLocalRemindersNow(tasks, deadlines),
    () => reconcileLocalRemindersNow(tasks, deadlines)
  )
  scheduleQueue = run.catch(() => ({ supported: isAndroidApp(), enabled: false, exact: false, message: 'زمان‌بندی اعلان‌ها ناموفق بود.' }))
  return run
}

export async function scheduleTestLocalNotification(): Promise<string> {
  if (!isAndroidApp()) throw new Error('اعلان آزمایشی فقط در نسخه اندرویدی NavaNote قابل اجراست.')
  const permission = await LocalNotifications.checkPermissions()
  if (permission.display !== 'granted') throw new Error('ابتدا مجوز اعلان‌ها را فعال کن.')
  const systemStatus = await LocalNotifications.areEnabled()
  if (!systemStatus.value) throw new Error('اعلان‌های برنامه در تنظیمات Android خاموش هستند؛ آن‌ها را روشن کن.')
  await ensureChannel()
  const channels = await LocalNotifications.listChannels()
  const channel = channels.channels.find(item => item.id === CHANNEL_ID)
  if (channel && channel.importance === 0) throw new Error('کانال اعلان‌های NavaNote در تنظیمات Android مسدود است.')
  let exactPermission = await LocalNotifications.checkExactNotificationSetting()
  if (exactPermission.exact_alarm !== 'granted') {
    try { await LocalNotifications.changeExactNotificationSetting() } catch { /* User can still use inexact alarms. */ }
    exactPermission = await LocalNotifications.checkExactNotificationSetting()
  }
  if (exactPermission.exact_alarm !== 'granted') throw new Error('برای آزمون ۱۰ ثانیه‌ای باید دسترسی «آلارم‌ها و یادآورها» را در تنظیمات Android فعال کنی؛ بدون آن Android می‌تواند آزمون کوتاه را با تأخیر اجرا کند.')

  const id = 2_100_000_000 + Math.floor(Math.random() * 100_000)
  const result = await LocalNotifications.schedule({
    notifications: [{
      id, title: `${PRODUCT_NAME} · اعلان آزمایشی`,
      body: 'این اعلان روی خود گوشی زمان‌بندی شده است؛ برای دریافت آن اینترنت لازم نیست.',
      channelId: CHANNEL_ID, smallIcon: 'ic_stat_planner', iconColor: '#14B8A6',
      schedule: { at: new Date(Date.now() + 10_000), allowWhileIdle: true },
      isExactNotification: true, foreground: true,
      extra: { source: 'navanote-test-notification' }
    }]
  })
  if (!result.notifications.some(item => item.id === id)) throw new Error('Android اعلان آزمایشی را ثبت نکرد؛ خروجی زمان‌بندی خالی بود.')
  const pending = await LocalNotifications.getPending()
  if (!pending.notifications.some(item => item.id === id)) throw new Error('اعلان آزمایشی در صف معلق Android پیدا نشد؛ وضعیت مجوز و کانال اعلان را بررسی کن.')
  const quiet = Boolean(channel && typeof channel.importance === 'number' && channel.importance < 3)
  return quiet
    ? 'اعلان آزمایشی در صف Android ثبت شد؛ اما اهمیت کانال پایین است و ممکن است بی‌صدا یا بدون نمایش برجسته برسد. اهمیت کانال را در تنظیمات Android روی پیش‌فرض یا بالا قرار بده.'
    : 'اعلان آزمایشی در صف Android ثبت شد و باید حدود ۱۰ ثانیه دیگر نمایش داده شود. این مرحله ثبت‌شدن را تأیید می‌کند؛ تحویل نهایی را روی گوشی بررسی کن.'
}
