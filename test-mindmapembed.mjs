// 嵌入式导图的数据层：源文本 ⇄ 树，以及改名 / 加节点 / 删除 / 拖动 / 排序 / 缩进。
import assert from 'node:assert/strict'
import {
  DEFAULT_SOURCE, addChildNode, addSiblingNode, findById, indentNode, moveInto, moveNear,
  outdentNode, parseEmbed, removeNode, renameNode, serializeEmbed, shiftNode,
} from './src/core/mindmapEmbed.ts'
import { computeMap, pruneFolded } from './src/core/mindmap.ts'
import { mindmapInfo, parseMindmapInfo } from './src/core/mindmapEmbed.ts'
import { markdownToDoc } from './src/core/md-parse.ts'
import { docToMarkdown } from './src/core/markdown.ts'

let n = 0
const t = (name, fn) => { try { fn(); n += 1 } catch (e) { console.error(`✗ ${name}\n${e.message}`); process.exitCode = 1 } }
/** 树 → 缩进文本，方便断言 */
const show = (root) => serializeEmbed(root)
const idOf = (root, text) => { let hit; const w = (x) => { if (x.raw === text && !hit) hit = x.id; x.children.forEach(w) }; w(root); return hit }

const SRC = '- 计划\n  - 调研\n    - 竞品\n    - 用户\n  - 开发\n  - 上线'

t('解析：单个顶层项就是根；path / kind 标好', () => {
  const r = parseEmbed(SRC)
  assert.equal(r.raw, '计划')
  assert.deepEqual(r.children.map((c) => c.raw), ['调研', '开发', '上线'])
  assert.deepEqual(r.children[0].children.map((c) => c.path), [[0, 0], [0, 1]])
  assert.equal(r.kind, 'heading')
  assert.equal(r.children[1].kind, 'item')
})

t('往返：序列化后和（规整过的）源文本一致', () => {
  assert.equal(serializeEmbed(parseEmbed(SRC)), SRC)
  assert.equal(serializeEmbed(parseEmbed(DEFAULT_SOURCE)), DEFAULT_SOURCE)
})

t('解析宽容：4 空格 / 制表符 / 序号 / * 号 / 空行', () => {
  const r = parseEmbed('* 根\n\n    * 甲\n\t\t* 乙\n1. 丙')
  // 4 空格的 甲 是根的子项；制表符×2=4 空格的 乙 与 甲 同深，也是根的子项；顶层第二项 丙 → 包一个根
  assert.equal(r.raw, '导图')
  assert.equal(r.children.length, 2)
  assert.deepEqual(r.children[0].children.map((c) => c.raw), ['甲', '乙'])
  assert.equal(r.children[1].raw, '丙')
})

t('解析：多个顶层项包「导图」根；空源给「中心主题」；非列表行也当节点', () => {
  assert.equal(parseEmbed('- a\n- b').raw, '导图')
  assert.equal(parseEmbed('').raw, '中心主题')
  assert.equal(parseEmbed('只是一句话').raw, '只是一句话')
  // 跳级缩进：挂到最近的上一级
  const r = parseEmbed('- a\n      - b')
  assert.equal(r.children[0].raw, 'b')
})

t('空文字：显示占位，序列化写成「-」，再解析仍是空', () => {
  const r = parseEmbed('- 根\n  -\n  - x')
  assert.deepEqual(r.children.map((c) => c.text), ['(空)', 'x'])
  assert.equal(serializeEmbed(r), '- 根\n  -\n  - x')
})

t('节点文字里的换行压成空格；以序号 / 符号开头的文字不被误吃', () => {
  let r = renameNode(parseEmbed('- 根\n  - a'), parseEmbed('- 根\n  - a').children[0].id, '第一行\n第二行')
  assert.equal(r, null) // id 来自另一棵树 → 找不到
  const base = parseEmbed('- 根\n  - a')
  r = renameNode(base, base.children[0].id, '第一行\n第二行')
  assert.equal(r.children[0].raw, '第一行 第二行')
  const r2 = parseEmbed('- 根\n  - 1. 目标\n  - - 破折号开头')
  assert.deepEqual(r2.children.map((c) => c.raw), ['1. 目标', '- 破折号开头'])
  assert.equal(serializeEmbed(r2), '- 根\n  - 1. 目标\n  - - 破折号开头')
})

t('改名：只改那个节点，原树不动，id 保持', () => {
  const r = parseEmbed(SRC)
  const id = idOf(r, '开发')
  const r2 = renameNode(r, id, '研发')
  assert.equal(show(r), SRC)
  assert.equal(show(r2), SRC.replace('开发', '研发'))
  assert.equal(findById(r2, id).node.raw, '研发')
  assert.equal(renameNode(r, 'nope', 'x'), null)
})

t('加子节点 / 加同级：位置、新 id、根不能加同级', () => {
  const r = parseEmbed(SRC)
  const a = addChildNode(r, idOf(r, '开发'))
  assert.equal(show(a.root), SRC.replace('  - 开发', '  - 开发\n    -'))
  assert.equal(findById(a.root, a.newId).node.text, '(空)')
  const b = addSiblingNode(r, idOf(r, '调研'))
  assert.deepEqual(b.root.children.map((c) => c.raw), ['调研', '', '开发', '上线'])
  assert.equal(addSiblingNode(r, r.id), null)
})

t('删除：连子树；根不给删', () => {
  const r = parseEmbed(SRC)
  assert.equal(show(removeNode(r, idOf(r, '调研'))), '- 计划\n  - 开发\n  - 上线')
  assert.equal(removeNode(r, r.id), null)
})

t('拖到某节点下面（成为最后一个子节点）：目标在源之后的兄弟也不会挂错', () => {
  const r = parseEmbed(SRC)
  // 把「调研」（带子树）拖到「开发」下面 —— 开发排在调研后面，旧的下标法会错位
  assert.equal(show(moveInto(r, idOf(r, '调研'), idOf(r, '开发'))), '- 计划\n  - 开发\n    - 调研\n      - 竞品\n      - 用户\n  - 上线')
  // 拖到前面的兄弟下面
  assert.equal(show(moveInto(r, idOf(r, '上线'), idOf(r, '调研'))), '- 计划\n  - 调研\n    - 竞品\n    - 用户\n    - 上线\n  - 开发')
})

t('拖动的禁区：自己 / 自己的子孙 / 根', () => {
  const r = parseEmbed(SRC)
  assert.equal(moveInto(r, idOf(r, '调研'), idOf(r, '调研')), null)
  assert.equal(moveInto(r, idOf(r, '调研'), idOf(r, '竞品')), null)
  assert.equal(moveInto(r, r.id, idOf(r, '开发')), null)
  assert.equal(moveNear(r, idOf(r, '调研'), idOf(r, '竞品'), 'after'), null)
})

t('排序：拖到某节点的前面 / 后面（可跨父级）', () => {
  const r = parseEmbed(SRC)
  assert.equal(show(moveNear(r, idOf(r, '上线'), idOf(r, '调研'), 'before')), '- 计划\n  - 上线\n  - 调研\n    - 竞品\n    - 用户\n  - 开发')
  assert.equal(show(moveNear(r, idOf(r, '调研'), idOf(r, '上线'), 'after')), '- 计划\n  - 开发\n  - 上线\n  - 调研\n    - 竞品\n    - 用户')
  // 跨父级：把「开发」放到「竞品」前面
  assert.equal(show(moveNear(r, idOf(r, '开发'), idOf(r, '竞品'), 'before')), '- 计划\n  - 调研\n    - 开发\n    - 竞品\n    - 用户\n  - 上线')
  assert.equal(moveNear(r, idOf(r, '开发'), r.id, 'after'), null) // 根没有兄弟
})

t('上移 / 下移一格；到头返回 null', () => {
  const r = parseEmbed(SRC)
  assert.deepEqual(shiftNode(r, idOf(r, '开发'), -1).children.map((c) => c.raw), ['开发', '调研', '上线'])
  assert.deepEqual(shiftNode(r, idOf(r, '开发'), 1).children.map((c) => c.raw), ['调研', '上线', '开发'])
  assert.equal(shiftNode(r, idOf(r, '调研'), -1), null)
  assert.equal(shiftNode(r, idOf(r, '上线'), 1), null)
  assert.equal(shiftNode(r, r.id, 1), null)
})

t('缩进 / 减少缩进', () => {
  const r = parseEmbed(SRC)
  assert.equal(show(indentNode(r, idOf(r, '开发'))), '- 计划\n  - 调研\n    - 竞品\n    - 用户\n    - 开发\n  - 上线')
  assert.equal(indentNode(r, idOf(r, '调研')), null) // 没有前一个兄弟
  assert.equal(show(outdentNode(r, idOf(r, '用户'))), '- 计划\n  - 调研\n    - 竞品\n  - 用户\n  - 开发\n  - 上线')
  assert.equal(outdentNode(r, idOf(r, '调研')), null) // 父级是根
})

t('编辑不改变 id：折叠 / 选中按 id 记，排序后仍然对得上', () => {
  const r = parseEmbed(SRC)
  const id = idOf(r, '调研')
  const r2 = shiftNode(r, id, 1)
  assert.equal(findById(r2, id).node.raw, '调研')
  assert.equal(findById(r2, id).index, 1)
  const folded = pruneFolded(r2, new Set([id]))
  assert.equal(folded.children[1].hidden, 2)
  assert.equal(folded.children[1].children.length, 0)
})

t('能直接喂给布局引擎：六种布局都算得出，节点数一致', () => {
  const r = parseEmbed(SRC)
  for (const layout of ['logic', 'logicLeft', 'mind', 'org', 'outline', 'fishbone']) {
    const m = computeMap(r, layout)
    assert.equal(m.nodes.length, 6, layout)
    assert.ok(m.bounds.maxX > m.bounds.minX, layout)
  }
})

t('围栏信息串：mindmap / mindmap 布局；别的语言不是导图', () => {
  assert.deepEqual(parseMindmapInfo('mindmap'), { layout: 'logic' })
  assert.deepEqual(parseMindmapInfo('MindMap org'), { layout: 'org' })
  assert.deepEqual(parseMindmapInfo('mindmap 乱写'), { layout: 'logic' })
  assert.equal(parseMindmapInfo('js'), null)
  assert.equal(parseMindmapInfo(''), null)
  assert.equal(parseMindmapInfo('mindmaps'), null)
  assert.equal(mindmapInfo('logic'), 'mindmap')
  assert.equal(mindmapInfo('fishbone'), 'mindmap fishbone')
  assert.equal(mindmapInfo('随便'), 'mindmap')
})

t('Markdown 往返：```mindmap 围栏 ⇄ 导图块，原样写回；前后内容不受影响', () => {
  const md = '# 标题\n\n前面一段。\n\n```mindmap org\n- 根\n  - 甲\n    - 乙\n```\n\n后面一段。\n'
  const doc = markdownToDoc(md)
  const blk = doc.content.find((b) => b.type === 'mindmapBlock')
  assert.ok(blk, '解析出导图块')
  assert.deepEqual(blk.attrs, { source: '- 根\n  - 甲\n    - 乙', layout: 'org' })
  assert.equal(docToMarkdown(doc).trim(), md.trim())
  // 默认布局不写布局名
  const md2 = '```mindmap\n- a\n```'
  assert.equal(docToMarkdown(markdownToDoc(md2)).trim(), md2)
})

t('Markdown：普通代码块不受影响；源里带 ``` 时外层围栏自动加长', () => {
  const md = '```js\nlet a = 1\n```'
  assert.equal(docToMarkdown(markdownToDoc(md)).trim(), md)
  assert.equal(markdownToDoc(md).content[0].type, 'codeBlock')
  const doc = { type: 'doc', content: [{ type: 'mindmapBlock', attrs: { source: '- 带 ``` 的节点', layout: 'logic' } }] }
  const out = docToMarkdown(doc)
  assert.ok(out.startsWith('````mindmap\n') && out.trimEnd().endsWith('\n````'), out)
  assert.deepEqual(markdownToDoc(out).content[0].attrs.source, '- 带 ``` 的节点')
})

t('Markdown：空导图块也能往返', () => {
  const doc = markdownToDoc('```mindmap\n```')
  assert.equal(doc.content[0].type, 'mindmapBlock')
  assert.equal(doc.content[0].attrs.source, '')
  assert.equal(docToMarkdown(doc).trim(), '```mindmap\n\n```')
})

console.log(`test-mindmapembed: ${n} 组断言通过`)
