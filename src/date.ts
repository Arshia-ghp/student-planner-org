const persianNumber = new Intl.NumberFormat('fa-IR', { useGrouping: false })
const persianMonths = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند']
export const persianWeekdays = ['شنبه','یکشنبه','دوشنبه','سه‌شنبه','چهارشنبه','پنجشنبه','جمعه']

const breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178]
const div = (a: number, b: number) => Math.trunc(a / b)
const mod = (a: number, b: number) => a - Math.trunc(a / b) * b

type JalaliParts = { jy: number; jm: number; jd: number }
type GregorianParts = { gy: number; gm: number; gd: number }

function jalCal(jy: number) {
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

function jalaliToJdn(jy: number, jm: number, jd: number) {
  const { gy, march } = jalCal(jy)
  return gregorianToJdn(gy, 3, march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1
}

function jdnToJalali(jdn: number): JalaliParts {
  const { gy } = jdnToGregorian(jdn)
  let jy = gy - 621
  const r = jalCal(jy)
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
  if (!match) throw new Error(`تاریخ میلادی نامعتبر است: ${value}`)
  return { gy: Number(match[1]), gm: Number(match[2]), gd: Number(match[3]) }
}

export function gregorianToJalali(value: string): JalaliParts {
  const { gy, gm, gd } = parseISO(value)
  return jdnToJalali(gregorianToJdn(gy, gm, gd))
}

export function jalaliToGregorian(jy: number, jm: number, jd: number) {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd) || jm < 1 || jm > 12 || jd < 1 || jd > jalaliMonthLength(jy, jm)) {
    throw new Error('تاریخ شمسی معتبر نیست')
  }
  const { gy, gm, gd } = jdnToGregorian(jalaliToJdn(jy, jm, jd))
  return `${gy}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`
}

export function jalaliMonthLength(jy: number, jm: number) {
  if (jm <= 6) return 31
  if (jm <= 11) return 30
  return jalCal(jy).leap === 0 ? 30 : 29
}

export function jalaliMonthStartWeekday(jy: number, jm: number) {
  const iso = jalaliToGregorian(jy, jm, 1)
  const { gy, gm, gd } = parseISO(iso)
  const jsDay = new Date(gy, gm - 1, gd, 12).getDay() // Sunday=0
  return (jsDay + 1) % 7 // Saturday=0
}

export function formatJalaliInput(value?: string) {
  if (!value) return ''
  const { jy, jm, jd } = gregorianToJalali(value)
  return `${persianNumber.format(jy)}/${persianNumber.format(jm).padStart(2, '۰')}/${persianNumber.format(jd).padStart(2, '۰')}`
}

export function jalaliMonthName(month: number) {
  return persianMonths[month - 1] || ''
}

export function persianDigits(value: string | number) {
  return persianNumber.format(typeof value === 'number' ? value : Number(value))
}

export function todayISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function formatDate(value?: string) {
  if (!value) return 'بدون تاریخ'
  const { jy, jm, jd } = gregorianToJalali(value)
  return `${persianNumber.format(jd)} ${jalaliMonthName(jm)} ${persianNumber.format(jy)}`
}

export function remainingDays(value: string) {
  const target = new Date(value + 'T00:00:00')
  const now = new Date(); now.setHours(0, 0, 0, 0)
  return Math.ceil((target.getTime() - now.getTime()) / 86400000)
}

export function todayLabel() {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date())
}
