import React from 'react'
import { Capacitor } from '@capacitor/core'
import ReactDOM from 'react-dom/client'
import App from './App'
import { initializeStorage } from './storage'
import './style.css'

async function startApp() {
  await initializeStorage()
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><App /></React.StrictMode>
  )

  if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(console.error))
  }
}

void startApp().catch(error => {
  console.error('NavaNote startup failed:', error)
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <div dir="rtl" style={{ padding: 24, fontFamily: 'sans-serif' }}>
      راه‌اندازی ذخیره‌سازی NavaNote با خطا روبه‌رو شد. اطلاعات قبلی حذف نشده‌اند؛ برنامه را دوباره باز کن.
    </div>
  )
})
