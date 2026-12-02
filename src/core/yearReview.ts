/**
 * 年度回顾：把一年的阅读统计汇成几行人话，交给摘录卡片画成图。
 * 纯函数。统计只保留最近 400 天，所以早年份可能不完整 —— 用 `complete` 如实告诉界面。
 */
import { dayKey, fmtDuration, type ReadStats } from './readStats.ts'

export interface YearReview {
  year: number
  secs: number
  activeDays: number
  longestStreak: number
  /** 这一年里读过（有时长）的书 */
  books: number
  /** 这一年里标记读完的书 */
  finished: number
  top: { title: string; secs: number }[]
  /** 最爱读书的整点（0–23）；没数据是 null */
  peakHour: number | null
  /** 这一年的数据是否完整（1 月 1 日还在保留期内） */
  complete: boolean
}

const KEEP_DAYS = 400
const pad = (n: number) => String(n).padStart(2, '0')

export function yearReview(stats: ReadStats, year: number, now: number): YearReview {
  const prefix = `${year}-`
  const keys = Object.keys(stats.days)
    .filter((k) => k.startsWith(prefix) && stats.days[k].secs > 0)
    .sort()
  let secs = 0
  const byBook: Record<string, number> = {}
  const hours = new Array<number>(24).fill(0)
  for (const k of keys) {
    const d = stats.days[k]
    secs += d.secs
    for (const [id, s] of Object.entries(d.docs ?? {})) byBook[id] = (byBook[id] ?? 0) + s
    d.hours?.forEach((s, h) => (hours[h] += s))
  }
  // 最长连续：相邻两天的日期差恰好 1 天
  let longest = 0
  let run = 0
  let prev = NaN
  for (const k of keys) {
    const t = Date.parse(`${k}T12:00:00Z`)
    run = t - prev === 86_400_000 ? run + 1 : 1
    prev = t
    longest = Math.max(longest, run)
  }
  const top = Object.entries(byBook)
    .map(([id, s]) => ({ title: stats.books[id]?.title ?? '（已删除的书）', secs: s }))
    .sort((a, b) => b.secs - a.secs)
    .slice(0, 3)
  const finished = Object.values(stats.books).filter((b) => b.done && dayKey(b.done).startsWith(prefix)).length
  const peak = Math.max(...hours)
  const jan1 = Date.parse(`${year}-01-01T00:00:00`)
  return {
    year,
    secs,
    activeDays: keys.length,
    longestStreak: longest,
    books: Object.keys(byBook).length,
    finished,
    top,
    peakHour: peak > 0 ? hours.indexOf(peak) : null,
    complete: now - jan1 <= KEEP_DAYS * 86_400_000,
  }
}

/** 卡片上的文字：quote 是一句话总结，note 是几行细节 */
export function reviewText(r: YearReview): { quote: string; note: string } {
  if (!r.secs) return { quote: `${r.year} 年还没有阅读记录`, note: '读一会儿，这里就会有你的年度回顾。' }
  const L: string[] = []
  L.push(`读了 ${r.books} 本书，读完 ${r.finished} 本`)
  L.push(`${r.activeDays} 天有阅读，最长连续 ${r.longestStreak} 天`)
  if (r.peakHour !== null) L.push(`最常在 ${pad(r.peakHour)}:00 前后读书`)
  if (r.top.length) L.push('', '读得最多的书：', ...r.top.map((t, i) => `${i + 1}. 《${t.title}》 ${fmtDuration(t.secs)}`))
  if (!r.complete) L.push('', '（统计只保留最近 400 天，这一年的数据可能不完整）')
  return { quote: `${r.year} 年，我读了 ${fmtDuration(r.secs)}`, note: L.join('\n') }
}
