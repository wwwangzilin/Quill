// 人物关系图：建图、称呼合并、关系标签解析与贴图、布局
import {
  buildGraph, resolver, buildRelPrompt, parseRelations, applyLabels, layout, relKey, MAX_NODES,
} from './src/core/relations.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const N = (...cs) => ({ s: '概括', c: cs.map(([n, d]) => ({ n, d: d ?? '' })) })

const notes = [
  N(['李明', '拜师'], ['王老', '收徒']),
  N(['李明', '练剑'], ['王老']),
  N(['李明'], ['赵四', '挑衅']),
  N(['赵四', '被打败'], ['李明']),
  N(['老王', '远行']), // 「老王」「王老」不是子串关系，保持两个人
]
const g = buildGraph(notes)
eq('人物按出场章数排序', g.nodes.map((n) => n.name), ['李明', '王老', '赵四', '老王'])
eq('李明出场 4 章', g.nodes[0].count, 4)
eq('描述取最近一次有描述的', g.nodes[0].desc, '练剑')
eq('李明-王老 共现 2 章', g.edges.find((e) => e.a === '李明' && e.b === '王老').weight, 2)
eq('李明-赵四 共现 2 章', g.edges.find((e) => e.a === '李明' && e.b === '赵四').weight, 2)
eq('王老-赵四 没同章', g.edges.some((e) => e.a === '王老' && e.b === '赵四'), false)

// 称呼合并
const g2 = buildGraph([N(['张三丰']), N(['张三']), N(['张三丰'], ['张三'])])
eq('同章出现的不合并', g2.nodes.length, 2)
const g3 = buildGraph([N(['张三丰', '武当创始人']), N(['丰'] ), N(['张三', '练拳']), N(['张三丰', '闭关'])])
eq('从不同章的子串称呼合并', g3.nodes.map((n) => n.name).sort(), ['丰', '张三丰'].sort())
eq('别称记录', g3.nodes.find((n) => n.name === '张三丰').aliases, ['张三'])
eq('合并后出场章数相加', g3.nodes.find((n) => n.name === '张三丰').count, 3)
eq('单字名不参与合并', buildGraph([N(['丰']), N(['张三丰'])]).nodes.length, 2)

// 人数上限
const many = buildGraph([N(...Array.from({ length: 30 }, (_, i) => ['人物' + String.fromCharCode(0x4e00 + i * 7)]))])
eq('最多画这么多人', many.nodes.length, MAX_NODES)
eq('空笔记', buildGraph([]), { nodes: [], edges: [] })

// 解析
eq('正常', parseRelations('{"r":[{"a":"李明","b":"王老","l":"师徒"}]}'), [{ a: '李明', b: '王老', l: '师徒' }])
eq('围栏', parseRelations('```json\n{"r":[{"a":"甲","b":"乙","l":"仇敌"}]}\n```'), [{ a: '甲', b: '乙', l: '仇敌' }])
eq('坏 JSON', parseRelations('不知道'), [])
eq('缺字段丢弃', parseRelations('{"r":[{"a":"甲","l":"x"},{"a":"甲","b":"乙","l":""}]}'), [])
eq('关系词限长', parseRelations('{"r":[{"a":"甲","b":"乙","l":"非常非常长的关系"}]}')[0].l.length, 6)

// 贴图
const find = resolver(g)
eq('resolver 规范名', find(' 李 明 '), '李明')
eq('resolver 未知', find('路人'), null)
const g4 = applyLabels(g, [
  { a: '李明', b: '王老', l: '师徒' },
  { a: '王老', b: '李明', l: '重复应忽略' },
  { a: '李明', b: '李明', l: '自己' },
  { a: '李明', b: '路人甲', l: '未知' },
  { a: '赵四', b: '王老', l: '旧识' },
])
eq('贴到已有边', g4.edges.find((e) => e.a === '李明' && e.b === '王老').label, '师徒')
eq('同一对只留第一条', g4.edges.filter((e) => [e.a, e.b].sort().join() === ['李明', '王老'].sort().join()).length, 1)
eq('未共现但被标注：新增边权 0', g4.edges.find((e) => e.label === '旧识').weight, 0)
eq('丢掉自环和未知名', g4.edges.filter((e) => ['自己', '未知'].includes(e.label)).length, 0)
eq('原图未被改', g.edges.every((e) => e.label === ''), true)

// 提示词不含图外的人
const p = buildRelPrompt(g, ['a', 'b'])
eq('提示词含人物', p.prompt.includes('李明') && p.prompt.includes('王老'), true)

// 布局
const pos = layout(g4)
eq('每人都有位置', pos.size, g4.nodes.length)
let inBox = true
let minD = 9
const ps = [...pos.values()]
for (const q of ps) if (!(q.x >= 0.059 && q.x <= 0.941 && q.y >= 0.059 && q.y <= 0.941 && Number.isFinite(q.x + q.y))) inBox = false
for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) minD = Math.min(minD, Math.hypot(ps[i].x - ps[j].x, ps[i].y - ps[j].y))
eq('都在画布内且是有限数', inBox, true)
eq('没有两个人叠在一起', minD > 0.05, true)
eq('布局确定性', JSON.stringify([...layout(g4)]), JSON.stringify([...pos]))
eq('单人居中', [...layout({ nodes: [g.nodes[0]], edges: [] }).values()], [{ x: 0.5, y: 0.5 }])
eq('空图', layout({ nodes: [], edges: [] }).size, 0)
const many2 = layout(many)
eq('16 人布局有限', [...many2.values()].every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)), true)
eq('relKey 随人物变', relKey(g, 0, 4) !== relKey(many, 0, 4), true)
eq('relKey 稳定', relKey(g, 0, 4), relKey(g, 0, 4))

console.log(`test-relations: ${ok} 项断言通过`)
