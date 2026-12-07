import { emptyData, type PlannerData } from './types'
const KEY = 'student-planner-data-v1'
export function loadData(): PlannerData {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return emptyData
    const parsed = JSON.parse(raw) as PlannerData
    return { ...emptyData, ...parsed }
  } catch { return emptyData }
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
    revision: Math.max(local.revision, remote.revision, Date.now())
  }
}
