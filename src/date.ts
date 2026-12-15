const persianNumber = new Intl.NumberFormat('fa-IR', { useGrouping: false })
const persianMonths = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند']
export const persianWeekdays = ['شنبه','یکشنبه','دوشنبه','سه‌شنبه','چهارشنبه','پنجشنبه','جمعه']

const breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178]
const div = (a: number, b: number) => Math.trunc(a / b)
const mod = (a: number, b: number) => a - Math.trunc(a / b) * b

type PersianParts = { jy: number; jm: number; jd: number }
type GregorianParts = { gy: number; gm: number; gd: number }

function persianYearInfo(jy: number) {
  const bl = breaks.length
  const gy = jy + 621
  let leapJ = -14
  let jp = breaks[0]
  let jm = 0
  let jump = 0
  let leap = 0
  let n = 0
  if (jy < breaks[0] || jy >= breaks[bl - 1]) throw new Error(`سال شمسی نامعتبر است: ${jy}`)
  for (let i = 1; i < bl; i += 1) {
    jm = breaks[i]
    jump = jm - jp
    if (jy < jm) break
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4)
    jp = jm
  }
  n = jy - jp
  leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4)
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150
  const march = 20 + leapJ - leapG
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33
  leap = mod(mod(n + 1, 33) - 1, 4)
  if (leap === -1) leap = 4
  return { leap, gy, march }
}

function gregorianToJdn(gy: number, gm: number, gd: number) {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4)
    + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752
  return d
}

function jdnToGregorian(jdn: number): GregorianParts {
  let j = 4 * jdn + 139361631
  j += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908
  const i = div(mod(j, 1461), 4) * 5 + 308
  const gd = div(mod(i, 153), 5) + 1
  const gm = mod(div(i, 153), 12) + 1
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6)
  return { gy, gm, gd }
}

function persianToJdn(jy: number, jm: number, jd: number) {
  const { gy, march } = persianYearInfo(jy)
  return gregorianToJdn(gy, 3, march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1
}

function jdnToPersian(jdn: number): PersianParts {
  const { gy } = jdnToGregorian(jdn)
  let jy = gy - 621
  const r = persianYearInfo(jy)
  const firstDay = gregorianToJdn(gy, 3, r.march)
  let k = jdn - firstDay
  let jm: number
  let jd: number
  if (k >= 0) {
    if (k <= 185) {
      jm = 1 + div(k, 31)
      jd = mod(k, 31) + 1
      return { jy, jm, jd }
    }
    k -= 186
  } else {
    jy -= 1
    k += 179
    if (r.leap === 1) k += 1
  }
  jm = 7 + div(k, 30)
  jd = mod(k, 30) + 1
  return { jy, jm, jd }
}

function parseISO(value: string): GregorianParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new Error(`تاریخ داخلی نامعتبر است: ${value}`)
  const parts={ gy:Number(match[1]), gm:Number(match[2]), gd:Number(match[3]) }
  const leap=parts.gy%4===0 && (parts.gy%100!==0 || parts.gy%400===0)
  const monthLengths=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31]
  if(parts.gy<1 || parts.gm<1 || parts.gm>12 || parts.gd<1 || parts.gd>monthLengths[parts.gm-1]) {
    throw new Error(`تاریخ داخلی معتبر نیست: ${value}`)
  }
  return parts
}

export function gregorianToPersian(value: string): PersianParts {
  const { gy, gm, gd } = parseISO(value)
  return jdnToPersian(gregorianToJdn(gy, gm, gd))
}

export function persianToGregorian(jy: number, jm: number, jd: number) {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd) || jm < 1 || jm > 12 || jd < 1 || jd > persianMonthLength(jy, jm)) {
    throw new Error('تاریخ شمسی معتبر نیست')
  }
  const { gy, gm, gd } = jdnToGregorian(persianToJdn(jy, jm, jd))
  return `${gy}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`
}

export function persianMonthLength(jy: number, jm: number) {
  if (jm <= 6) return 31
  if (jm <= 11) return 30
  return persianYearInfo(jy).leap === 0 ? 30 : 29
}

export function persianMonthStartWeekday(jy: number, jm: number) {
  const iso = persianToGregorian(jy, jm, 1)
  const { gy, gm, gd } = parseISO(iso)
  const jsDay = new Date(gy, gm - 1, gd, 12).getDay() // Sunday=0
  return (jsDay + 1) % 7 // Saturday=0
}

export function formatPersianInput(value?: string) {
  if (!value) return ''
  const { jy, jm, jd } = gregorianToPersian(value)
  return `${persianNumber.format(jy)}/${persianNumber.format(jm).padStart(2, '۰')}/${persianNumber.format(jd).padStart(2, '۰')}`
}

export function persianMonthName(month: number) {
  return persianMonths[month - 1] || ''
}

export function persianDigits(value: string | number) {
  return persianNumber.format(typeof value === 'number' ? value : Number(value))
}

export function formatPersianTime(value?: string) {
  if (!value) return ''
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!match) return value
  return `${persianNumber.format(Number(match[1])).padStart(2, '۰')}:${persianNumber.format(Number(match[2])).padStart(2, '۰')}`
}

export function todayISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function formatDate(value?: string) {
  if (!value) return 'بدون تاریخ'
  const { jy, jm, jd } = gregorianToPersian(value)
  return `${persianNumber.format(jd)} ${persianMonthName(jm)} ${persianNumber.format(jy)}`
}

export function remainingDays(value: string) {
  // Compare calendar dates in UTC, not local milliseconds: DST changes must not
  // turn a one-day difference into 0 or 2 days.
  const target=parseISO(value)
  const now=new Date()
  const targetDay=Math.floor(Date.UTC(target.gy,target.gm-1,target.gd)/86400000)
  const todayDay=Math.floor(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000)
  return targetDay-todayDay
}

export function todayLabel() {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date())
}
