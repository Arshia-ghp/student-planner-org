export function todayISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}
export function formatDate(value?: string) {
  if (!value) return 'بدون تاریخ'
  const d = new Date(value + 'T12:00:00')
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year:'numeric', month:'long', day:'numeric' }).format(d)
}
export function remainingDays(value: string) {
  const target = new Date(value + 'T00:00:00')
  const now = new Date(); now.setHours(0,0,0,0)
  return Math.ceil((target.getTime()-now.getTime())/86400000)
}
export function todayLabel() {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { weekday:'long', year:'numeric', month:'long', day:'numeric' }).format(new Date())
}
