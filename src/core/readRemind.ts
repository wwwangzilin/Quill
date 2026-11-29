/**
 * 每日阅读提醒：到点、今天还没读够，就发一条系统通知。
 *
 * 判断全是纯函数（node 下可测）；存取 localStorage 和真正发通知放在 useReadingReminder。
 * 「今天读够没有」直接复用阅读目标的口径，不另起一套。
 */
import { dayKey } from './readStats.ts'
import type { ReadStats } from './readStats.ts'
import { goalProgress } from './readGoal.ts'

export interface RemindPrefs {
  on: boolean
  /** 本地时间 HH:MM */
  time: string
}

export const DEFAULT_REMIND: RemindPrefs = { on: false, time: '21:00' }

/** 到点之后多久内还算「该提醒」：开机晚了（比如 21:20 才开电脑）也补一次，但别隔太久才弹 */
export const REMIND_WINDOW_MIN = 180
/** 没设目标时，今天读过这么久就不打扰了 */
export const NO_GOAL_ENOUGH_SECS = 5 * 60

/** "21:30" → 1290；格式不对返回 null */
export function parseTime(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h <= 23 && min <= 59 ? h * 60 + min : null
}

/** 最近在读、还没标记读完的那一本，用来写「继续读《xxx》」 */
export function lastUnfinished(stats: ReadStats): string | null {
  const rows = Object.values(stats.books)
    .filter((b) => !b.done && b.title)
    .sort((a, b) => b.last - a.last)
  return rows[0]?.title ?? null
}

export interface RemindInput {
  now: number
  prefs: RemindPrefs
  goalMin: number
  secsToday: number
  /** 上次发提醒是哪一天（dayKey），一天只发一次 */
  lastSentDay: string | null
  /** 窗口正在前台：人就在软件里，不用弹 */
  focused: boolean
  /** 最近在读的书名，没有就传 null */
  book: string | null
}

export function nextReminder(i: RemindInput): { title: string; body: string } | null {
  if (!i.prefs.on || i.focused) return null
  const at = parseTime(i.prefs.time)
  if (at === null) return null
  const today = dayKey(i.now)
  if (i.lastSentDay === today) return null

  const d = new Date(i.now)
  const mins = d.getHours() * 60 + d.getMinutes()
  if (mins < at || mins >= at + REMIND_WINDOW_MIN) return null

  const cont = i.book ? `继续读《${i.book}》吧。` : '翻开一本书吧。'
  if (i.goalMin > 0) {
    const g = goalProgress(i.secsToday, i.goalMin)
    if (g.done) return null
    return {
      title: '今天的阅读目标还差一点',
      body: `还差 ${g.leftMin} 分钟就达成 ${i.goalMin} 分钟的目标。${cont}`,
    }
  }
  if (i.secsToday >= NO_GOAL_ENOUGH_SECS) return null
  return { title: '今天还没读书', body: cont }
}

const KEY = 'quill-set:read-remind'
const SENT_KEY = 'quill:read-remind-sent'

export function loadRemind(): RemindPrefs {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (j && typeof j === 'object') {
      return {
        on: j.on === true,
        time: typeof j.time === 'string' && parseTime(j.time) !== null ? j.time : DEFAULT_REMIND.time,
      }
    }
  } catch {
    /* 当没设过 */
  }
  return { ...DEFAULT_REMIND }
}

export function saveRemind(p: RemindPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    /* 记不住就下次再设 */
  }
}

export function loadLastSent(): string | null {
  try {
    return localStorage.getItem(SENT_KEY)
  } catch {
    return null
  }
}

export function saveLastSent(day: string): void {
  try {
    localStorage.setItem(SENT_KEY, day)
  } catch {
    /* 最坏是当天重复提醒一次 */
  }
}
