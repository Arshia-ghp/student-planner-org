import type { Task } from './types'

/**
 * Returns the local-device timestamp for a task deadline.
 *
 * Current records normally carry dueAt. Older imports and backups may only
 * contain due/dueTime, so all task sorting and reminder scheduling must use
 * this compatibility path as well.
 */
export function getTaskDueAt(task: Pick<Task, 'dueAt' | 'due' | 'dueTime'>): number | undefined {
  if (typeof task.dueAt === 'number') {
    if (
      Number.isFinite(task.dueAt) &&
      task.dueAt > 0 &&
      Number.isFinite(new Date(task.dueAt).getTime())
    ) return task.dueAt
  }

  if (typeof task.dueAt === 'string' && task.dueAt.trim()) {
    const raw = task.dueAt.trim()
    if (/^\d+$/.test(raw)) {
      const numeric = Number(raw)
      if (
        Number.isSafeInteger(numeric) &&
        numeric > 0 &&
        Number.isFinite(new Date(numeric).getTime())
      ) return numeric
    } else {
      const parsed = Date.parse(raw)
      if (Number.isFinite(parsed) && Number.isFinite(new Date(parsed).getTime())) {
        return parsed
      }
    }
  }

  if (!task.due || !/^\d{4}-\d{2}-\d{2}$/.test(task.due)) return undefined
  const dateParts = task.due.split('-').map(Number)
  const [year, month, day] = dateParts
  const dateCheck = new Date(year, month - 1, day, 12, 0, 0, 0)
  if (
    !Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) ||
    dateCheck.getFullYear() !== year ||
    dateCheck.getMonth() !== month - 1 ||
    dateCheck.getDate() !== day
  ) return undefined

  const time = task.dueTime || '23:59'
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return undefined
  const [hours, minutes] = time.split(':').map(Number)
  const timestamp = new Date(year, month - 1, day, hours, minutes, 0, 0).getTime()
  return Number.isFinite(timestamp) ? timestamp : undefined
}
