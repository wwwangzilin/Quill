// 阅读提醒：该不该弹、弹什么
import { nextReminder, parseTime, lastUnfinished } from './src/core/readRemind.ts'
import { dayKey } from './src/core/readStats.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const at = (h, m) => new Date(2026, 10, 29, h, m).getTime()
const base = { now: at(21, 5), prefs: { on: true, time: '21:00' }, goalMin: 30, secsToday: 600, lastSentDay: null, focused: false, book: '诡秘之主' }

eq('parseTime 正常', [parseTime('21:30'), parseTime('9:05'), parseTime('00:00')], [1290, 545, 0])
eq('parseTime 非法', [parseTime('25:00'), parseTime('21:60'), parseTime('abc'), parseTime('')], [null, null, null, null])

eq('到点且没读够 → 提醒，写明还差多久和书名', nextReminder(base), {
  title: '今天的阅读目标还差一点',
  body: '还差 20 分钟就达成 30 分钟的目标。继续读《诡秘之主》吧。',
})
eq('没有在读的书 → 不写书名', nextReminder({ ...base, book: null })?.body, '还差 20 分钟就达成 30 分钟的目标。翻开一本书吧。')
eq('没到点 → 不提醒', nextReminder({ ...base, now: at(20, 59) }), null)
eq('刚好到点 → 提醒', nextReminder({ ...base, now: at(21, 0) }) !== null, true)
eq('23:59 仍在 21:00 的补发窗口内', nextReminder({ ...base, now: at(23, 59) }) !== null, true)
eq('已达成目标 → 不提醒', nextReminder({ ...base, secsToday: 30 * 60 }), null)
eq('今天已经提醒过 → 不重复', nextReminder({ ...base, lastSentDay: dayKey(base.now) }), null)
eq('昨天提醒过不影响今天', nextReminder({ ...base, lastSentDay: dayKey(base.now - 86_400_000) }) !== null, true)
eq('窗口在前台（人就在软件里）→ 不提醒', nextReminder({ ...base, focused: true }), null)
eq('开关关着 → 不提醒', nextReminder({ ...base, prefs: { on: false, time: '21:00' } }), null)
eq('时间格式坏了 → 不提醒', nextReminder({ ...base, prefs: { on: true, time: 'xx' } }), null)

// 没设目标：读过 5 分钟就不打扰，没读才提醒
eq('没设目标 + 没读 → 提醒', nextReminder({ ...base, goalMin: 0, secsToday: 0 }), { title: '今天还没读书', body: '继续读《诡秘之主》吧。' })
eq('没设目标 + 已读够 5 分钟 → 不提醒', nextReminder({ ...base, goalMin: 0, secsToday: 300 }), null)

// 补发窗口：19:00 的提醒，22:00 开机仍补一次，22:00 整刚好过窗口（180 分钟）
const late = { ...base, prefs: { on: true, time: '19:00' } }
eq('窗口内补发', nextReminder({ ...late, now: at(21, 59) }) !== null, true)
eq('窗口外不补', nextReminder({ ...late, now: at(22, 0) }), null)

// 最近在读且没读完的书
const stats = { v: 1, days: {}, books: {
  a: { title: '旧书', secs: 1, first: 1, last: 100 },
  b: { title: '新书', secs: 1, first: 1, last: 200 },
  c: { title: '读完了', secs: 1, first: 1, last: 300, done: 300 },
} }
eq('跳过读完的，取最近在读的', lastUnfinished(stats), '新书')
eq('没有书 → null', lastUnfinished({ v: 1, days: {}, books: {} }), null)

console.log(`test-remind: ${ok} 项断言通过`)
