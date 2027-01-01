import { useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { CSSProperties, FormEvent, ReactNode } from 'react'
import { CalendarDays, CheckCircle2, Circle, Clock3, Cloud, HardDrive, Plus, Trash2, Pencil, BookOpen, ListTodo, CalendarClock, LayoutDashboard, Settings, RefreshCw, Download, Upload, X, Sparkles, MapPin, AlertCircle, Check, Menu, Sun, Moon, Monitor, BellRing, Home, MoreHorizontal } from 'lucide-react'
import type { ClassEvent, Deadline, PlannerData, Priority, Task } from './types'
import { days, emptyData, priorityRank } from './types'
import { loadData, saveData, mergeData, normalizePlannerData, getStorageStatus, type StorageStatus } from './storage'
import { formatDate, formatPersianInput, formatPersianTime, gregorianToPersian, persianMonthLength, persianMonthName, persianMonthStartWeekday, persianToGregorian, persianDigits, persianWeekdays, remainingDays, todayLabel, todayISO } from './date'
import { inspectLocalReminderStatus, requestLocalReminderPermissions, reconcileLocalReminders, scheduleTestLocalNotification } from './localReminders'
import { PRODUCT_NAME, PRODUCT_TAGLINE, PRODUCT_VERSION } from './brand'
import { acknowledgeNativeWidgetActions, readNativeWidgetActions, syncNativeTaskWidgets } from './nativeWidgets'

type Tab = 'overview'|'week'|'tasks'|'deadlines'|'settings'
type SyncResponse = { ok: boolean; data?: PlannerData; error?: string }
type Palette = 'navy' | 'green' | 'blue' | 'terracotta' | 'graphite' | 'sand' | 'mist' | 'olive' | 'custom'
type BuiltInPalette = Exclude<Palette, 'custom'>
type CustomColors = { primary: string; secondary: string; highlight: string; tint: string }
type DisplayMode = 'light' | 'dark' | 'system'

const paletteOptions: { id: BuiltInPalette; label: string; swatches: string[] }[] = [
  { id: 'graphite', label: 'ذغالی و نقره‌ای', swatches: ['#17191F', '#555B66', '#AEB5C0', '#F3F4F6'] },
  { id: 'sand', label: 'شن و سنگ گرم', swatches: ['#3E332B', '#9A7962', '#D6C1AC', '#F6F1EA'] },
  { id: 'mist', label: 'مه و سنگ آبی', swatches: ['#253447', '#647C96', '#B8C6D5', '#F1F5F9'] },
  { id: 'olive', label: 'زیتونی و خاکی', swatches: ['#34372B', '#777C5C', '#B7B69A', '#F3F1E7'] },
  { id: 'navy', label: 'سرمه‌ای و فیروزه‌ای', swatches: ['#172554', '#2563EB', '#14B8A6', '#F8FAFC'] },
  { id: 'green', label: 'سبز زمردی و کرم', swatches: ['#14532D', '#16A34A', '#A7C4A0', '#FAF7F0'] },
  { id: 'blue', label: 'آبی و آسمانی', swatches: ['#1E3A8A', '#2563EB', '#38BDF8', '#EFF6FF'] },
  { id: 'terracotta', label: 'آجری و کرم', swatches: ['#7C2D12', '#C2410C', '#E9A66A', '#FFF7ED'] }
]
const DEFAULT_CUSTOM_COLORS: CustomColors = { primary: '#3478F6', secondary: '#173B67', highlight: '#FFB547', tint: '#EAF2FF' }
function readCustomColors(): CustomColors {
  try {
    const value = JSON.parse(localStorage.getItem('planner-custom-colors') || 'null')
    const valid = (color: unknown): color is string => typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)
    if (value && valid(value.primary) && valid(value.secondary) && valid(value.highlight) && valid(value.tint)) return value
  } catch { /* Use the safe defaults when saved preferences are damaged. */ }
  return DEFAULT_CUSTOM_COLORS
}
function colorForeground(hex: string) {
  const value = hex.replace('#', '')
  const channels = [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16) / 255).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  return luminance > 0.42 ? '#172033' : '#FFFFFF'
}
const uid = () => crypto.randomUUID()
const colors = ['#7c6cf2','#23a6a1','#e5a33d','#e16b91','#4b8bd8','#70a86a']
const priorityText: Record<Priority,string> = { urgent:'فوری', important:'مهم', normal:'عادی' }
const kindText = { exam:'امتحان', deadline:'ددلاین', event:'رویداد' }

function validateAppsScriptUrl(url:string) {
  const trimmed=url.trim()
  if (!trimmed) throw new Error('نشانی وب‌اپ Google Apps Script را وارد کن.')
  let parsed:URL
  try { parsed=new URL(trimmed) } catch { throw new Error('نشانی همگام‌سازی معتبر نیست.') }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'script.google.com' || !parsed.pathname.includes('/macros/s/') || !parsed.pathname.endsWith('/exec')) {
    throw new Error('نشانی باید آدرس Web app در Google Apps Script باشد و به /exec ختم شود.')
  }
  return parsed.toString()
}

async function postRemoteData(url:string, pin:string, data:PlannerData) {
  const endpoint=validateAppsScriptUrl(url)
  // ارسال text/plain در حالت no-cors از preflight مرورگر جلوگیری می‌کند.
  // نتیجه ذخیره‌سازی بلافاصله با درخواست JSONP در getRemoteData تأیید می‌شود.
  await fetch(endpoint, {
    method:'POST',
    mode:'no-cors',
    headers:{'Content-Type':'text/plain;charset=utf-8'},
    body:JSON.stringify({pin,data}),
    cache:'no-store'
  })
}

function getRemoteData(url:string, pin:string):Promise<SyncResponse> {
  return new Promise((resolve,reject)=>{
    let endpoint:string
    try { endpoint=validateAppsScriptUrl(url) } catch(error) { reject(error); return }
    const callbackName='__plannerSync_'+Math.random().toString(36).slice(2)
    const script=document.createElement('script')
    const timer=window.setTimeout(()=>{cleanup();reject(new Error('مهلت ارتباط با Google Apps Script تمام شد'))},20000)
    const cleanup=()=>{window.clearTimeout(timer);delete (window as any)[callbackName];script.remove()}
    ;(window as any)[callbackName]=(payload:SyncResponse)=>{
      cleanup()
      if(!payload || typeof payload!=='object') { reject(new Error('پاسخ فضای ابری قابل خواندن نیست')); return }
      resolve(payload)
    }
    script.onerror=()=>{cleanup();reject(new Error('دریافت اطلاعات از Google Apps Script ناموفق بود؛ دسترسی به script.google.com را بررسی کن'))}
    script.src=`${endpoint}?pin=${encodeURIComponent(pin)}&callback=${callbackName}&t=${Date.now()}`
    document.body.appendChild(script)
  })
}

export default function App() {
  const [data,setData] = useState<PlannerData>(loadData)
  const [storageStatus,setStorageStatus] = useState<StorageStatus>(getStorageStatus)
  const [storageError,setStorageError] = useState('')
  const [backupBusy,setBackupBusy] = useState(false)
  const [backupMessage,setBackupMessage] = useState('')
  const [tab,setTab] = useState<Tab>('overview')
  const [modal,setModal] = useState<''|'task'|'class'|'deadline'>('')
  const [editing,setEditing] = useState<any>(null)
  const [syncUrl,setSyncUrl] = useState(localStorage.getItem('planner-sync-url') || '')
  const [syncPin,setSyncPin] = useState(localStorage.getItem('planner-sync-pin') || '')
  const [syncState,setSyncState] = useState('فقط روی همین دستگاه')
  const [busy,setBusy] = useState(false)
  const syncInFlight = useRef(false)
  const syncRunner = useRef<((direction?:'both'|'push'|'pull')=>Promise<void>) | null>(null)
  const [syncReady,setSyncReady] = useState(false)
  const [reminderStatus,setReminderStatus] = useState('در حال بررسی وضعیت اعلان‌های گوشی…')
  const [reminderEnabled,setReminderEnabled] = useState(false)
  const [reminderBusy,setReminderBusy] = useState(false)
  const [mobileMenu,setMobileMenu] = useState(false)
  const [selectedDay,setSelectedDay] = useState(()=> (new Date().getDay()+1)%7)
  const [palette,setPalette] = useState<Palette>(()=>{
    const saved=localStorage.getItem('planner-palette')
    return saved==='green'||saved==='blue'||saved==='terracotta'||saved==='graphite'||saved==='sand'||saved==='mist'||saved==='navy'||saved==='olive'||saved==='custom'?saved:'graphite'
  })
  const [customColors,setCustomColors] = useState<CustomColors>(readCustomColors)
  const [updateBusy,setUpdateBusy] = useState(false)
  const [updateMessage,setUpdateMessage] = useState('')
  const [displayMode,setDisplayMode] = useState<DisplayMode>(()=>{
    const saved=localStorage.getItem('planner-display-mode')
    return saved==='dark'||saved==='system'||saved==='light'?saved:'system'
  })
  const [systemDark,setSystemDark] = useState(()=>window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false)
  const effectiveMode = displayMode==='system' ? (systemDark?'dark':'light') : displayMode

  useEffect(()=>{
    let active=true
    void saveData(data).then(async()=>{
      try {
        const widgetData = {
          ...data,
          tasks: data.tasks.map(task => ({
            ...task,
            dueDisplay: task.due
              ? `${formatDate(task.due)} · ${formatPersianTime(task.dueTime || '23:59')}`
              : ''
          }))
        }
        await syncNativeTaskWidgets(widgetData)
      } catch(error) { console.warn('NavaNote widget refresh failed:', error) }
      if(active){setStorageStatus(getStorageStatus());setStorageError('')}
    }).catch(error=>{
      if(active){
        setStorageStatus(getStorageStatus())
        setStorageError(error instanceof Error?error.message:'ذخیره اطلاعات محلی ناموفق بود.')
      }
    })
    return ()=>{active=false}
  },[data])

  // Import checkbox actions performed outside the app. Each action carries the
  // task timestamp seen by the widget, so a newer in-app edit always wins.
  useEffect(()=>{
    if(!Capacitor.isNativePlatform()) return
    let active=true
    let processing=false
    const processWidgetActions=async()=>{
      if(processing) return
      processing=true
      try {
        const actions=await readNativeWidgetActions()
        if(!actions.length) return
        const current=loadData()
        const latestByTask=new Map<string,typeof actions[number]>()
        for(const action of actions){
          const previous=latestByTask.get(action.taskId)
          if(!previous || action.updatedAt>previous.updatedAt) latestByTask.set(action.taskId,action)
        }
        const tasks=current.tasks.map(task=>{
          const action=latestByTask.get(task.id)
          if(!action || task.updatedAt>action.baseUpdatedAt) return task
          return {...task,done:action.done,updatedAt:action.updatedAt}
        })
        const next={...current,tasks}
        await saveData(next)
        await acknowledgeNativeWidgetActions(actions)
        if(active) setData(next)
      }catch(error){
        console.warn('NavaNote widget actions will be retried:',error)
      }finally{processing=false}
    }
    const onResume=()=>{
      if(document.visibilityState==='visible') void processWidgetActions()
    }
    void processWidgetActions()
    window.addEventListener('focus',onResume)
    document.addEventListener('visibilitychange',onResume)
    return ()=>{
      active=false
      window.removeEventListener('focus',onResume)
      document.removeEventListener('visibilitychange',onResume)
    }
  },[])

  // Android keeps local alarms outside the WebView. Re-check and rebuild the
  // queue on launch, after edits, and whenever the user returns to the app.
  // Android can revoke exact-alarm access and remove previously scheduled alarms.
  useEffect(()=>{
    let active=true
    const refreshReminderQueue=async()=>{
      try{
        const status=await inspectLocalReminderStatus()
        if(!active) return
        setReminderStatus(status.message)
        setReminderEnabled(status.enabled)
        if(status.enabled){
          const scheduled=await reconcileLocalReminders(data.tasks,data.deadlines)
          if(active){setReminderStatus(scheduled.message);setReminderEnabled(scheduled.enabled)}
        }
      }catch(error){
        if(active)setReminderStatus(error instanceof Error?error.message:'بررسی و زمان‌بندی اعلان‌ها ناموفق بود.')
      }
    }
    const onResume=()=>{if(document.visibilityState==='visible')void refreshReminderQueue()}
    const initial=window.setTimeout(()=>void refreshReminderQueue(),250)
    window.addEventListener('focus',onResume)
    document.addEventListener('visibilitychange',onResume)
    return ()=>{
      active=false
      window.clearTimeout(initial)
      window.removeEventListener('focus',onResume)
      document.removeEventListener('visibilitychange',onResume)
    }
  },[data])

  useEffect(()=>{
    localStorage.setItem('planner-palette',palette)
    localStorage.setItem('planner-display-mode',displayMode)
    localStorage.setItem('planner-custom-colors',JSON.stringify(customColors))
    const media=window.matchMedia('(prefers-color-scheme: dark)')
    const update=()=>setSystemDark(media.matches)
    update()
    media.addEventListener?.('change',update)
    return ()=>media.removeEventListener?.('change',update)
  },[palette,displayMode,customColors])
  useEffect(()=>{
    document.documentElement.style.colorScheme=effectiveMode
    const themeColor=effectiveMode==='dark'?'#10131c':palette==='custom'?customColors.primary:palette==='green'?'#14532D':palette==='terracotta'?'#7C2D12':palette==='blue'?'#1E3A8A':palette==='graphite'?'#343942':palette==='sand'?'#6D5545':palette==='mist'?'#3B536B':palette==='olive'?'#454936':'#172554'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',themeColor)
  },[effectiveMode,palette,customColors.primary])
  async function checkForAppUpdates() {
    if (Capacitor.isNativePlatform()) {
      setUpdateMessage('برای نسخه اندروید، به‌روزرسانی فروشگاهی پس از انتشار رسمی در کافه‌بازار و مایکت از همین بخش فعال می‌شود. APK این نسخه داخل خودش بسته‌بندی شده و با به‌روزرسانی وب‌سایت عوض نمی‌شود.')
      return
    }
    if (!('serviceWorker' in navigator)) {
      setUpdateMessage('مرورگر این دستگاه از به‌روزرسانی خودکار وب‌اپ پشتیبانی نمی‌کند.')
      return
    }
    setUpdateBusy(true)
    setUpdateMessage('در حال بررسی نسخه جدید…')
    try {
      const registration = await navigator.serviceWorker.getRegistration()
      if (!registration) {
        await navigator.serviceWorker.register('./sw.js')
        setUpdateMessage('سامانه به‌روزرسانی فعال شد. صفحه را یک‌بار تازه‌سازی کن تا آخرین نسخه بارگذاری شود.')
        return
      }
      let updateFound = false
      let finishUpdate: ((updated: boolean) => void) | undefined
      const updatedPromise = new Promise<boolean>(resolve => {
        finishUpdate = resolve
        window.setTimeout(() => resolve(false), 12000)
      })
      registration.addEventListener('updatefound', () => {
        updateFound = true
        const worker = registration.installing
        if (!worker) { finishUpdate?.(false); return }
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated') finishUpdate?.(true)
          else if (worker.state === 'redundant') finishUpdate?.(false)
        })
      }, { once: true })
      await registration.update()
      if (registration.installing || updateFound) {
        const updated = await updatedPromise
        if (updated) {
          setUpdateMessage('نسخه جدید دریافت شد؛ صفحه در حال بارگذاری مجدد است…')
          window.setTimeout(() => window.location.reload(), 500)
          return
        }
      }
      setUpdateMessage('در حال حاضر نسخه جدیدی برای وب‌اپ پیدا نشد؛ برنامه به‌روز است.')
    } catch (error) {
      setUpdateMessage(error instanceof Error ? `بررسی به‌روزرسانی ناموفق بود: ${error.message}` : 'بررسی به‌روزرسانی ناموفق بود. اتصال اینترنت را بررسی کن.')
    } finally {
      setUpdateBusy(false)
    }
  }

  const activeTasks = data.tasks.filter(x=>!x.deleted)
  const activeClasses = data.classes.filter(x=>!x.deleted)
  const activeDeadlines = data.deadlines.filter(x=>!x.deleted)
  const pending = activeTasks.filter(x=>!x.done)
  const taskDueTimestamp = (value: Task['dueAt']): number => {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
    if (typeof value === 'string' && value.trim()) {
      const numeric = Number(value)
      if (Number.isFinite(numeric) && numeric > 0) return numeric
      const parsed = Date.parse(value)
      if (Number.isFinite(parsed)) return parsed
    }
    return Number.MAX_SAFE_INTEGER
  }
  const sortedTasks = [...pending].sort((a,b)=>priorityRank[a.priority]-priorityRank[b.priority] || taskDueTimestamp(a.dueAt)-taskDueTimestamp(b.dueAt))
  // Dashboard shows every pending task due today through the next three calendar days.
  const nearTasks = pending.filter(task => task.due && remainingDays(task.due) >= 0 && remainingDays(task.due) <= 3)
    .sort((a,b) => remainingDays(a.due!) - remainingDays(b.due!) || priorityRank[a.priority] - priorityRank[b.priority] || taskDueTimestamp(a.dueAt) - taskDueTimestamp(b.dueAt))
  const sortedDeadlines = [...activeDeadlines].sort((a,b)=>a.date.localeCompare(b.date))
  const futureDeadlines = sortedDeadlines.filter(x=>remainingDays(x.date)>=0)
  const pastDeadlines = sortedDeadlines.filter(x=>remainingDays(x.date)<0).sort((a,b)=>b.date.localeCompare(a.date))
  const upcoming = futureDeadlines.slice(0,4)
  const selectedDayClasses = activeClasses.filter(c=>c.day===selectedDay).sort((a,b)=>a.start.localeCompare(b.start))

  function updateTask(task:Task) { setData(d=>({...d,tasks:d.tasks.some(x=>x.id===task.id)?d.tasks.map(x=>x.id===task.id?task:x):[...d.tasks,task]})) }
  function updateClass(item:ClassEvent) { setData(d=>({...d,classes:d.classes.some(x=>x.id===item.id)?d.classes.map(x=>x.id===item.id?item:x):[...d.classes,item]})) }
  function updateDeadline(item:Deadline) { setData(d=>({...d,deadlines:d.deadlines.some(x=>x.id===item.id)?d.deadlines.map(x=>x.id===item.id?item:x):[...d.deadlines,item]})) }
  function remove(type:'task'|'class'|'deadline', id:string) {
    const stamp=Date.now()
    setData(d=> type==='task'?{...d,tasks:d.tasks.map(x=>x.id===id?{...x,deleted:true,updatedAt:stamp}:x)}:type==='class'?{...d,classes:d.classes.map(x=>x.id===id?{...x,deleted:true,updatedAt:stamp}:x)}:{...d,deadlines:d.deadlines.map(x=>x.id===id?{...x,deleted:true,updatedAt:stamp}:x)})
  }
  function open(type:'task'|'class'|'deadline', item:any=null) { setEditing(item); setModal(type) }
  function toggleTask(task:Task) { updateTask({...task,done:!task.done,updatedAt:Date.now()}) }

  async function sync(direction:'both'|'push'|'pull'='both') {
    if (syncInFlight.current) return
    if(!syncUrl.trim() || !syncPin.trim()) {
      setSyncReady(false)
      setSyncState('برای اتصال، کد یکسان را در تنظیمات هر دو دستگاه وارد کن')
      if(direction!=='both') setTab('settings')
      return
    }
    syncInFlight.current = true
    setBusy(true)
    setSyncState('در حال همگام‌سازی…')
    localStorage.setItem('planner-sync-url',syncUrl.trim())
    localStorage.setItem('planner-sync-pin',syncPin.trim())
    try {
      if(direction==='push') {
        await postRemoteData(syncUrl.trim(), syncPin.trim(), data)
        const check=await getRemoteData(syncUrl.trim(), syncPin.trim())
        if(check.error || !check.ok) throw new Error(check.error || 'پاسخ فضای ابری معتبر نیست')
        if(JSON.stringify(check.data)!==JSON.stringify(data)) throw new Error('تأیید ذخیره‌سازی با داده ارسالی مطابقت ندارد')
        setSyncState('اطلاعات با موفقیت در فضای ابری ذخیره شد')
      } else {
        const payload=await getRemoteData(syncUrl.trim(), syncPin.trim())
        if(payload.error || !payload.ok) throw new Error(payload.error || 'پاسخ فضای ابری معتبر نیست')
        const remote=normalizePlannerData(payload.data) || emptyData
        const merged=direction==='pull'?remote:mergeData(data,remote)
        if(JSON.stringify(merged)!==JSON.stringify(data)) setData(merged)
        if(direction==='both') {
          await postRemoteData(syncUrl.trim(), syncPin.trim(), merged)
          const check=await getRemoteData(syncUrl.trim(), syncPin.trim())
          if(check.error || !check.ok) throw new Error(check.error || 'پاسخ فضای ابری معتبر نیست')
          if(JSON.stringify(check.data)!==JSON.stringify(merged)) throw new Error('ذخیره‌سازی انجام شد اما تأیید نهایی دریافت نشد؛ دوباره همگام‌سازی کن')
        }
        setSyncState(direction==='pull'?'اطلاعات ابری دریافت شد':'همگام‌سازی دوطرفه با موفقیت انجام شد')
      }
      setSyncReady(true)
    } catch(e) {
      setSyncReady(false)
      setSyncState('همگام‌سازی ناموفق بود: '+(e instanceof Error?e.message:'خطای ناشناخته'))
    } finally {
      syncInFlight.current = false
      setBusy(false)
    }
  }
  syncRunner.current = sync

  // First sync when this device opens, then check every minute while visible.
  // Local edits are synchronized after a short debounce once the first merge succeeds.
  useEffect(()=>{
    if(!syncUrl.trim() || !syncPin.trim()) { setSyncReady(false); return }
    const run = () => { if(document.visibilityState==='visible') void syncRunner.current?.('both') }
    const first = window.setTimeout(run, 900)
    const interval = window.setInterval(run, 60000)
    window.addEventListener('focus', run)
    document.addEventListener('visibilitychange', run)
    return ()=>{
      window.clearTimeout(first)
      window.clearInterval(interval)
      window.removeEventListener('focus', run)
      document.removeEventListener('visibilitychange', run)
    }
  },[syncUrl,syncPin])

  useEffect(()=>{
    if(!syncReady || !syncUrl.trim() || !syncPin.trim()) return
    const timer=window.setTimeout(()=>{ void syncRunner.current?.('both') },1600)
    return ()=>window.clearTimeout(timer)
  },[data,syncReady,syncUrl,syncPin])

  async function activateTaskReminders(){
    setReminderBusy(true)
    try{
      const permission=await requestLocalReminderPermissions()
      setReminderStatus(permission.message)
      setReminderEnabled(permission.enabled)
      if(permission.enabled){
        const result=await reconcileLocalReminders(data.tasks,data.deadlines)
        setReminderStatus(result.message)
        setReminderEnabled(result.enabled)
      }
    }catch(error){
      setReminderEnabled(false)
      setReminderStatus(error instanceof Error?error.message:'فعال‌سازی اعلان‌ها ناموفق بود.')
    }finally{setReminderBusy(false)}
  }

  async function testTaskReminder(){
    setReminderBusy(true)
    try{
      const result=await scheduleTestLocalNotification()
      setReminderStatus(result)
    }catch(error){
      setReminderStatus(error instanceof Error?error.message:'ثبت اعلان آزمایشی ناموفق بود.')
    }finally{setReminderBusy(false)}
  }

  async function exportBackup() {
    if(backupBusy) return
    setBackupBusy(true)
    setBackupMessage('')
    try {
      const backup = {
        format: 'navanote-backup',
        schemaVersion: 2,
        appVersion: PRODUCT_VERSION,
        exportedAt: new Date().toISOString(),
        data,
        preferences: { palette, displayMode, customColors }
      }
      const contents=JSON.stringify(backup,null,2)
      const filename='navanote-backup-v2.json'
      const file=new File([contents],filename,{type:'application/json'})

      if(Capacitor.isNativePlatform()){
        const cached=await Filesystem.writeFile({
          path:filename,
          data:contents,
          directory:Directory.Cache,
          encoding:Encoding.UTF8
        })
        const fileUri=cached.uri || (await Filesystem.getUri({path:filename,directory:Directory.Cache})).uri
        await Share.share({
          title:'پشتیبان NavaNote',
          text:'برای نگهداری دائمی، فایل را در برنامه Files یا فضای ابری خود ذخیره کن.',
          files:[fileUri],
          dialogTitle:'ذخیره یا ارسال نسخه پشتیبان'
        })
        setBackupMessage('فایل پشتیبان آماده شد. از منوی بازشده برنامه Files یا فضای ابری را انتخاب کن تا نسخه‌ای دائمی نگه داری.')
        return
      }

      if(typeof navigator.share==='function' && typeof navigator.canShare==='function' && navigator.canShare({files:[file]})){
        await navigator.share({files:[file],title:'پشتیبان NavaNote'})
        setBackupMessage('منوی اشتراک‌گذاری باز شد. محل ذخیره فایل را انتخاب کن.')
        return
      }

      const blob=new Blob([contents],{type:'application/json'})
      const url=URL.createObjectURL(blob)
      const a=document.createElement('a')
      a.href=url
      a.download=filename
      a.style.display='none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(()=>URL.revokeObjectURL(url),1500)
      setBackupMessage('دانلود فایل پشتیبان آغاز شد؛ پوشه Downloads را بررسی کن.')
    } catch(error) {
      const message=error instanceof Error?error.message:'خطای ناشناخته'
      if(error instanceof Error && error.name==='AbortError'){
        setBackupMessage('عملیات اشتراک‌گذاری لغو شد؛ اطلاعات برنامه تغییری نکرده‌اند.')
      } else {
        console.error('NavaNote backup export failed:',error)
        setBackupMessage('ساخت یا اشتراک‌گذاری فایل پشتیبان ناموفق بود: '+message)
      }
    } finally {
      setBackupBusy(false)
    }
  }
    function importBackup(file?:File) {
    if(!file) return
    const reader=new FileReader()
    reader.onload=()=>{
      try {
        const parsed=JSON.parse(String(reader.result)) as unknown
        const normalized=normalizePlannerData(parsed)
        if(!normalized) throw new Error('ساختار فایل شناخته نشد')
        setData(current=>mergeData(current,normalized))

        const preferences=(parsed && typeof parsed==='object' ? (parsed as Record<string,unknown>).preferences : null) as Record<string,unknown>|null
        if(preferences){
          const allowedPalettes=[...paletteOptions.map(option=>option.id),'custom']
          if(typeof preferences.palette==='string' && allowedPalettes.includes(preferences.palette as Palette)) {
            setPalette(preferences.palette as Palette)
          }
          if(preferences.displayMode==='light'||preferences.displayMode==='dark'||preferences.displayMode==='system') {
            setDisplayMode(preferences.displayMode)
          }
          const colorsValue=preferences.customColors as Partial<CustomColors>|undefined
          const validColor=(value:unknown):value is string=>typeof value==='string' && /^#[0-9a-fA-F]{6}$/.test(value)
          if(colorsValue && validColor(colorsValue.primary) && validColor(colorsValue.secondary) && validColor(colorsValue.highlight) && validColor(colorsValue.tint)){
            setCustomColors({
              primary:colorsValue.primary,
              secondary:colorsValue.secondary,
              highlight:colorsValue.highlight,
              tint:colorsValue.tint
            })
          }
        }
        alert('اطلاعات فایل با موفقیت وارد شد؛ موارد موجود حفظ شدند و موارد تازه اضافه شدند. تنظیمات ظاهری موجود در فایل نیز بازیابی شدند.')
      } catch(e) { alert(e instanceof Error ? `فایل پشتیبان قابل خواندن نیست: ${e.message}` : 'فایل انتخاب‌شده معتبر نیست') }
    }
    reader.readAsText(file)
  }

  const nav = [
    {id:'overview' as Tab,label:'نمای کلی',icon:LayoutDashboard},
    {id:'week' as Tab,label:'برنامه هفتگی',icon:CalendarDays},
    {id:'tasks' as Tab,label:'کارها و وظایف',icon:ListTodo},
    {id:'deadlines' as Tab,label:'امتحانات و رویدادها',icon:CalendarClock},
    {id:'settings' as Tab,label:'تنظیمات',icon:Settings}
  ]
  return <div className="app-shell" dir="rtl" data-palette={palette} data-theme={displayMode} data-color-mode={effectiveMode} style={{'--custom-primary':customColors.primary,'--custom-secondary':customColors.secondary,'--custom-highlight':customColors.highlight,'--custom-tint':customColors.tint,'--custom-on-primary':colorForeground(customColors.primary),'--custom-on-highlight':colorForeground(customColors.highlight)} as CSSProperties}>
    <aside className={`sidebar ${mobileMenu?'show':''}`}>
      <div className="brand"><div className="brand-icon"><PlannerLogo/></div><div><b className="brand-wordmark"><span className="wordmark-nava">Nava</span><span className="wordmark-note">Note</span></b><small>{PRODUCT_TAGLINE}</small></div><button className="mobile-close" onClick={()=>setMobileMenu(false)}><X/></button></div>
      <div className="side-label">فضای کاری</div>
      <nav>{nav.map(n=><button key={n.id} className={`nav-item ${tab===n.id?'active':''}`} onClick={()=>{setTab(n.id);setMobileMenu(false)}}><n.icon size={19}/><span>{n.label}</span>{n.id==='tasks'&&pending.length>0&&<em>{persianDigits(pending.length)}</em>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="sync-mini"><span className={`status-dot ${syncState.includes('انجام شد')?'online':''}`}></span><div><b>وضعیت همگام‌سازی</b><small>{(['همگام‌سازی دوطرفه با موفقیت انجام شد','اطلاعات با موفقیت در فضای ابری ذخیره شد','اطلاعات ابری دریافت شد'].includes(syncState))?'متصل':'محلی / آفلاین'}</small></div></div><p>نسخه {PRODUCT_VERSION.replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[Number(d)]).replaceAll('.', '٫')}</p></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><button className="hamburger" onClick={()=>setMobileMenu(true)}><Menu/></button><div className="breadcrumb">{PRODUCT_NAME} <span>/</span> {nav.find(n=>n.id===tab)?.label}</div><div className="top-actions"><span className="today-chip"><CalendarDays size={15}/>{todayLabel()}</span><button className="icon-btn" title="همگام‌سازی" onClick={()=>sync()} disabled={busy}><RefreshCw size={17} className={busy?'spin':''}/></button><div className="avatar" aria-label={`لوگوی ${PRODUCT_NAME}`}><PlannerLogo/></div></div></header>
      <div className="page-content">
        {tab==='overview'&&<section>
          <div className="welcome"><div><div className="eyebrow"><Sparkles size={14}/> برنامه‌ریزی بهتر، روزهای پربازده‌تر</div><h1>سلام، آماده‌ای امروز رو بسازی؟</h1><p>اینجا همه برنامه‌ها، وظایف و موعدهای مهمت یک‌جا جمع شده‌اند.</p></div><div className="welcome-art"><img className="welcome-logo-image" src="./planner-logo.png?v=9" alt={`نشان اختصاصی ${PRODUCT_NAME}`} /></div></div>
          <div className="stats-grid">
            <Stat icon={<BookOpen/>} label="برنامه‌های هفتگی" value={activeClasses.length} tone="violet" hint="کلاس و فعالیت ثابت"/>
            <Stat icon={<ListTodo/>} label="کارهای باقی‌مانده" value={pending.length} tone="blue" hint={`${persianDigits(activeTasks.filter(x=>x.done).length)} کار تکمیل‌شده`}/>
            <Stat icon={<CalendarClock/>} label="امتحان و رویداد آینده" value={upcoming.length} tone="orange" hint="نزدیک‌ترین موعدها"/>
            <Stat icon={<CheckCircle2/>} label="درصد انجام کارها" value={`${persianDigits(activeTasks.length?Math.round(activeTasks.filter(x=>x.done).length/activeTasks.length*100):0)}٪`} tone="green" hint="عملکرد وظایف ثبت‌شده"/>
          </div>
          <div className="dashboard-grid">
            <div className="panel"><div className="panel-head"><div><h2>وظایف نزدیک</h2><p>همه کارهای موعددار تا سه روز آینده</p></div><button className="text-link" onClick={()=>setTab('tasks')}>مشاهده همه</button></div>
              {nearTasks.length? <div className="task-list compact">{nearTasks.map(t=><TaskRow key={t.id} task={t} onToggle={()=>toggleTask(t)} onEdit={()=>open('task',t)} onDelete={()=>remove('task',t.id)}/>)}</div>:<Empty icon={<CheckCircle2/>} title="وظیفه نزدیکی ثبت نشده" desc="کارهای دارای موعد امروز تا سه روز آینده در این بخش نمایش داده می‌شوند." action={()=>open('task')}/> }
            </div>
            <div className="panel"><div className="panel-head"><div><h2>موعدهای نزدیک</h2><p>امتحانات و ددلاین‌ها</p></div><button className="text-link" onClick={()=>setTab('deadlines')}>مشاهده همه</button></div>
              {upcoming.length?<div className="deadline-list">{upcoming.map(d=><DeadlineRow key={d.id} item={d}/>)}</div>:<Empty icon={<CalendarClock/>} title="رویدادی ثبت نشده" desc="امتحان یا ددلاین بعدی‌ات را ثبت کن." action={()=>open('deadline')}/>}
            </div>
          </div>
          <div className="panel week-preview"><div className="panel-head"><div><h2>برنامه هفتگی تو</h2><p>نمای سریع برنامه‌های ثابت</p></div><button className="text-link" onClick={()=>setTab('week')}>مدیریت برنامه</button></div><div className="mini-days">{days.map((day,i)=><div className="mini-day" key={day}><b>{day}</b><span>{persianDigits(activeClasses.filter(c=>c.day===i).length)} برنامه</span><div className="mini-dots">{activeClasses.filter(c=>c.day===i).slice(0,4).map(c=><i key={c.id} style={{background:c.color}}/>)}</div></div>)}</div></div>
        </section>}
        {tab==='week'&&<section><PageTitle title="برنامه هفتگی" desc="کلاس‌ها و فعالیت‌های تکرارشونده‌ات را در روز و ساعت مشخص ثبت کن." action="افزودن برنامه" onAction={()=>open('class')}/><div className="mobile-day-strip" role="tablist" aria-label="انتخاب روز هفته">{days.map((day,i)=><button type="button" role="tab" aria-selected={selectedDay===i} className={selectedDay===i?'active':''} key={day} onClick={()=>setSelectedDay(i)}><span>{day.slice(0,2)}</span><b>{persianDigits(activeClasses.filter(c=>c.day===i).length)}</b></button>)}</div><div className="mobile-agenda"><div className="agenda-heading"><div><b>{days[selectedDay]}</b><span>برنامه‌های این روز</span></div><button className="btn-secondary" onClick={()=>open('class',{day:selectedDay})}><Plus size={15}/> افزودن</button></div>{selectedDayClasses.length?selectedDayClasses.map(c=><div className="agenda-card" key={c.id} style={{'--event-color':c.color} as CSSProperties}><div className="agenda-time"><b>{formatPersianTime(c.start)}</b><span>{formatPersianTime(c.end)}</span></div><div className="agenda-card-main"><strong>{c.title}</strong>{c.location&&<small><MapPin size={13}/>{c.location}</small>}</div><div className="row-actions"><button onClick={()=>open('class',c)} aria-label="ویرایش برنامه"><Pencil size={15}/></button><button onClick={()=>remove('class',c.id)} aria-label="حذف برنامه"><Trash2 size={15}/></button></div></div>):<Empty icon={<CalendarDays/>} title="برای این روز برنامه‌ای ثبت نشده" desc="کلاس یا فعالیت این روز را اضافه کن." action={()=>open('class',{day:selectedDay})}/>}</div><div className="week-grid">{days.map((day,i)=><div className="day-column" key={day}><div className="day-heading">{day}<span>{persianDigits(activeClasses.filter(c=>c.day===i).length)}</span></div>{activeClasses.filter(c=>c.day===i).sort((a,b)=>a.start.localeCompare(b.start)).map(c=><div className="class-card" key={c.id} style={{'--event-color':c.color} as CSSProperties}><div className="class-time">{formatPersianTime(c.start)} – {formatPersianTime(c.end)}</div><b>{c.title}</b>{c.location&&<small><MapPin size={12}/>{c.location}</small>}<div className="card-actions"><button onClick={()=>open('class',c)} title="ویرایش"><Pencil size={13}/></button><button onClick={()=>remove('class',c.id)} title="حذف"><Trash2 size={13}/></button></div></div>)}<button className="add-inline" onClick={()=>open('class',{day:i})}><Plus size={14}/> افزودن</button></div>)}</div><p className="hint-line">نکته: هر برنامه هفتگی به‌صورت تکرارشونده در همان روز نمایش داده می‌شود. برای جلسه یا همایش یک‌باره از بخش «امتحانات و رویدادها» استفاده کن.</p></section>}
        {tab==='tasks'&&<section><PageTitle title="کارها و وظایف" desc="اولویت بده تا مهم‌ترین کارها همیشه بالاتر دیده شوند." action="افزودن وظیفه" onAction={()=>open('task')}/><div className="priority-summary"><span className="p-urgent">● فوری: {persianDigits(pending.filter(t=>t.priority==='urgent').length)}</span><span className="p-important">● مهم: {persianDigits(pending.filter(t=>t.priority==='important').length)}</span><span className="p-normal">● عادی: {persianDigits(pending.filter(t=>t.priority==='normal').length)}</span></div><div className="panel"><div className="panel-head"><div><h2>فهرست وظایف</h2><p>ترتیب نمایش: فوری، مهم، عادی</p></div><span className="count-pill">{persianDigits(pending.length)} باقی‌مانده</span></div>{sortedTasks.length?<div className="task-list">{sortedTasks.map(t=><TaskRow key={t.id} task={t} onToggle={()=>toggleTask(t)} onEdit={()=>open('task',t)} onDelete={()=>remove('task',t.id)}/>)}</div>:<Empty icon={<CheckCircle2/>} title="همه کارها انجام شده‌اند" desc="برای شروع، یک وظیفه جدید اضافه کن." action={()=>open('task')}/>}</div>{activeTasks.some(t=>t.done)&&<div className="panel completed-panel"><h3>کارهای انجام‌شده</h3>{activeTasks.filter(t=>t.done).map(t=><TaskRow key={t.id} task={t} onToggle={()=>toggleTask(t)} onEdit={()=>open('task',t)} onDelete={()=>remove('task',t.id)}/>)}</div>}</section>}
        {tab==='deadlines'&&<section><PageTitle title="امتحانات، ددلاین‌ها و رویدادها" desc="تاریخ‌ها را ثبت کن؛ فهرست به‌صورت خودکار بر اساس نزدیک‌ترین موعد مرتب می‌شود." action="ثبت رویداد جدید" onAction={()=>open('deadline')}/><div className="deadline-banner"><div className="banner-icon"><CalendarClock size={27}/></div><div><b>هیچ موعد مهمی را از دست نده</b><p>روزهای باقی‌مانده برای هر مورد به‌صورت خودکار محاسبه می‌شود.</p></div></div><div className="panel"><div className="panel-head"><div><h2>تقویم موعدها</h2><p>از نزدیک‌ترین تاریخ تا دورترین تاریخ</p></div><span className="count-pill">{persianDigits(activeDeadlines.length)} مورد</span></div>{sortedDeadlines.length?<div className="deadline-table">{futureDeadlines.map(d=><div className="deadline-table-row" key={d.id}><div className={`kind-icon ${d.kind}`}><CalendarClock size={19}/></div><div className="deadline-info"><b>{d.title}</b><span>{kindText[d.kind]} · {formatDate(d.date)} {d.time&&`· ${formatPersianTime(d.time)}`}</span>{d.notes&&<small>{d.notes}</small>}</div><div className={`remaining ${remainingDays(d.date)===0?'today':''}`}>{remainingDays(d.date)===0?'امروز':`${persianDigits(remainingDays(d.date))} روز مانده`}</div><div className="row-actions"><button onClick={()=>open('deadline',d)}><Pencil size={15}/></button><button onClick={()=>remove('deadline',d.id)}><Trash2 size={15}/></button></div></div>)}{pastDeadlines.length>0&&<div className="past-deadlines-divider"><span>موعدهای گذشته</span></div>}{pastDeadlines.map(d=><div className="deadline-table-row past-deadline-row" key={d.id}><div className={`kind-icon ${d.kind}`}><CalendarClock size={19}/></div><div className="deadline-info"><b>{d.title}</b><span>{kindText[d.kind]} · {formatDate(d.date)} {d.time&&`· ${formatPersianTime(d.time)}`}</span>{d.notes&&<small>{d.notes}</small>}</div><div className="remaining past">{persianDigits(Math.abs(remainingDays(d.date)))} روز گذشته</div><div className="row-actions"><button onClick={()=>open('deadline',d)}><Pencil size={15}/></button><button onClick={()=>remove('deadline',d.id)}><Trash2 size={15}/></button></div></div>)}</div>:<Empty icon={<CalendarClock/>} title="هنوز موعدی ثبت نکرده‌ای" desc="تاریخ امتحان یا ددلاین بعدی را اضافه کن." action={()=>open('deadline')}/>}</div></section>}
        {tab==='settings'&&<section><PageTitle title={`تنظیمات ${PRODUCT_NAME}`} desc="ظاهر برنامه را مطابق سلیقه‌ات تنظیم کن و اطلاعاتت را بین دستگاه‌ها همگام نگه دار."/><div className="panel appearance-panel"><div className="settings-title"><Sparkles size={21}/><div><h2>ظاهر برنامه</h2><p>رنگ‌ها و شیوه نمایش را هر زمان خواستی تغییر بده.</p></div></div><div className="appearance-group"><div className="appearance-copy"><b>حالت نمایش</b><small>روشن، تاریک یا هماهنگ با دستگاه</small></div><div className="mode-options">{([{id:'light' as DisplayMode,label:'روشن',icon:Sun},{id:'dark' as DisplayMode,label:'تاریک',icon:Moon},{id:'system' as DisplayMode,label:'خودکار',icon:Monitor}] ).map(option=><button type="button" key={option.id} className={`mode-option ${displayMode===option.id?'selected':''}`} aria-pressed={displayMode===option.id} onClick={()=>setDisplayMode(option.id)}><option.icon size={16}/>{option.label}</button>)}</div></div><div className="appearance-group palette-group"><div className="appearance-copy"><b>ترکیب رنگی</b><small>چهار ترکیب رنگی زنده و چهار ترکیب خنثی</small></div><div className="palette-options">{paletteOptions.map(option=><button type="button" key={option.id} className={`palette-option ${palette===option.id?'selected':''}`} aria-pressed={palette===option.id} onClick={()=>setPalette(option.id)}><span className="palette-swatches">{option.swatches.map((swatch,index)=><i key={index} style={{background:swatch}}/>)}</span><span>{option.label}</span>{palette===option.id&&<Check size={15}/>}</button>)}<button type="button" className={`palette-option custom-palette-option ${palette==='custom'?'selected':''}`} aria-pressed={palette==='custom'} onClick={()=>setPalette('custom')}><span className="palette-swatches">{[customColors.primary,customColors.secondary,customColors.highlight,customColors.tint].map((swatch,index)=><i key={index} style={{background:swatch}}/>)}</span><span>ترکیب اختصاصی من</span>{palette==='custom'&&<Check size={15}/>}</button></div></div><div className="custom-theme-panel"><div className="custom-theme-heading"><div><b>رنگ‌های اختصاصی NavaNote</b><small>چهار رنگ را انتخاب کن؛ ترکیب تو روی همین دستگاه ذخیره می‌شود.</small></div></div><div className="custom-color-grid">{([{id:'primary' as const,label:'رنگ اصلی'},{id:'secondary' as const,label:'رنگ مکمل'},{id:'highlight' as const,label:'رنگ تأکیدی'},{id:'tint' as const,label:'رنگ زمینه ملایم'}]).map(item=><label className="custom-color-field" key={item.id}><span>{item.label}</span><span className="custom-color-input"><input type="color" value={customColors[item.id]} onChange={event=>setCustomColors(current=>({...current,[item.id]:event.target.value}))}/><code>{customColors[item.id].toUpperCase()}</code></span></label>)}</div><div className="custom-theme-actions"><button type="button" className="btn-primary" onClick={()=>setPalette('custom')}><Check size={15}/> اعمال ترکیب اختصاصی</button><button type="button" className="btn-secondary" onClick={()=>setCustomColors(DEFAULT_CUSTOM_COLORS)}>بازگردانی رنگ‌های پیشنهادی</button></div></div><div className="appearance-preview"><span className="preview-dot"/><span>پیش‌نمایش انتخاب فعلی</span><b>{palette==='custom'?'ترکیب اختصاصی من':paletteOptions.find(option=>option.id===palette)?.label}</b><small>{displayMode==='system'?'هماهنگ با تنظیمات دستگاه':displayMode==='dark'?'حالت تاریک':'حالت روشن'}</small></div></div><div className="panel app-update-panel"><div className="settings-title"><RefreshCw size={21}/><div><h2>به‌روزرسانی NavaNote</h2><p>نسخه فعلی {PRODUCT_VERSION}؛ دریافت نسخه تازه از همین بخش.</p></div></div><p className="update-description">در نسخه وب، برنامه می‌تواند از طریق سرویس‌ورکر نسخه جدید را بررسی و دریافت کند. برای APK اندروید، اتصال به‌روزرسانی فروشگاهی پس از انتشار رسمی در بازار و مایکت فعال خواهد شد.</p><div className="button-row"><button className="btn-primary" disabled={updateBusy} onClick={checkForAppUpdates}><RefreshCw size={16} className={updateBusy?'spin':''}/>{updateBusy?'در حال بررسی…':Capacitor.isNativePlatform()?'وضعیت به‌روزرسانی اندروید':'بررسی به‌روزرسانی وب‌اپ'}</button></div>{updateMessage&&<div className="sync-status update-message" role="status">{updateMessage}</div>}</div><div className="panel local-reminders-panel"><div className="settings-title"><BellRing size={21}/><div><h2>یادآوری آفلاین وظایف و موعدها</h2><p>اعلان‌ها روی خود گوشی زمان‌بندی می‌شوند؛ برای نمایش در زمان مقرر به اینترنت یا بازبودن برنامه نیاز ندارند.</p></div></div><div className="notice"><AlertCircle size={17}/><span>این قابلیت فقط در نسخه اندرویدی APK فعال است. پس از نصب برنامه، مجوز اعلان و «آلارم‌ها و یادآورها» را فعال کن و مطمئن شو کانال «یادآوری‌های NavaNote» در تنظیمات Android مسدود نیست. زمان‌های یادآوری هر وظیفه، امتحان، ددلاین یا رویداد جداگانه در فرم همان مورد تعیین می‌شوند؛ می‌توانی یک زمان یا تا ۲۰ زمان مختلف انتخاب کنی. با تغییر، تکمیل یا حذف مورد، اعلان‌های مرتبط به‌صورت خودکار اصلاح یا لغو می‌شوند. اگر برای موعد امتحان یا رویداد ساعت تعیین نکنی، زمان مبنا ۰۹:۰۰ صبح همان روز است.</span></div><div className="sync-status"><span className={`status-dot ${reminderEnabled?'online':''}`}></span>{reminderStatus}</div><div className="button-row"><button className="btn-primary" disabled={reminderBusy} onClick={activateTaskReminders}><BellRing size={16}/>{reminderBusy?'در حال بررسی…':'فعال‌سازی اعلان‌های گوشی'}</button><button className="btn-secondary" disabled={reminderBusy||!reminderEnabled} onClick={testTaskReminder}>اعلان آزمایشی ۱۰ ثانیه‌ای</button></div></div><div className="settings-grid"><div className="panel storage-status-panel"><div className="settings-title"><HardDrive size={21}/><div><h2>ذخیره‌سازی محلی</h2><p>اطلاعات اصلی NavaNote ابتدا روی همین دستگاه ذخیره می‌شوند.</p></div></div><div className="sync-status"><span className={`status-dot ${storageStatus.engine==='indexeddb'&&!storageError?'online':''}`}></span>{storageError||storageStatus.message}</div><div className="notice"><AlertCircle size={17}/><span>{storageStatus.engine==='indexeddb'?'مخزن IndexedDB فعال است و اطلاعات در هر ذخیره‌سازی بررسی می‌شوند.':'ذخیره‌سازی جایگزین مرورگر فعال است؛ فایل پشتیبان منظم نگه دار.'} درخواست ماندگاری مرورگر: {storageStatus.persistent?'تأیید شده':'تأیید نشده'}.</span></div></div><div className="panel"><div className="settings-title"><Cloud size={21}/><div><h2>اتصال ابری</h2><p>اطلاعات گوشی و لپ‌تاپ در یک فضای مشترک نگهداری می‌شود.</p></div></div><label className="field-label">نشانی Web app در Google Apps Script</label><input className="field" dir="ltr" value={syncUrl} onChange={e=>setSyncUrl(e.target.value)} placeholder="https://script.google.com/macros/s/.../exec"/><label className="field-label">کد محرمانه همگام‌سازی</label><input className="field" type="password" autoComplete="new-password" value={syncPin} onChange={e=>setSyncPin(e.target.value)} placeholder="همان کد را در هر دو دستگاه وارد کن"/><div className="sync-status"><span className="status-dot"></span>{syncState}</div><div className="button-row"><button className="btn-primary" disabled={busy} onClick={()=>sync('both')}><RefreshCw size={16}/> همگام‌سازی دوطرفه</button><button className="btn-secondary" disabled={busy} onClick={()=>sync('push')}>ارسال به ابر</button><button className="btn-secondary" disabled={busy} onClick={()=>sync('pull')}>دریافت از ابر</button></div><div className="notice"><AlertCircle size={17}/><span>سایت روی همین GitHub Pages باقی می‌ماند. فقط یک‌بار Google Apps Script را طبق راهنما Deploy کن؛ سپس نشانی /exec و یک PIN محرمانه را در هر دو دستگاه وارد کن. پس از اولین اتصال، تغییرات به‌صورت خودکار پس از ویرایش، هنگام بازگشت به برنامه و هر ۶۰ ثانیه همگام می‌شوند. اطلاعات در Google Sheets حساب خودت ذخیره می‌شود.</span></div></div><div className="panel"><div className="settings-title"><Download size={21}/><div><h2>پشتیبان‌گیری و انتقال</h2><p>اطلاعات برنامه و تنظیمات ظاهری را ذخیره یا بازیابی کن.</p></div></div><div className="backup-card"><Download/><div><b>خروجی گرفتن از اطلاعات</b><small>فایل نسخه‌دار شامل وظایف، برنامه‌ها، موعدها و تم ظاهری</small></div><button className="btn-secondary" onClick={exportBackup} disabled={backupBusy}><Download size={15}/>{backupBusy?'در حال آماده‌سازی…':'دریافت نسخه پشتیبان'}</button></div>{backupMessage&&<div className="sync-status backup-status" role="status" aria-live="polite">{backupMessage}</div>}<div className="backup-card"><Upload/><div><b>بازیابی اطلاعات</b><small>واردکردن فایل پشتیبانی که قبلاً گرفته‌ای</small></div><label className="btn-secondary upload-label">انتخاب فایل<input type="file" accept=".json,application/json" onChange={e=>{importBackup(e.target.files?.[0]);e.currentTarget.value=''}}/></label></div><div className="notice"><AlertCircle size={17}/><span>پاک‌کردن داده‌های برنامه یا مرورگر ممکن است اطلاعات محلی را حذف کند. پیش از آن نسخه پشتیبان بگیر. نشانی اتصال ابری و PIN محرمانه عمداً در فایل پشتیبان ذخیره نمی‌شوند.</span></div></div></div></section>}
      </div>
    </main>
    {tab!=='settings'&&<button className="mobile-quick-add" type="button" aria-label="افزودن مورد جدید" onClick={()=>open(tab==='week'?'class':tab==='deadlines'?'deadline':'task')}><Plus size={24}/></button>}
    <nav className="mobile-bottom-nav" aria-label="ناوبری اصلی">{[{id:'overview' as Tab,label:'خانه',icon:Home},{id:'week' as Tab,label:'برنامه',icon:CalendarDays},{id:'tasks' as Tab,label:'وظایف',icon:ListTodo},{id:'deadlines' as Tab,label:'موعدها',icon:CalendarClock},{id:'settings' as Tab,label:'بیشتر',icon:MoreHorizontal}].map(n=><button type="button" key={n.id} className={tab===n.id?'active':''} onClick={()=>setTab(n.id)} aria-current={tab===n.id?'page':undefined}><n.icon size={19}/><span>{n.label}</span></button>)}</nav>
    {modal&&<EditorModal type={modal} initial={editing} onClose={()=>setModal('')} onSave={(v:any)=>{if(modal==='task')updateTask(v);if(modal==='class')updateClass(v);if(modal==='deadline')updateDeadline(v);setModal('')}}/>}
  </div>
}

function PlannerLogo(){return <img className="planner-logo" src="./planner-logo.png?v=9" alt={`لوگوی ${PRODUCT_NAME}`}/>}

function Stat({icon,label,value,tone,hint}:{icon:ReactNode;label:string;value:string|number;tone:string;hint:string}) {return <div className="stat-card"><div className={`stat-icon ${tone}`}>{icon}</div><div className="stat-copy"><span>{label}</span><strong>{typeof value==='number'?persianDigits(value):value}</strong><small>{hint}</small></div></div>}
function PageTitle({title,desc,action,onAction}:{title:string;desc:string;action?:string;onAction?:()=>void}){return <div className="page-title"><div><h1>{title}</h1><p>{desc}</p></div>{action&&<button className="btn-primary" onClick={onAction}><Plus size={17}/>{action}</button>}</div>}
function Empty({icon,title,desc,action}:{icon:ReactNode;title:string;desc:string;action:()=>void}){return <div className="empty-state"><div>{icon}</div><b>{title}</b><p>{desc}</p><button className="btn-secondary" onClick={action}><Plus size={15}/> افزودن مورد جدید</button></div>}
function TaskRow({task,onToggle,onEdit,onDelete}:{task:Task;onToggle:()=>void;onEdit:()=>void;onDelete:()=>void}){return <div className={`task-row ${task.done?'is-done':''}`}><button className="check-button" onClick={onToggle}>{task.done?<CheckCircle2 size={21}/>:<Circle size={21}/>}</button><div className="task-main"><b>{task.title}</b>{task.due&&<small><Clock3 size={12}/>{task.dueDisplay||`${formatDate(task.due)} · ${formatPersianTime(task.dueTime||'23:59')}`}</small>}</div><span className={`priority-badge ${task.priority}`}>{priorityText[task.priority]}</span><div className="row-actions"><button onClick={onEdit} title="ویرایش"><Pencil size={15}/></button><button onClick={onDelete} title="حذف"><Trash2 size={15}/></button></div></div>}
function DeadlineRow({item}:{item:Deadline}){const n=remainingDays(item.date);return <div className="deadline-row"><div className={`kind-icon ${item.kind}`}><CalendarClock size={18}/></div><div className="deadline-info"><b>{item.title}</b><small>{kindText[item.kind]} · {formatDate(item.date)}</small></div><span className={`remaining ${n===0?'today':''}`}>{n<0?'گذشته':n===0?'امروز':`${persianDigits(n)} روز`}</span></div>}
function PersianDatePicker({value,onChange,required=false,placeholder='انتخاب تاریخ شمسی'}:{value:string;onChange:(value:string)=>void;required?:boolean;placeholder?:string}){
  const initialParts=value?gregorianToPersian(value):gregorianToPersian(todayISO())
  const [open,setOpen]=useState(false)
  const [view,setView]=useState({jy:initialParts.jy,jm:initialParts.jm})
  const selected=value?gregorianToPersian(value):null
  const today=gregorianToPersian(todayISO())
  const offset=persianMonthStartWeekday(view.jy,view.jm)
  const monthLength=persianMonthLength(view.jy,view.jm)
  const cells=Array.from({length:offset+monthLength},(_,index)=>index<offset?null:index-offset+1)
  function changeMonth(delta:number){
    let jy=view.jy, jm=view.jm+delta
    if(jm<1){jm=12;jy-=1}
    if(jm>12){jm=1;jy+=1}
    setView({jy,jm})
  }
  function choose(day:number){onChange(persianToGregorian(view.jy,view.jm,day));setOpen(false)}
  function showPicker(){
    const parts=value?gregorianToPersian(value):gregorianToPersian(todayISO())
    setView({jy:parts.jy,jm:parts.jm})
    setOpen(value=>!value)
  }
  return <div className="persian-picker">
    <div className="persian-picker-input-wrap">
      <input className="field persian-picker-input" type="text" value={value?formatPersianInput(value):''} placeholder={placeholder} readOnly required={required} onClick={showPicker} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();showPicker()}}} aria-haspopup="dialog" aria-expanded={open}/>
      <button className="persian-picker-trigger" type="button" onClick={showPicker} aria-label="باز کردن تقویم شمسی"><CalendarDays size={17}/></button>
    </div>
    {open&&<div className="persian-calendar" role="dialog" aria-label="تقویم شمسی">
      <div className="persian-calendar-head">
        <button type="button" className="persian-month-nav" onClick={()=>changeMonth(-1)} aria-label="ماه قبل">‹</button>
        <strong>{persianMonthName(view.jm)} {persianDigits(view.jy)}</strong>
        <button type="button" className="persian-month-nav" onClick={()=>changeMonth(1)} aria-label="ماه بعد">›</button>
      </div>
      <div className="persian-calendar-grid persian-weekdays">{persianWeekdays.map((day,index)=><span key={day} title={day}>{['ش','ی','د','س','چ','پ','ج'][index]}</span>)}</div>
      <div className="persian-calendar-grid persian-calendar-days">{cells.map((day,index)=>day===null?<span className="persian-day-empty" key={`empty-${index}`}/>:<button type="button" key={day} className={`persian-day ${selected&&selected.jy===view.jy&&selected.jm===view.jm&&selected.jd===day?'selected':''} ${today.jy===view.jy&&today.jm===view.jm&&today.jd===day?'today':''}`} onClick={()=>choose(day)} aria-label={`${persianDigits(day)} ${persianMonthName(view.jm)} ${persianDigits(view.jy)}`}>{persianDigits(day)}</button>)}</div>
      <div className="persian-calendar-footer">
        <button type="button" onClick={()=>{onChange(todayISO());setView({jy:today.jy,jm:today.jm});setOpen(false)}}>امروز</button>
        {!required&&<button type="button" onClick={()=>{onChange('');setOpen(false)}}>پاک کردن</button>}
      </div>
    </div>}
  </div>
}

const DEFAULT_TASK_REMINDER_OFFSETS = [1440, 720, 360, 120]
const DEFAULT_DEADLINE_REMINDER_OFFSETS = [1440, 120]

function ReminderEditor({value,onChange}:{value:number[];onChange:(next:number[])=>void}) {
  const units=[{id:'minute',label:'دقیقه',minutes:1},{id:'hour',label:'ساعت',minutes:60},{id:'day',label:'روز',minutes:1440},{id:'week',label:'هفته',minutes:10080}]
  function unitFor(minutes:number) {
    if(minutes%10080===0) return units[3]
    if(minutes%1440===0) return units[2]
    if(minutes%60===0) return units[1]
    return units[0]
  }
  function update(index:number,minutes:number) {
    if(!Number.isFinite(minutes)||minutes<1||minutes>525600) return
    const next=[...value]
    next[index]=Math.round(minutes)
    onChange([...new Set(next)].sort((a,b)=>b-a).slice(0,20))
  }
  function add() {
    if(value.length>=20) return
    const candidates=[60,30,15,1440,720,360,120]
    const next=candidates.find(item=>!value.includes(item)) || Math.max(1,Math.min(525600,(value[value.length-1]||60)-1))
    onChange([...value,next].sort((a,b)=>b-a).slice(0,20))
  }
  return <div className="reminder-editor">
    <div className="reminder-editor-head">
      <div><b>زمان‌های یادآوری</b><small>هر زمان مستقل است؛ حداکثر ۲۰ یادآوری برای هر مورد.</small></div>
      <button type="button" className="btn-secondary reminder-add" disabled={value.length>=20} onClick={add}><Plus size={14}/> افزودن زمان</button>
    </div>
    {value.length===0?<div className="reminder-empty">برای این مورد هیچ اعلان خودکاری ثبت نمی‌شود.</div>:<div className="reminder-entries">
      {value.map((minutes,index)=>{
        const unit=unitFor(minutes)
        return <div className="reminder-entry" key={index}>
          <span className="reminder-entry-label">اعلان {persianDigits(index+1)}</span>
          <input className="field reminder-number" type="number" min="1" max={Math.floor(525600/unit.minutes)} value={minutes/unit.minutes} onChange={event=>update(index,Number(event.target.value)*unit.minutes)} aria-label="مقدار زمان یادآوری"/>
          <select className="field reminder-unit" value={unit.id} onChange={event=>{const selected=units.find(item=>item.id===event.target.value)||units[1];update(index,Math.max(1,Math.round(minutes/selected.minutes)*selected.minutes))}} aria-label="واحد زمان یادآوری">
            {units.map(item=><option key={item.id} value={item.id}>{item.label} قبل</option>)}
          </select>
          <button type="button" className="reminder-remove" onClick={()=>onChange(value.filter((_,i)=>i!==index))} aria-label="حذف زمان یادآوری"><Trash2 size={16}/></button>
        </div>
      })}
    </div>}
    <p className="hint-line">زمان‌ها نسبت به تاریخ و ساعت موعد محاسبه می‌شوند. اگر یک زمان از قبل گذشته باشد، برای آن اعلان عقب‌افتاده ساخته نمی‌شود.</p>
  </div>
}

function EditorModal({type,initial,onClose,onSave}:{type:'task'|'class'|'deadline';initial:any;onClose:()=>void;onSave:(v:any)=>void}){
  const [title,setTitle]=useState(initial?.title||'')
  const [priority,setPriority]=useState<Priority>(initial?.priority||'normal')
  const [due,setDue]=useState(initial?.due||'')
  const [dueTime,setDueTime]=useState(initial?.dueTime||'')
  const [notes,setNotes]=useState(initial?.notes||'')
  const [day,setDay]=useState(String(initial?.day??0))
  const [start,setStart]=useState(initial?.start||'08:00')
  const [end,setEnd]=useState(initial?.end||'09:00')
  const [color,setColor]=useState(initial?.color||colors[0])
  const [location,setLocation]=useState(initial?.location||'')
  const [kind,setKind]=useState<Deadline['kind']>(initial?.kind||'exam')
  const [time,setTime]=useState(initial?.time||'')
  const [date,setDate]=useState(initial?.date||todayISO())
  const [reminders,setReminders]=useState<number[]>(()=>Array.isArray(initial?.reminders)?[...initial.reminders]:(type==='task'?[...DEFAULT_TASK_REMINDER_OFFSETS]:[...DEFAULT_DEADLINE_REMINDER_OFFSETS]))
  const isEdit=!!initial?.id
  const heading=type==='task'?'وظیفه':type==='class'?'برنامه هفتگی':'امتحان یا رویداد'
  function submit(e:FormEvent){
    e.preventDefault()
    if(!title.trim())return
    if(type==='class' && start>=end){alert('ساعت پایان باید بعد از ساعت شروع باشد.');return}
    const base={id:initial?.id||uid(),title:title.trim(),updatedAt:Date.now(),notes}
    if(type==='task'){
      const deadlineTime=dueTime||'23:59'
      const dueAt=due?new Date(`${due}T${deadlineTime}:00`).getTime():undefined
      if(due && (!dueAt || !Number.isFinite(dueAt))){alert('تاریخ یا ساعت مهلت معتبر نیست.');return}
      const [hh,mm]=deadlineTime.split(':').map(Number)
      const dueDisplay=due?`${formatDate(due)} · ${persianDigits(hh).padStart(2,'۰')}:${persianDigits(mm).padStart(2,'۰')}`:undefined
      onSave({...base,priority,due:due||undefined,dueTime:due&&dueTime?dueTime:undefined,dueAt,dueDisplay,reminders,done:initial?.done||false})
    }else if(type==='class')onSave({...base,day:Number(day),start,end,color,location})
    else onSave({...base,date,time:time||undefined,kind,reminders})
  }
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><form className="modal" onSubmit={submit}>
    <div className="modal-head"><div><span className="eyebrow">مدیریت برنامه‌ها</span><h2>{isEdit?'ویرایش':'افزودن'} {heading}</h2></div><button type="button" className="icon-btn" onClick={onClose}><X/></button></div>
    <label className="field-label">عنوان</label><input autoFocus className="field" value={title} onChange={e=>setTitle(e.target.value)} placeholder={type==='task'?'مثلاً حل تمرین الکترونیک':'عنوان مورد را وارد کن'} required/>
    {type==='task'&&<><label className="field-label">اولویت</label><div className="priority-options">{(['urgent','important','normal'] as Priority[]).map(p=><button type="button" key={p} className={`priority-choice ${p} ${priority===p?'selected':''}`} onClick={()=>setPriority(p)}>{priorityText[p]}</button>)}</div><label className="field-label">تاریخ پایان مهلت (اختیاری)</label><PersianDatePicker value={due} onChange={setDue} placeholder="انتخاب تاریخ شمسی"/><label className="field-label">ساعت پایان مهلت (اختیاری)</label><input className="field" type="time" value={dueTime} onChange={e=>setDueTime(e.target.value)} disabled={!due}/><p className="hint-line">اگر ساعت را انتخاب نکنی، پایان مهلت ساعت ۲۳:۵۹ همان روز در نظر گرفته می‌شود.</p><ReminderEditor value={reminders} onChange={setReminders}/></>}
    {type==='class'&&<><div className="form-two"><div><label className="field-label">روز هفته</label><select className="field" value={day} onChange={e=>setDay(e.target.value)}>{days.map((d,i)=><option value={i} key={d}>{d}</option>)}</select></div><div><label className="field-label">محل برگزاری (اختیاری)</label><input className="field" value={location} onChange={e=>setLocation(e.target.value)} placeholder="مثلاً کلاس ۲۰۴"/></div></div><div className="form-two"><div><label className="field-label">ساعت شروع</label><input className="field" type="time" value={start} onChange={e=>setStart(e.target.value)} required/></div><div><label className="field-label">ساعت پایان</label><input className="field" type="time" value={end} onChange={e=>setEnd(e.target.value)} required/></div></div><label className="field-label">رنگ برنامه</label><div className="color-options">{colors.map(c=><button type="button" key={c} aria-label="انتخاب رنگ" className={color===c?'chosen':''} style={{background:c}} onClick={()=>setColor(c)}/>)}</div></>}
    {type==='deadline'&&<><label className="field-label">نوع مورد</label><div className="kind-options">{(['exam','deadline','event'] as Deadline['kind'][]).map(k=><button type="button" key={k} className={kind===k?'selected':''} onClick={()=>setKind(k)}>{kindText[k]}</button>)}</div><div className="form-two"><div><label className="field-label">تاریخ</label><PersianDatePicker value={date} onChange={setDate} required placeholder="انتخاب تاریخ شمسی"/></div><div><label className="field-label">ساعت (اختیاری)</label><input className="field" type="time" value={time} onChange={e=>setTime(e.target.value)}/></div></div><p className="hint-line">اگر ساعت را وارد نکنی، زمان برگزاری ۰۹:۰۰ صبح همان روز در نظر گرفته می‌شود.</p><ReminderEditor value={reminders} onChange={setReminders}/></>}
    <label className="field-label">توضیحات (اختیاری)</label><textarea className="field textarea" rows={3} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="توضیحات بیشتر..."/>
    <div className="modal-footer"><button type="button" className="btn-secondary" onClick={onClose}>انصراف</button><button className="btn-primary" type="submit"><Check size={16}/>{isEdit?'ذخیره تغییرات':'ثبت اطلاعات'}</button></div>
  </form></div>
}
