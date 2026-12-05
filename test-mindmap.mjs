// 思维导图：大纲提取（段落不进导图、小说按章名）、三种排版的连线几何、OPML / Markdown 导出
import { editableText, extractOutline, computeMap, pruneFolded, defaultFolded, foldableIds, countNodes, fmtWords, boxWidth } from './src/core/mindmap.ts'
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


/* ---------------- 字数：标题含子节，章节只算正文 ---------------- */

eq('fmtWords', [0, 999, 1234, 12000, 20000, 15500].map(fmtWords), ['0', '999', '1,234', '1.2万', '2万', '1.6万'])
{
  const o = extractOutline(doc(h(1, 'A'), p('一二三'), h(2, 'B'), p('四五'), h(2, 'C'), p('六'), ul(li('xx'))), '文')
  const [A] = o.children
  const [B, C] = A.children
  eq('字数：标题含子节', [A.words, B.words, C.words, o.words], [8, 2, 3, 11])
}
{
  const o = extractOutline(doc(p('第一章 开端'), p('一二三四五'), p('六 七'), p('第二章 回乡'), p('八')), '书')
  eq('章节字数只算正文（去空白、不含章名）', o.children.map((c) => c.words), [7, 1])
}
eq('没有正文的标题不带字数', extractOutline(doc(h(1, 'A'), h(1, 'B')), '文').children.map((c) => c.words), [undefined, undefined])

/* ---------------- 折叠 ---------------- */

const big = mk('root', '根', Array.from({ length: 5 }, (_, i) =>
  mk(`b${i}`, `分支${i}`, Array.from({ length: 5 }, (_, j) =>
    mk(`b${i}-${j}`, `子${i}.${j}`, Array.from({ length: 3 }, (_, k) => mk(`b${i}-${j}-${k}`, `叶${i}.${j}.${k}`)))))))
eq('节点总数', countNodes(big), 1 + 5 + 25 + 75)
eq('小文档不默认折叠', defaultFolded(tree).size, 0)
const df = defaultFolded(big)
eq('大文档默认只展开前两层：第三层起折叠', [df.size, df.has('b0-0'), df.has('b0'), df.has('b0-0-0')], [25, true, false, false])
const pr = pruneFolded(big, df)
eq('剪完剩 根 + 5 + 25 个节点', countNodes(pr), 31)
eq('折叠节点记着藏了几个后代', [pr.children[0].children[0].hidden, pr.children[0].children[0].children.length, pr.children[0].children[0].foldable], [3, 0, true])
eq('展开着的有子节点的标 foldable，根和叶子不标', [pr.foldable, pr.children[0].foldable, pr.children[0].hidden], [undefined, true, undefined])
eq('原树不被改动', countNodes(big), 106)
eq('对叶子折叠无效', countNodes(pruneFolded(big, new Set(['b0-0-0']))), 106)
eq('foldableIds：有子节点的非根节点', foldableIds(big).length, 5 + 25)

/* ---------------- 字数标签 / 折叠标记 不能把布局撑坏 ---------------- */

const withTail = (() => {
  const o = extractOutline(
    doc(h(1, '第一部分'), p('一二三四五六七八九十'.repeat(300)), h(2, '小节一'), p('正文'.repeat(40)), h(2, '小节二'), ul(li('甲', [ul(li('乙'))])), h(1, '第二部分'), p('x'.repeat(12000))),
    '一本书',
  )
  return pruneFolded(o, new Set(['h0']))
})()
for (const layout of ['logic', 'logicLeft', 'mind', 'org', 'outline', 'fishbone']) {
  const r = computeMap(withTail, layout)
  eq(`${layout}（带字数 / 折叠标记）：坐标都是有限数`, r.nodes.every((n) => [n.x, n.y, n.w, n.h].every(Number.isFinite)), true)
  if (layout === 'fishbone') continue
  let overlap = 0
  for (let i = 0; i < r.nodes.length; i++)
    for (let j = i + 1; j < r.nodes.length; j++) {
      const a = r.nodes[i], b = r.nodes[j]
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overlap++
    }
  eq(`${layout}（带字数 / 折叠标记）：节点互不重叠`, overlap, 0)
  if (['logic', 'logicLeft', 'mind'].includes(layout)) {
    let bad = 0
    for (const l of r.links) {
      const e = ends(l.d)
      const right = e.tx > e.sx
      const hit = (x, y, edge) => r.nodes.some((n) => Math.abs(y - (n.y + n.h / 2)) < 1.5 && Math.abs(x - edge(n)) < 1.5)
      if (!hit(e.sx, e.sy, (n) => (right ? n.x + n.w : n.x)) || !hit(e.tx, e.ty, (n) => (right ? n.x : n.x + n.w))) bad++
    }
    eq(`${layout}（带字数 / 折叠标记）：连线端点仍贴在节点边缘`, bad, 0)
  }
}
{
  const r = computeMap(withTail, 'logic')
  eq('框宽 = 文字宽 + 右侧标签宽', r.nodes.every((n) => Math.abs(n.w - (boxWidth(n.text) + n.tw)) < 0.01), true)
  const first = r.nodes.find((n) => n.text === '第一部分')
  eq('折叠节点的标签含字数和折叠个数', [first.folded, first.hidden, first.badge.endsWith('▸4') || first.badge.includes('▸')], [true, 4, true])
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

/* ---------------- 任务列表的勾选标记 / 改名初始值 ---------------- */

{
  const para = (t) => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] })
  const task = (t, checked, sub) => ({
    type: 'taskItem',
    attrs: { checked },
    content: [para(t), ...(sub ? [{ type: 'taskList', content: sub }] : [])],
  })
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '计划' }] },
      {
        type: 'taskList',
        content: [
          task('已完成的父任务', true, [task('没做的子任务', false), task('做完的子任务', true), task('', true)]),
          task('没做的父任务', false, [task('子任务X', false)]),
        ],
      },
      { type: 'bulletList', content: [{ type: 'listItem', content: [para('普通条目')] }, { type: 'listItem', content: [para('')] }] },
    ],
  }
  const root = extractOutline(doc, 'T')
  const plan = root.children[0]
  const [doneP, todoP, plain, blank] = plan.children
  eq('顶层任务带自己的勾选标记', [doneP.text, todoP.text], ['☑ 已完成的父任务', '☐ 没做的父任务'])
  eq('子任务各带各的标记，不继承父项', doneP.children.map((c) => c.text), ['☐ 没做的子任务', '☑ 做完的子任务', '(空)'])
  eq('未完成父项下的子任务', todoP.children[0].text, '☐ 子任务X')
  eq('普通列表项没有标记，空项显示占位', [plain.text, blank.text], ['普通条目', '(空)'])
  eq('改名初始值是原文：不含 ☑ / ☐', editableText(root, doneP.path, '?'), '已完成的父任务')
  eq('改名初始值：子任务也不含标记', editableText(root, doneP.children[0].path, '?'), '没做的子任务')
  eq('改名初始值：空项是空串而不是「(空)」', editableText(root, blank.path, '?'), '')
  eq('改名初始值：标题是原文', editableText(root, plan.path, '?'), '计划')
  eq('找不到节点就退回显示文字', editableText(root, [9, 9], '兜底'), '兜底')
  const empty = extractOutline({ type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [] }] }, 'T')
  eq('空标题：显示占位，原文为空', [empty.children[0].text, empty.children[0].raw], ['(空标题)', ''])
}

console.log(`test-mindmap: ${ok} 项断言通过`)
