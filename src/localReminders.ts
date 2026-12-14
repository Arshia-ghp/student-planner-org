import { Capacitor } from '@capacitor/core'
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications'
import type { Task } from './types'

const CHANNEL_ID = 'planner-task-deadlines'
const IDS_KEY = 'planner-native-reminder-ids-v1'
const REMINDER_LEADS = [
  { hours: 24, label: '۲۴ ساعت' },
  { hours: 12, label: '۱۲ ساعت' },
  { hours: 6, label: '۶ ساعت' },
  { hours: 2, label: '۲ ساعت' }
] as const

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

function readSavedIds(): number[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(IDS_KEY) || '[]')
    return Array.isArray(parsed) ? parsed.filter((value): value is number => Number.isInteger(value) && value > 0) : []
  } catch {
    return []
  }
}

function stableNotificationId(taskId: string, leadHours: number): number {
  const value = `${taskId}|${leadHours}`
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return ((hash >>> 0) % 2_000_000_000) + 1
}

function getTaskDueAt(task: Task): number | undefined {
  // Older builds may have stored dueAt as a numeric timestamp or an ISO date string.
  if (typeof task.dueAt === 'number' && Number.isFinite(task.dueAt) && task.dueAt > 0) {
    return task.dueAt
  }
  if (typeof task.dueAt === 'string' && task.dueAt.trim()) {
    const numeric = Number(task.dueAt)
    if (Number.isFinite(numeric) && numeric > 0) return numeric
    const parsed = Date.parse(task.dueAt)
    if (Number.isFinite(parsed)) return parsed
  }
  if (!task.due) return undefined
  const time = task.dueTime || '23:59'
  const value = new Date(`${task.due}T${time}:00`).getTime()
  return Number.isFinite(value) ? value : undefined
}

async function ensureChannel() {
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'یادآوری مهلت وظایف',
    description: 'یادآوری‌های آفلاین پلنر برای نزدیک‌شدن مهلت انجام وظایف',
    importance: 4,
    sound: 'planner_reminder.wav',
    vibration: true,
    lights: true,
    lightColor: '#14B8A6'
  })
}

export async function inspectLocalReminderStatus(): Promise<LocalReminderStatus> {
  if (!isAndroidApp()) {
    return {
      supported: false,
      enabled: false,
      exact: false,
      message: 'اعلان آفلاین هنگام بسته‌بودن برنامه فقط در نسخه اندرویدی APK فعال می‌شود.'
    }
  }

  try {
    const permission = await LocalNotifications.checkPermissions()
    if (permission.display !== 'granted') {
      return { supported: true, enabled: false, exact: false, message: 'برای دریافت اعلان‌ها هنوز مجوز اعلان گوشی فعال نشده است.' }
    }
    const exactPermission = await LocalNotifications.checkExactNotificationSetting()
    const exact = exactPermission.exact_alarm === 'granted'
    return {
      supported: true,
      enabled: true,
      exact,
      message: exact
        ? 'اعلان‌های محلی فعال‌اند؛ زمان‌بندی دقیق گوشی نیز مجاز است.'
        : 'اعلان‌های محلی فعال‌اند؛ اما دسترسی آلارم دقیق فعال نیست و ممکن است Android اعلان‌ها را با تأخیر نمایش دهد.'
    }
  } catch (error) {
    return {
      supported: true,
      enabled: false,
      exact: false,
      message: `بررسی مجوز اعلان‌ها ناموفق بود: ${error instanceof Error ? error.message : String(error)}`
    }
  }
}

/** Called only after the user presses the activation button. */
export async function requestLocalReminderPermissions(): Promise<LocalReminderStatus> {
  if (!isAndroidApp()) return inspectLocalReminderStatus()

  let permission = await LocalNotifications.checkPermissions()
  if (permission.display !== 'granted') permission = await LocalNotifications.requestPermissions()
  if (permission.display !== 'granted') {
    return { supported: true, enabled: false, exact: false, message: 'مجوز اعلان داده نشد. از تنظیمات Android، اعلان‌های پلنر را فعال کن.' }
  }

  await ensureChannel()

  let exactPermission = await LocalNotifications.checkExactNotificationSetting()
  if (exactPermission.exact_alarm !== 'granted') {
    // Android 12+ opens the system Alarms & reminders page. If the user declines,
    // notifications are still scheduled inexactly as a fallback.
    try {
      await LocalNotifications.changeExactNotificationSetting()
    } catch {
      // Continue with inexact alarms if the system settings page is unavailable.
    }
    exactPermission = await LocalNotifications.checkExactNotificationSetting()
  }

  const exact = exactPermission.exact_alarm === 'granted'
  return {
    supported: true,
    enabled: true,
    exact,
    message: exact
      ? 'مجوز اعلان و آلارم دقیق فعال شد.'
      : 'مجوز اعلان فعال شد؛ آلارم دقیق فعال نیست و ممکن است یادآوری‌ها کمی دیرتر نمایش داده شوند.'
  }
}

let scheduleQueue: Promise<LocalReminderStatus> = Promise.resolve({
  supported: false, enabled: false, exact: false, message: 'هنوز بررسی نشده است.'
})

async function reconcileLocalTaskRemindersNow(tasks: Task[]): Promise<LocalReminderStatus> {
  if (!isAndroidApp()) return inspectLocalReminderStatus()

  const permission = await LocalNotifications.checkPermissions()
  if (permission.display !== 'granted') {
    return { supported: true, enabled: false, exact: false, message: 'برای زمان‌بندی یادآوری‌ها، مجوز اعلان گوشی لازم است.' }
  }

  await ensureChannel()
  let exact = false
  try {
    exact = (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted'
  } catch {
    exact = false
  }

  const previousIds = readSavedIds()
  if (previousIds.length) {
    try {
      await LocalNotifications.cancel({ notifications: previousIds.map(id => ({ id })) })
    } catch {
      // Some IDs may already have fired. Continue and save the new schedule.
    }
  }

  const now = Date.now()
  const notifications: LocalNotificationSchema[] = []
  for (const task of tasks) {
    if (!task || task.done || task.deleted) continue
    const dueAt = getTaskDueAt(task)
    if (!dueAt || dueAt <= now) continue

    for (const lead of REMINDER_LEADS) {
      const remindAt = dueAt - lead.hours * 60 * 60 * 1000
      // Do not generate a notification for a reminder time that has already passed.
      if (remindAt <= now + 5_000) continue

      notifications.push({
        id: stableNotificationId(task.id, lead.hours),
        title: `پلنر · ${lead.label} تا پایان مهلت`,
        body: `برای انجام «${task.title}» فقط ${lead.label} باقی مانده است.`,
        channelId: CHANNEL_ID,
        smallIcon: 'ic_stat_planner',
        iconColor: '#14B8A6',
        schedule: { at: new Date(remindAt), allowWhileIdle: true },
        isExactNotification: exact,
        extra: { source: 'planner-task-reminder', taskId: task.id, leadHours: lead.hours }
      })
    }
  }

  if (notifications.length) {
    const result = await LocalNotifications.schedule({ notifications })
    const ids = result.notifications.map(item => item.id)
    localStorage.setItem(IDS_KEY, JSON.stringify(ids))
    const warning = result.warning?.message
    return {
      supported: true,
      enabled: true,
      exact,
      scheduled: ids.length,
      message: warning
        ? `تعداد ${ids.length} اعلان ثبت شد؛ بعضی اعلان‌ها ممکن است دقیق نباشند: ${warning}`
        : `تعداد ${ids.length} یادآوری روی خود گوشی زمان‌بندی شد${exact ? ' و زمان‌بندی دقیق فعال است.' : '.'}`
    }
  }

  localStorage.setItem(IDS_KEY, '[]')
  return {
    supported: true,
    enabled: true,
    exact,
    scheduled: 0,
    message: 'مجوز اعلان فعال است؛ در حال حاضر وظیفه دارای مهلت آینده برای زمان‌بندی وجود ندارد.'
  }
}

/** Serializes schedule rebuilds so quick edits cannot cancel a newer schedule. */
export function reconcileLocalTaskReminders(tasks: Task[]): Promise<LocalReminderStatus> {
  const run = scheduleQueue.then(
    () => reconcileLocalTaskRemindersNow(tasks),
    () => reconcileLocalTaskRemindersNow(tasks)
  )
  scheduleQueue = run.catch(() => ({
    supported: isAndroidApp(), enabled: false, exact: false, message: 'زمان‌بندی اعلان‌ها ناموفق بود.'
  }))
  return run
}

export async function scheduleTestLocalNotification(): Promise<void> {
  if (!isAndroidApp()) throw new Error('اعلان آزمایشی فقط در نسخه اندرویدی پلنر قابل اجراست.')
  const permission = await LocalNotifications.checkPermissions()
  if (permission.display !== 'granted') throw new Error('ابتدا مجوز اعلان‌ها را فعال کن.')
  await ensureChannel()
  let exact = false
  try { exact = (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted' } catch { exact = false }
  await LocalNotifications.schedule({
    notifications: [{
      id: 2_100_000_000 + Math.floor(Math.random() * 100_000),
      title: 'پلنر · اعلان آزمایشی',
      body: 'اعلان محلی پلنر درست کار می‌کند؛ برای این اعلان به اینترنت نیاز نیست.',
      channelId: CHANNEL_ID,
      smallIcon: 'ic_stat_planner',
      iconColor: '#14B8A6',
      schedule: { at: new Date(Date.now() + 10_000), allowWhileIdle: true },
      isExactNotification: exact,
      extra: { source: 'planner-test-notification' }
    }]
  })
}
