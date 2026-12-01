import {
  startSprint, endsAt, remainingMs, isDone, feed, finish, formatClock, bestFor, isRecord, todayTotals, addToHistory, MAX_HISTORY,
} from './src/core/sprint.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const T0 = 1_700_000_000_000
const MIN = 60_000

let s = startSprint('a.md', '第一章', 25, 1000, T0)
eq('结束时刻', endsAt(s), T0 + 25 * MIN)
eq('剩余', remainingMs(s, T0 + 5 * MIN), 20 * MIN)
eq('剩余不为负', remainingMs(s, T0 + 99 * MIN), 0)
eq('没到时间', isDone(s, T0 + 24 * MIN), false)
eq('到点', isDone(s, T0 + 25 * MIN), true)

// 累计新增：删了再写也算
s = feed(s, 1200) // +200
s = feed(s, 700) // 删掉 500，不扣
s = feed(s, 1100) // 再写 400
eq('累计新增', s.typed, 600)
eq('last 跟着走', s.last, 1100)
const same = feed(s, 1100)
eq('字数没变返回同一引用', same === s, true)
eq('只删不写不涨', feed(s, 500).typed, 600)

const r = finish(s, T0 + 25 * MIN)
eq('结果', [r.planned, r.actual, r.typed, r.perMin, r.early], [25, 25, 600, 24, false])
const e = finish(s, T0 + 10 * MIN, true)
eq('提前结束按实际用时算速度', [e.actual, e.perMin, e.early], [10, 60, true])
eq('超时也只算到结束时刻', finish(s, T0 + 60 * MIN).actual, 25)
eq('最少算 1 分钟', finish(s, T0 + 1000, true).actual, 1)

eq('时钟', formatClock(25 * MIN), '25:00')
eq('时钟向上取整', formatClock(59_001), '01:00')
eq('时钟 0', formatClock(0), '00:00')
eq('时钟 9 秒', formatClock(9_000), '00:09')

// 纪录
const R = (typed, planned = 25, early = false, at = T0) => ({ at, docTitle: 'x', planned, actual: planned, typed, perMin: 0, early })
const hist = [R(500), R(800), R(900, 15), R(2000, 25, true)]
eq('同时长最佳（不含提前结束）', bestFor(hist, 25).typed, 800)
eq('别的时长不混', bestFor(hist, 15).typed, 900)
eq('没有记录', bestFor(hist, 45), null)
const fresh = R(1000)
eq('新纪录', isRecord([...hist, fresh], fresh), true)
const weak = R(300)
eq('没破纪录', isRecord([...hist, weak], weak), false)
eq('提前结束不算纪录', isRecord([R(1)], R(5000, 25, true)), false)
const zero = R(0)
eq('零字不算纪录', isRecord([zero], zero), false)
const first = R(10)
eq('第一次有字就是纪录', isRecord([first], first), true)

// 今日汇总（本地时区的「今天」）
const now = new Date(2026, 11, 2, 15, 0, 0)
const today = (h) => new Date(2026, 11, 2, h).getTime()
const yest = new Date(2026, 11, 1, 23).getTime()
eq('今日汇总', todayTotals([R(100, 25, false, today(9)), R(200, 25, false, today(14)), R(999, 25, false, yest)], now), { count: 2, typed: 300 })

let h = []
for (let i = 0; i < MAX_HISTORY + 5; i++) h = addToHistory(h, R(i))
eq('历史有上限', h.length, MAX_HISTORY)
eq('留的是最新的', h[h.length - 1].typed, MAX_HISTORY + 4)
console.log(`test-sprint: ${ok} 项断言通过`)
