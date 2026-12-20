import { useEffect } from 'react'
import { loadGoal } from '../core/readGoal'
import { dayKey, loadStats } from '../core/readStats'
import { lastUnfinished, loadLastSent, loadRemind, nextReminder, saveLastSent } from '../core/readRemind'

/** 发一条系统通知。没权限就问一次；用户拒绝或不是桌面版返回 false。 */
export async function notifyNow(title: string, body: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return false
  try {
    const n = await import('@tauri-apps/plugin-notification')
    let granted = await n.isPermissionGranted()
    if (!granted) granted = (await n.requestPermission()) === 'granted'
    if (!granted) return false
    n.sendNotification({ title, body })
    return true
  } catch {
    return false
  }
}

/**
 * 每日阅读提醒：到点、今天还没读够，就发一条系统通知。
 *
 * 在前端定时而不是 Rust 里：目标分钟数和阅读统计都存在前端的 localStorage 里，
 * Rust 拿不到。主窗口收进托盘后页面照样在跑（只是定时器被系统放慢到约每分钟一次），
 * 对「几点几分提醒」这个精度够用。
 */
export function useReadingReminder(enabled = true) {
  useEffect(() => {
    if (!enabled) return // 多窗口：只有主窗口发提醒，别每开一个窗口就多一条通知
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
    let busy = false
    const tick = async () => {
      if (busy) return
      const prefs = loadRemind()
      if (!prefs.on) return
      const stats = loadStats()
      const now = Date.now()
      const n = nextReminder({
        now,
        prefs,
        goalMin: loadGoal(),
        secsToday: stats.days[dayKey(now)]?.secs ?? 0,
        lastSentDay: loadLastSent(),
        focused: document.hasFocus() && !document.hidden,
        book: lastUnfinished(stats),
      })
      if (!n) return
      busy = true
      try {
        await notifyNow(n.title, n.body)
        // 不管发没发出去（比如用户拒绝了权限），今天都不再试：别一分钟问一次权限
        saveLastSent(dayKey(now))
      } finally {
        busy = false
      }
    }
    void tick()
    const id = window.setInterval(() => void tick(), 30_000)
    return () => window.clearInterval(id)
  }, [enabled])
}
