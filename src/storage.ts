import { emptyData, type PlannerData, type Task, type ClassEvent, type Deadline, type Priority } from './types'
import { jalaliToGregorian } from './date'

const KEY = 'student-planner-data-v1'
const LEGACY_KEYS = ['arshia_planner_data', 'planner_local_data']

function normalizeDigits(value: string) {
  return value.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
}

function normalizeDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const raw = normalizeDigits(value.trim())
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const m = /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/.exec(raw)
  if (!m) return undefined
  try { return jalaliToGregorian(Number(m[1]), Number(m[2]), Number(m[3])) }
  catch { return undefined }
}

function normalizePriority(value: unknown): Priority {
  if (value === 1 || value === '1' || value === 'urgent' || value === 'فوری') return 'urgent'
  if (value === 2 || value === '2' || value === 'important' || value === 'مهم') return 'important'
  return 'normal'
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
    updatedAt:Number(item.updatedAt)||now+index,
    ...(item.deleted ? {deleted:true} : {})
  }))

  const currentDeadlines=Array.isArray(raw.deadlines) ? raw.deadlines as any[] : []
  const oldExams=Array.isArray(raw.exams) ? raw.exams as any[] : []
  const deadlines:Deadline[]=[
    ...currentDeadlines.filter(Boolean).map((item,index):Deadline=>({
      id:String(item.id || `deadline-${index}`),
      title:String(item.title || 'رویداد بدون عنوان'),
      date:normalizeDate(item.date) || '1970-01-01',
      ...(item.time ? {time:String(item.time)} : {}),
      kind:(item.kind==='deadline'||item.kind==='event'?item.kind:'exam') as Deadline['kind'],
      ...(item.notes ? {notes:String(item.notes)} : {}),
      updatedAt:Number(item.updatedAt)||now+index,
      ...(item.deleted ? {deleted:true} : {})
    })),
    ...oldExams.map((item,index):Deadline|null=>{
      const date=normalizeDate(item.date)
      if(!date) return null
      const type=String(item.type || '')
      const kind:Deadline['kind']=/ددلاین|پروژه/i.test(type)?'deadline':/کوییز/i.test(type)?'event':'exam'
      return {id:String(item.id || `legacy-exam-${index}`),title:String(item.title || 'امتحان بدون عنوان'),date,...(item.time?{time:String(item.time)}:{}),kind,updatedAt:Number(item.updatedAt)||now+1000+index,...(item.deleted?{deleted:true}:{})}
    }).filter((item):item is Deadline=>item!==null)
  ]

  const currentTasks=Array.isArray(raw.tasks) ? raw.tasks as any[] : []
  const oldTodos=Array.isArray(raw.todos) ? raw.todos as any[] : []
  const normalizeTask=(item:any,index:number,legacy=false):Task=>{
    const due=normalizeDate(item.due)
    const requestedTime=typeof item.dueTime==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.dueTime) ? item.dueTime : undefined
    // Existing tasks that only had a date are interpreted as due at the end of that day.
    const dueTime=due ? (requestedTime || '23:59') : undefined
    let dueAt=typeof item.dueAt==='string' && !Number.isNaN(Date.parse(item.dueAt)) ? new Date(item.dueAt).toISOString() : undefined
    if(due && !dueAt) {
      const [year,month,day]=due.split('-').map(Number)
      const [hour,minute]=(dueTime || '23:59').split(':').map(Number)
      dueAt=new Date(year,month-1,day,hour,minute,0,0).toISOString()
    }
    return {
      id:String(item.id || `${legacy?'legacy-task':'task'}-${index}`),
      title:String(item.title ?? item.text ?? 'وظیفه بدون عنوان'),
      priority:normalizePriority(item.priority),
      ...(due ? {due,dueTime,dueAt} : {}),
      done:Boolean(item.done),
      ...(item.notes ? {notes:String(item.notes)} : {}),
      updatedAt:Number(item.updatedAt)||now+(legacy?2000:0)+index,
      ...(item.deleted?{deleted:true}:{})
    }
  }
  const tasks:Task[]=[...currentTasks.filter(Boolean).map((item,index)=>normalizeTask(item,index)),...oldTodos.filter(Boolean).map((item,index)=>normalizeTask(item,index,true))]

  return {tasks,classes,deadlines,revision:Number(raw.revision)||now}
}

function hasAnyRecords(data:PlannerData) {
  return data.tasks.length+data.classes.length+data.deadlines.length>0
}

export function loadData(): PlannerData {
  let current:PlannerData|null=null
  try {
    const raw=localStorage.getItem(KEY)
    if(raw) current=normalizePlannerData(JSON.parse(raw))
  } catch { /* Try legacy keys below. */ }

  if(current && hasAnyRecords(current)) return current

  // The previous app used these keys on the same github.io origin. Keep the originals untouched.
  for(const legacyKey of LEGACY_KEYS) {
    try {
      const raw=localStorage.getItem(legacyKey)
      if(!raw) continue
      const migrated=normalizePlannerData(JSON.parse(raw))
      if(migrated && hasAnyRecords(migrated)) {
        localStorage.setItem(KEY,JSON.stringify(migrated))
        return migrated
      }
    } catch { /* Continue to the next candidate. */ }
  }

  return current || emptyData
}

export function saveData(data: PlannerData) {
  localStorage.setItem(KEY, JSON.stringify({ ...data, revision: Date.now() }))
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
