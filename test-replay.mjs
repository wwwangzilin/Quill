// 写作回放：行差异、折叠、帧构建
import { diffLines, diffStats, collapseContext } from './src/core/textDiff.ts'
import { buildFrames, sparkPoints, frameAtX, MAX_REPLAY_CHARS } from './src/core/replay.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const kinds = (ops) => ops.map((o) => o.t).join(',')

// —— 行差异 ——
eq('完全相同 → 全是 eq', kinds(diffLines('a\nb', 'a\nb')), 'eq,eq')
eq('末尾新增一段', kinds(diffLines('第一段\n第二段', '第一段\n第二段\n第三段')), 'eq,eq,add')
eq('中间删掉一段', diffLines('甲\n乙\n丙', '甲\n丙').map((o) => o.t + ':' + (o.s ?? '')), ['eq:甲', 'del:乙', 'eq:丙'])
eq('开头插入', kinds(diffLines('乙\n丙', '甲\n乙\n丙')), 'add,eq,eq')

// 一行改了几个字 → mod，只标变的那截
const m = diffLines('他走进了房间，看见桌上有一封信。', '他走进了房间，看见桌上有两封信。')
eq('改几个字 → 一个 mod', kinds(m), 'mod')
eq('mod 只标变的部分', [m[0].pre, m[0].del, m[0].add, m[0].post], ['他走进了房间，看见桌上有', '一', '两', '封信。'])
// 整行重写 → 不算 mod，是 del + add
eq('整行重写 → del + add', kinds(diffLines('今天天气很好。', '他沉默了很久才开口说话。')), 'del,add')
// 一行拆成两行
eq('一行拆成两行', kinds(diffLines('甲乙丙丁', '甲乙\n丙丁')).includes('add') || kinds(diffLines('甲乙丙丁', '甲乙\n丙丁')).includes('mod'), true)
// 空文本
eq('从空文档写出第一行 → add', kinds(diffLines('', '你好')), 'add')
eq('清空整篇 → 全是 del', kinds(diffLines('甲\n乙', '')), 'del,del')
eq('两边都空 → 没有差异', diffLines('', ''), [])
eq('统计：只数非空白字', diffStats(diffLines('甲\n乙', '甲\n乙\n丙 丁')), { added: 2, removed: 0 })
eq('统计：mod 按变的部分算', diffStats(m), { added: 1, removed: 1 })
eq('统计：删段落', diffStats(diffLines('甲\n乙乙乙', '甲')), { added: 0, removed: 3 })

// 超大输入：退回整段替换而不是卡死
const big1 = Array.from({ length: 3000 }, (_, i) => 'x' + i).join('\n')
const big2 = Array.from({ length: 3000 }, (_, i) => 'y' + i).join('\n')
const t0 = Date.now()
const bigOps = diffLines(big1, big2)
eq('超大且完全不同 → 很快返回', Date.now() - t0 < 2000, true)
eq('超大回退：全是 del/add', bigOps.every((o) => o.t === 'del' || o.t === 'add' || o.t === 'mod'), true)

// —— 折叠 ——
const long = Array.from({ length: 50 }, (_, i) => '行' + i)
const edited = [...long]; edited[25] = '改了的行25'
const col = collapseContext(diffLines(long.join('\n'), edited.join('\n')), 2)
eq('折叠：改动前后各留 2 行，其余折成 skip', kinds(col), 'skip,eq,eq,mod,eq,eq,skip')
eq('折叠：skip 数对得上（共 50 行）', col.filter((o) => o.t === 'skip').reduce((a, o) => a + o.n, 0) + 5, 50)
eq('没有改动 → 整篇折成一个 skip', kinds(collapseContext(diffLines('a\nb\nc', 'a\nb\nc'), 1)), 'skip')

// —— 帧构建 ——
const V = (h, t) => ({ hash: h, short: h, time: t, message: 'm' + h, path: h === 'c3' ? 'b.md' : 'a.md' })
const versions = [V('c4', 400), V('c3', 300), V('c2', 200), V('c1', 100)] // 新→旧
const frames = buildFrames(versions, ['终稿 终稿', '终稿 终稿', '初稿 加了一段', '初稿'])
eq('旧→新排列', frames.map((f) => f.hash), ['c1', 'c2', 'c3'])
eq('连续相同的合并，留最早那一帧（c3 与 c4 相同 → 留 c3）', frames.map((f) => f.text), ['初稿', '初稿 加了一段', '终稿 终稿'])
eq('字数不含空白', frames.map((f) => f.chars), [2, 6, 4])
eq('保留当时的路径', frames[2].path, 'b.md')
eq('那时没有这个文件（null）→ 跳过', buildFrames(versions, [null, '丙', '乙', null]).map((f) => f.hash), ['c2', 'c3'])
eq('不相邻的相同内容不合并（改回去也是一帧）', buildFrames([V('c3', 3), V('c2', 2), V('c1', 1)], ['甲', '乙', '甲']).map((f) => f.text), ['甲', '乙', '甲'])
eq('空历史', buildFrames([], []), [])

// —— 折线图 ——
const pts = sparkPoints([0, 50, 100], 100, 40, 0)
eq('折线：最小在底、最大在顶、横向等距', [pts[0], pts[2]], [{ x: 0, y: 40 }, { x: 100, y: 0 }])
eq('折线：单帧居中不除零', sparkPoints([5], 100, 40)[0].x, 50)
eq('折线：全平不除零', sparkPoints([7, 7], 100, 40, 0).every((p) => Number.isFinite(p.y)), true)
eq('点击横坐标 → 帧下标', [frameAtX(0, 11, 100, 0), frameAtX(50, 11, 100, 0), frameAtX(100, 11, 100, 0), frameAtX(999, 11, 100, 0)], [0, 5, 10, 10])
eq('上限是个正数', MAX_REPLAY_CHARS > 0, true)

console.log(`test-replay: ${ok} 项断言通过`)
