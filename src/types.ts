export type Priority = 'urgent' | 'important' | 'normal'
export type Task = { id: string; title: string; priority: Priority; due?: string; dueTime?: string; dueAt?: number | string; dueDisplay?: string; done: boolean; notes?: string; updatedAt: number; deleted?: boolean }
export type ClassEvent = { id: string; title: string; day: number; start: string; end: string; color: string; location?: string; notes?: string; updatedAt: number; deleted?: boolean }
export type Deadline = { id: string; title: string; date: string; time?: string; kind: 'exam' | 'deadline' | 'event'; notes?: string; updatedAt: number; deleted?: boolean }
export type PlannerData = { tasks: Task[]; classes: ClassEvent[]; deadlines: Deadline[]; revision: number }
export const emptyData: PlannerData = { tasks: [], classes: [], deadlines: [], revision: 0 }
export const days = ['شنبه','یکشنبه','دوشنبه','سه‌شنبه','چهارشنبه','پنجشنبه','جمعه']
export const priorityRank: Record<Priority, number> = { urgent: 0, important: 1, normal: 2 }
