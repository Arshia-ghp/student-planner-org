import { Capacitor } from '@capacitor/core'
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications'
import type { Task } from './types'
import { PRODUCT_NAME } from './brand'

const CHANNEL_ID = 'planner-task-deadlines'
const REMINDER_SOURCE = 'planner-task-reminder'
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
  if (typeof task.dueAt === 'number' && Number.isFinite(task.dueAt) && task.dueAt > 0 && Number.isFinite(new Date(task.dueAt).getTime())) {
    return task.dueAt
  }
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

async function ensureChannel() {
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'یادآوری مهلت وظایف',
    description: `یادآوری‌های آفلاین ${PRODUCT_NAME} برای نزدیک‌شدن مهلت وظایف`,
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
      return { supported: true, enabled: false, exact: false, message: 'مجوز اعلان برنامه در Android صادر نشده است.' }
    }

    // Android can keep the runtime permission granted while notifications are
    // switched off globally for this app in system settings.
    const systemStatus = await LocalNotifications.areEnabled()
    if (!systemStatus.value) {
      return { supported: true, enabled: false, exact: false, message: 'اعلان‌های NavaNote در تنظیمات اعلان خود Android خاموش شده‌اند؛ از تنظیمات برنامه NavaNote آن‌ها را روشن کن.' }
    }

    await ensureChannel()
    const channelStatus = await LocalNotifications.listChannels()
    const taskChannel = channelStatus.channels.find(channel => channel.id === CHANNEL_ID)
    if (taskChannel && taskChannel.importance === 0) {
      return { supported: true, enabled: false, exact: false, message: 'کانال «یادآوری مهلت وظایف» در تنظیمات اعلان Android مسدود شده است؛ آن را فعال کن.' }
    }

    const exactPermission = await LocalNotifications.checkExactNotificationSetting()
    const exact = exactPermission.exact_alarm === 'granted'
    const pending = await LocalNotifications.getPending()
    const pendingCount = pending.notifications.filter(item => item.extra?.source === REMINDER_SOURCE).length
    const quietChannel = Boolean(taskChannel && typeof taskChannel.importance === 'number' && taskChannel.importance < 3)
    const baseMessage = exact
      ? `اعلان‌ها فعال‌اند و ${pendingCount} یادآوری در صف گوشی قرار دارد؛ زمان‌بندی دقیق مجاز است.`
      : `اعلان‌ها فعال‌اند و ${pendingCount} یادآوری در صف گوشی قرار دارد؛ دسترسی آلارم دقیق فعال نیست و ممکن است Android اعلان‌ها را با تأخیر نمایش دهد.`
    return {
      supported: true,
      enabled: true,
      exact,
      scheduled: pendingCount,
      message: quietChannel ? `${baseMessage} اهمیت کانال پایین است؛ در تنظیمات اعلان Android آن را روی پیش‌فرض یا بالا قرار بده.` : baseMessage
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
    return { supported: true, enabled: false, exact: false, message: 'مجوز اعلان داده نشد. از تنظیمات Android، اعلان‌های NavaNote را فعال کن.' }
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
  const systemStatus = await LocalNotifications.areEnabled()
  if (!systemStatus.value) {
    return { supported: true, enabled: false, exact: false, message: 'اعلان‌های NavaNote در تنظیمات خود Android خاموش‌اند؛ ابتدا آن‌ها را روشن کن.' }
  }

  await ensureChannel()
  const channelStatus = await LocalNotifications.listChannels()
  const taskChannel = channelStatus.channels.find(channel => channel.id === CHANNEL_ID)
  if (taskChannel && taskChannel.importance === 0) {
    return { supported: true, enabled: false, exact: false, message: 'کانال یادآوری وظایف در Android مسدود است؛ آن را از تنظیمات اعلان برنامه فعال کن.' }
  }
  let exact = false
  try {
    exact = (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted'
  } catch {
    exact = false
  }

  const previousIds = readSavedIds()
  // Do not rely exclusively on localStorage: restoring or clearing app data can
  // remove our ID index while notifications remain registered in Android.
  try {
    const pending=await LocalNotifications.getPending()
    const ownedIds=pending.notifications
      .filter(item=>item.extra?.source===REMINDER_SOURCE || previousIds.includes(item.id))
      .map(item=>item.id)
    const cancelIds=[...new Set([...previousIds,...ownedIds])]
    if(cancelIds.length) await LocalNotifications.cancel({notifications:cancelIds.map(id=>({id}))})
  } catch {
    if(previousIds.length) {
      try { await LocalNotifications.cancel({ notifications: previousIds.map(id => ({ id })) }) }
      catch { /* Some IDs may already have fired. Continue with the new schedule. */ }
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
        title: `${PRODUCT_NAME} · ${lead.label} تا پایان مهلت`,
        body: `برای انجام «${task.title}» فقط ${lead.label} باقی مانده است.`,
        channelId: CHANNEL_ID,
        smallIcon: 'ic_stat_planner',
        iconColor: '#14B8A6',
        schedule: { at: new Date(remindAt), allowWhileIdle: true },
        foreground: true,
        isExactNotification: exact,
        extra: { source: REMINDER_SOURCE, taskId: task.id, leadHours: lead.hours }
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

export async function scheduleTestLocalNotification(): Promise<string> {
  if (!isAndroidApp()) throw new Error('اعلان آزمایشی فقط در نسخه اندرویدی NavaNote قابل اجراست.')
  const permission = await LocalNotifications.checkPermissions()
  if (permission.display !== 'granted') throw new Error('ابتدا مجوز اعلان‌ها را فعال کن.')
  const systemStatus = await LocalNotifications.areEnabled()
  if (!systemStatus.value) throw new Error('اعلان‌های برنامه در تنظیمات Android خاموش هستند؛ آن‌ها را روشن کن.')
  await ensureChannel()
  const channelStatus = await LocalNotifications.listChannels()
  const taskChannel = channelStatus.channels.find(channel => channel.id === CHANNEL_ID)
  if (taskChannel && taskChannel.importance === 0) throw new Error('کانال یادآوری وظایف در تنظیمات Android مسدود شده است.')
  let exactPermission = await LocalNotifications.checkExactNotificationSetting()
  if (exactPermission.exact_alarm !== 'granted') {
    try { await LocalNotifications.changeExactNotificationSetting() }
    catch { /* The user can still return after changing the special app access manually. */ }
    exactPermission = await LocalNotifications.checkExactNotificationSetting()
  }
  if (exactPermission.exact_alarm !== 'granted') {
    throw new Error('برای آزمون ۱۰ ثانیه‌ای باید دسترسی «آلارم‌ها و یادآورها» را در تنظیمات Android فعال کنی؛ بدون آن Android می‌تواند آزمون کوتاه را با تأخیر اجرا کند.')
  }

  const id = 2_100_000_000 + Math.floor(Math.random() * 100_000)
  const result = await LocalNotifications.schedule({
    notifications: [{
      id,
      title: `${PRODUCT_NAME} · اعلان آزمایشی`,
      body: 'این اعلان روی خود گوشی زمان‌بندی شده است؛ برای دریافت آن اینترنت لازم نیست.',
      channelId: CHANNEL_ID,
      smallIcon: 'ic_stat_planner',
      iconColor: '#14B8A6',
      schedule: { at: new Date(Date.now() + 10_000), allowWhileIdle: true },
      isExactNotification: true,
      foreground: true,
      extra: { source: 'planner-test-notification' }
    }]
  })
  if (!result.notifications.some(item => item.id === id)) {
    throw new Error('Android اعلان آزمایشی را ثبت نکرد؛ خروجی زمان‌بندی خالی بود.')
  }
  const pending = await LocalNotifications.getPending()
  if (!pending.notifications.some(item => item.id === id)) {
    throw new Error('اعلان آزمایشی در صف معلق Android پیدا نشد؛ وضعیت مجوز و کانال اعلان را بررسی کن.')
  }
  const channelQuiet = Boolean(taskChannel && typeof taskChannel.importance === 'number' && taskChannel.importance < 3)
  return channelQuiet
    ? 'اعلان آزمایشی در صف Android ثبت شد؛ اما اهمیت کانال پایین است و ممکن است بی‌صدا یا بدون نمایش برجسته برسد. اهمیت کانال را در تنظیمات Android روی پیش‌فرض یا بالا قرار بده.'
    : 'اعلان آزمایشی در صف Android ثبت شد و باید حدود ۱۰ ثانیه دیگر نمایش داده شود. این مرحله ثبت‌شدن را تأیید می‌کند؛ تحویل نهایی را روی گوشی بررسی کن.'
}
