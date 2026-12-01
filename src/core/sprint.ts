// 写作冲刺：定一个时长，闷头写，时间到了告诉你写了多少。
//
// 「写了多少」按**累计新增**算，而不是结束字数减开始字数：
// 中途删掉一大段重写，净增为零，但那十分钟是实打实写出来的。
// 剩余时间从「结束时刻」推算，不靠逐秒累加——窗口收进托盘后定时器会被系统放慢，累加会越走越慢。
// 纯逻辑，计时器和通知在界面层。

export interface Sprint {
  docId: string
  docTitle: string
  startedAt: number
  /** 计划时长（分钟） */
  minutes: number
  /** 上一次看到的总字数，用来算这一次新增了多少 */
  last: number
  /** 累计新增字数 */
  typed: number
}

export interface SprintResult {
  /** 结束时刻 */
  at: number
  docTitle: string
  /** 计划时长（分钟） */
  planned: number
  /** 实际用了多少分钟（提前结束时小于计划） */
  actual: number
  typed: number
  /** 平均每分钟多少字 */
  perMin: number
  early: boolean
}

export const SPRINT_CHOICES = [15, 25, 45] as const
export const MAX_HISTORY = 50

const ACTIVE_KEY = 'quill:sprint-active'
const HIST_KEY = 'quill:sprint-history'

export function startSprint(docId: string, docTitle: string, minutes: number, chars: number, now = Date.now()): Sprint {
  return { docId, docTitle, startedAt: now, minutes, last: chars, typed: 0 }
}

export const endsAt = (s: Sprint) => s.startedAt + s.minutes * 60_000
export const remainingMs = (s: Sprint, now = Date.now()) => Math.max(0, endsAt(s) - now)
export const isDone = (s: Sprint, now = Date.now()) => now >= endsAt(s)

/** 喂一次最新总字数；只累计增加的部分 */
export function feed(s: Sprint, chars: number): Sprint {
  const add = Math.max(0, chars - s.last)
  return add === 0 && chars === s.last ? s : { ...s, last: chars, typed: s.typed + add }
}

/** 收尾。提前结束时按实际用时算速度 */
export function finish(s: Sprint, now = Date.now(), early = false): SprintResult {
  const elapsed = Math.min(now, endsAt(s)) - s.startedAt
  const actual = Math.max(1, Math.round(elapsed / 60_000))
  return {
    at: now,
    docTitle: s.docTitle,
    planned: s.minutes,
    actual,
    typed: s.typed,
    perMin: Math.round(s.typed / actual),
    early,
  }
}

export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000)
  const m = Math.floor(total / 60)
  const sec = total % 60
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

/** 同样时长里写得最多的一次（不含刚写完的这次时传 exclude） */
export function bestFor(history: SprintResult[], planned: number, exclude?: SprintResult): SprintResult | null {
  let best: SprintResult | null = null
  for (const r of history) {
    if (r === exclude || r.planned !== planned || r.early) continue
    if (!best || r.typed > best.typed) best = r
  }
  return best
}

/** 是不是同时长里的新纪录：提前结束的不算，一个字没写的不算 */
export function isRecord(history: SprintResult[], r: SprintResult): boolean {
  if (r.early || r.typed <= 0) return false
  const prev = bestFor(history, r.planned, r)
  return !prev || r.typed > prev.typed
}

/** 今天已经冲刺了多少次、累计多少字 */
export function todayTotals(history: SprintResult[], now = new Date()): { count: number; typed: number } {
  const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  let count = 0
  let typed = 0
  for (const r of history) {
    if (r.at >= d0 && r.at < d0 + 86_400_000) {
      count += 1
      typed += r.typed
    }
  }
  return { count, typed }
}

export function addToHistory(history: SprintResult[], r: SprintResult): SprintResult[] {
  return [...history, r].slice(-MAX_HISTORY)
}

/* ---------------- 本机存取 ---------------- */

export function loadActive(): Sprint | null {
  try {
    const j = JSON.parse(localStorage.getItem(ACTIVE_KEY) ?? 'null') as Sprint | null
    if (!j || typeof j.docId !== 'string' || typeof j.startedAt !== 'number' || typeof j.minutes !== 'number') return null
    return { docId: j.docId, docTitle: String(j.docTitle ?? ''), startedAt: j.startedAt, minutes: j.minutes, last: Number(j.last) || 0, typed: Number(j.typed) || 0 }
  } catch {
    return null
  }
}

export function saveActive(s: Sprint | null): void {
  try {
    if (s) localStorage.setItem(ACTIVE_KEY, JSON.stringify(s))
    else localStorage.removeItem(ACTIVE_KEY)
  } catch {
    /* 存不下就算了：最多是重开页面后这次冲刺不能接着走 */
  }
}

export function loadHistory(): SprintResult[] {
  try {
    const j = JSON.parse(localStorage.getItem(HIST_KEY) ?? '[]')
    return Array.isArray(j) ? (j as SprintResult[]).filter((r) => r && typeof r.typed === 'number' && typeof r.planned === 'number').slice(-MAX_HISTORY) : []
  } catch {
    return []
  }
}

export function saveHistory(h: SprintResult[]): void {
  try {
    localStorage.setItem(HIST_KEY, JSON.stringify(h.slice(-MAX_HISTORY)))
  } catch {
    /* 存不下就下次 */
  }
}
