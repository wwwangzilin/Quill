// 思维导图：大纲提取（段落不进导图、小说按章名）、三种排版的连线几何、OPML / Markdown 导出
import { extractOutline, computeMap } from './src/core/mindmap.ts'
import { toOpml, toMarkdownOutline, xmlEscape } from './src/core/mindmapExport.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
function truthy(name, v, detail = '') {
  if (!v) {
    console.error(`✗ ${name} ${detail}`)
    process.exit(1)
  }
  ok++
}

const t = (s) => ({ type: 'text', text: s })
const p = (s) => ({ type: 'paragraph', content: s ? [t(s)] : [] })
const h = (l, s) => ({ type: 'heading', attrs: { level: l }, content: [t(s)] })
const li = (s, sub = []) => ({ type: 'listItem', content: [p(s), ...sub] })
const ul = (...items) => ({ type: 'bulletList', content: items })
const doc = (...c) => ({ type: 'doc', content: c })
/** 大纲树压成「缩进文字 [path]」，断言起来一眼看得懂 */
const flat = (n, d = 0) => [`${'  '.repeat(d)}${n.text}${n.path.length ? ` [${n.path.join(',')}]` : ''}`, ...n.children.flatMap((c) => flat(c, d + 1))]

/* ---------------- 大纲提取：段落不再各自成节点 ---------------- */

eq('纯段落文章：只剩根节点', flat(extractOutline(doc(...Array.from({ length: 30 }, (_, i) => p(`第${i}段正文，写了点想法。`))), '文')), ['文'])

eq(
  '标题 + 说明段落：段落不进导图，列表层级保留，path 指回原位置',
  flat(extractOutline(doc(h(1, '计划'), p('一小段说明'), h(2, '阶段一'), p('做点事'), ul(li('调研', [ul(li('竞品'))]), li('设计')), h(2, '阶段二')), '文')),
  ['文', '  计划 [0]', '    阶段一 [2]', '      调研 [4,0]', '        竞品 [4,0,1,0]', '      设计 [4,1]', '    阶段二 [5]'],
)

eq('只有列表', flat(extractOutline(doc(ul(li('买菜'), li('做饭', [ul(li('切菜'))]))), '文')), ['文', '  买菜 [0,0]', '  做饭 [0,1]', '    切菜 [0,1,1,0]'])

eq('标题级别跳着写（1 → 3 → 2）仍按栈嵌套', flat(extractOutline(doc(h(1, 'A'), h(3, 'B'), h(2, 'C')), '文')), ['文', '  A [0]', '    B [1]', '    C [2]'])

/* ---------------- 纯文本小说：按章名排一排 ---------------- */

eq(
  '章名独占一段：成节点，path 指向那一段',
  flat(extractOutline(doc(p('楔子'), p('很久以前……'), p('第一章 开端'), p('正文'), p('第二章 回乡'), p('正文')), '书')),
  ['书', '  楔子 [0]', '  第一章 开端 [2]', '  第二章 回乡 [4]'],
)
eq(
  '章名和正文挤在同一块（软换行）：不收，免得点节点连带整块、改名覆盖正文',
  flat(extractOutline(doc(p('第一章 开端\n正文\n第二章 回乡\n作者：某某'), p('正文')), '书')),
  ['书'],
)
eq('没有内容 / undefined 不崩', [flat(extractOutline(doc(), '空')), flat(extractOutline(undefined, ''))], [['空'], ['未命名']])

/* ---------------- 排版：连线端点必须贴在节点边缘 ---------------- */

const mk = (id, text, children = []) => ({ id, text, children, path: [] })
const tree = mk('root', '根', [
  mk('a', '分支一', [mk('a1', '子节点一A', [mk('a1x', '孙节点', [mk('a1y', '曾孙')])]), mk('a2', '子节点一B')]),
  mk('b', '分支二', [mk('b1', '子节点二A')]),
  mk('c', '分支三', [mk('c1', '子节点三A')]),
  mk('d', '分支四'),
  mk('e', '分支五', [mk('e1', '很长很长很长很长很长很长很长的标题')]),
])
const ends = (d) => {
  const n = d.match(/-?\d+(\.\d+)?/g).map(Number)
  return { sx: n[0], sy: n[1], tx: n[n.length - 2], ty: n[n.length - 1] }
}
for (const layout of ['logic', 'logicLeft', 'mind']) {
  const r = computeMap(tree, layout)
  let bad = 0
  for (const l of r.links) {
    const e = ends(l.d)
    const right = e.tx > e.sx // 向右延伸：起点在父框右缘、终点在子框左缘；向左反过来
    const hit = (x, y, edge) => r.nodes.some((n) => Math.abs(y - (n.y + n.h / 2)) < 1.5 && Math.abs(x - (edge(n))) < 1.5)
    const okS = hit(e.sx, e.sy, (n) => (right ? n.x + n.w : n.x))
    const okT = hit(e.tx, e.ty, (n) => (right ? n.x : n.x + n.w))
    if (!okS || !okT) bad++
  }
  eq(`${layout}：连线数 = 节点数 - 1`, r.links.length, r.nodes.length - 1)
  eq(`${layout}：连线端点都贴在节点边缘`, bad, 0)
  let overlap = 0
  for (let i = 0; i < r.nodes.length; i++)
    for (let j = i + 1; j < r.nodes.length; j++) {
      const a = r.nodes[i], b = r.nodes[j]
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overlap++
    }
  eq(`${layout}：节点互不重叠`, overlap, 0)
}

/* ---------------- 导出 ---------------- */

const small = mk('root', 'A & B <1>', [mk('x', '带"引号"', [mk('y', '换行\n的字')]), mk('z', '平级')])
const opml = toOpml(small)
truthy('OPML 有声明和 2.0 版本', opml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">'))
truthy('OPML 转义 & < > "', opml.includes('text="A &amp; B &lt;1&gt;"') && opml.includes('text="带&quot;引号&quot;"'), opml)
truthy('OPML 里节点文字的换行被压成空格', opml.includes('text="换行 的字"'), opml)
eq('OPML 标签配对（开 = 闭 + 自闭合）', [(opml.match(/<outline /g) || []).length, (opml.match(/<\/outline>/g) || []).length, (opml.match(/\/>/g) || []).length], [4, 2, 2])
eq('xmlEscape 去掉非法控制字符', xmlEscape('a\u0001b\u000bc'), 'abc')
eq('Markdown 大纲：根作一级标题，其余嵌套列表', toMarkdownOutline(small), '# A & B <1>\n\n- 带"引号"\n  - 换行 的字\n- 平级\n')
eq('Markdown 大纲：空根只有标题', toMarkdownOutline(mk('root', '')), '# 未命名\n\n')

console.log(`test-mindmap: ${ok} 项断言通过`)
