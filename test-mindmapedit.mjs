// 导图编辑操作（改名 / 加子节点 / 删除 / 拖动）：用真实的 tiptap schema 无头跑 ProseMirror 事务，
// 每一步都校验文档合法（doc.check()），并用 extractOutline 看「导图上看到的结构」。
import assert from 'node:assert/strict'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { EditorState } from '@tiptap/pm/state'
import { Node } from '@tiptap/pm/model'
import { addChild, deleteNode, isUnder, locate, moveNode, pathAfterRemoval, renameNode } from './src/core/mindmapEdit.ts'
import { extractOutline } from './src/core/mindmap.ts'

const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true })])
const P = (t) => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : undefined })
const H = (t, l = 1) => ({ type: 'heading', attrs: { level: l }, content: t ? [{ type: 'text', text: t }] : undefined })
const LI = (t, sub) => ({ type: 'listItem', content: [P(t), ...(sub ? [{ type: 'bulletList', content: sub }] : [])] })
const TI = (t, c, sub) => ({ type: 'taskItem', attrs: { checked: c }, content: [P(t), ...(sub ? [{ type: 'taskList', content: sub }] : [])] })
const UL = (...i) => ({ type: 'bulletList', content: i })
const TL = (...i) => ({ type: 'taskList', content: i })
const D = (...c) => ({ type: 'doc', content: c })

function mk(json) {
  let st = EditorState.create({ doc: Node.fromJSON(schema, json), schema })
  return { schema, get state() { return st }, view: { dispatch(tr) { st = st.apply(tr) } } }
}
/** 导图上看到的结构：缩进文本，一行一个节点 */
function tree(ed) {
  const out = []
  const walk = (n, d) => { if (d > 0) out.push('  '.repeat(d - 1) + n.text); n.children.forEach((c) => walk(c, d + 1)) }
  walk(extractOutline(ed.state.doc.toJSON(), 'T'), 0)
  return out.join('\n')
}
const valid = (ed) => { ed.state.doc.check() }

let n = 0
const t = (name, fn) => { try { fn(); n += 1 } catch (e) { console.error(`✗ ${name}\n${e.message}`); process.exitCode = 1 } }

const base = () => mk(D(H('甲'), UL(LI('a'), LI('b', [LI('b1')]), LI('c')), H('乙'), P('正文')))

t('locate：返回真实位置（nodeAt 取到的就是这个节点）', () => {
  const doc = base().state.doc
  for (const path of [[0], [1], [1, 0], [1, 1], [1, 1, 1, 0], [2], [3]]) {
    const f = locate(doc, path)
    assert.equal(doc.nodeAt(f.pos), f.node, JSON.stringify(path))
  }
  assert.equal(locate(doc, [9]), null)
})

t('isUnder / pathAfterRemoval', () => {
  assert.equal(isUnder([1, 0, 2], [1, 0]), true)
  assert.equal(isUnder([1, 0], [1, 0]), false)
  assert.deepEqual(pathAfterRemoval([1, 2], [1, 0]), [1, 1])      // 后面的兄弟 -1
  assert.deepEqual(pathAfterRemoval([1, 2, 0], [1, 0]), [1, 1, 0]) // 后代也跟着
  assert.deepEqual(pathAfterRemoval([1, 0], [1, 2]), [1, 0])      // 前面的不变
  assert.deepEqual(pathAfterRemoval([2], [0]), [1])               // 顶层
  assert.deepEqual(pathAfterRemoval([0, 5], [1, 0]), [0, 5])      // 别的父级不变
})

t('改名：标题 / 列表项 / 带子项的列表项，子项不动', () => {
  let e = base(); assert.equal(renameNode(e, [0], '甲改'), true); valid(e)
  assert.equal(tree(e), '甲改\n  a\n  b\n    b1\n  c\n乙')
  e = base(); assert.equal(renameNode(e, [1, 1], 'B改'), true); valid(e)
  assert.equal(tree(e), '甲\n  a\n  B改\n    b1\n  c\n乙')
  e = base(); assert.equal(renameNode(e, [1, 1, 1, 0], '子改'), true); valid(e)
  assert.equal(tree(e), '甲\n  a\n  b\n    子改\n  c\n乙')
})

t('改名：任务项；空白文字不给清空一个本来就空的节点', () => {
  let e = mk(D(TL(TI('任务', false)))); assert.equal(renameNode(e, [0, 0], '新任务'), true); valid(e)
  assert.equal(tree(e), '☐ 新任务')
  e = mk(D(H('甲'), UL(LI('')))); assert.equal(renameNode(e, [1, 0], '   '), false)
})

t('删除：列表项（中间 / 第一个）', () => {
  let e = base(); assert.equal(deleteNode(e, [1, 1]), true); valid(e)
  assert.equal(tree(e), '甲\n  a\n  c\n乙')
  e = base(); assert.equal(deleteNode(e, [1, 0]), true); valid(e)
  assert.equal(tree(e), '甲\n  b\n    b1\n  c\n乙')
})

t('删除：标题只删标题本身，后面的段落不会被并进标题', () => {
  let e = base(); assert.equal(deleteNode(e, [2]), true); valid(e)
  assert.equal(tree(e), '甲\n  a\n  b\n    b1\n  c')
  assert.equal(e.state.doc.child(2).type.name, 'paragraph')
  e = base(); assert.equal(deleteNode(e, [0]), true); valid(e)
  assert.equal(tree(e), 'a\nb\n  b1\nc\n乙') // 标题没了，它下面的列表项上提一级
})

t('删除：列表里唯一的一项，连列表一起删，不留空条目', () => {
  const e = mk(D(H('甲'), UL(LI('父', [LI('唯一子')])))); assert.equal(deleteNode(e, [1, 0, 1, 0]), true); valid(e)
  assert.equal(tree(e), '甲\n  父')
  const e2 = mk(D(H('甲'), UL(LI('唯一')), P('尾'))); assert.equal(deleteNode(e2, [1, 0]), true); valid(e2)
  assert.equal(tree(e2), '甲')
  assert.equal(e2.state.doc.childCount, 2)
})

t('删除：根（空 path）不给删；越界返回 false', () => {
  const e = base(); assert.equal(deleteNode(e, []), false); assert.equal(deleteNode(e, [9, 9]), false)
})

t('加子节点：列表项（无子项 / 已有子项）', () => {
  let e = base(); let p = addChild(e, [1, 0]); valid(e)
  assert.deepEqual(p, [1, 0, 1, 0])
  assert.equal(tree(e), '甲\n  a\n    (空)\n  b\n    b1\n  c\n乙')
  e = base(); p = addChild(e, [1, 1]); valid(e)
  assert.deepEqual(p, [1, 1, 1, 1])
  assert.equal(tree(e), '甲\n  a\n  b\n    b1\n    (空)\n  c\n乙')
  assert.equal(locate(e.state.doc, p).node.type.name, 'listItem')
})

t('加子节点：标题 → 紧跟在它后面成为第一个子项，且文档合法', () => {
  const e = base(); const p = addChild(e, [0]); valid(e)
  assert.deepEqual(p, [1, 0])
  assert.equal(tree(e), '甲\n  (空)\n  a\n  b\n    b1\n  c\n乙')
  assert.equal(e.state.doc.child(0).type.name, 'heading')
  assert.equal(e.state.doc.child(0).textContent, '甲')
})

t('加子节点：任务项（无子任务 / 已有子任务 / 普通项里的任务子列表）', () => {
  let e = mk(D(H('计划'), TL(TI('A', false), TI('B', true))))
  let p = addChild(e, [1, 0]); valid(e)
  assert.deepEqual(p, [1, 0, 1, 0])
  assert.equal(locate(e.state.doc, p).node.type.name, 'taskItem')
  assert.equal(tree(e), '计划\n  ☐ A\n    (空)\n  ☑ B')
  e = mk(D(TL(TI('A', false, [TI('子1', false)]))))
  p = addChild(e, [0, 0]); valid(e)
  assert.deepEqual(p, [0, 0, 1, 1])
  assert.equal(locate(e.state.doc, p).node.type.name, 'taskItem')
  e = mk(D(UL({ type: 'listItem', content: [P('条目'), TL(TI('t', false))] })))
  p = addChild(e, [0, 0]); valid(e)
  assert.equal(locate(e.state.doc, p).node.type.name, 'taskItem', '种类跟着已有的子列表走')
})

t('加子节点：越界 / 不能承载子节点的返回 null', () => {
  const e = base(); assert.equal(addChild(e, [9]), null); assert.equal(addChild(e, [1]), null) // [1] 是列表本身
})

t('拖动：到后面的兄弟下面（旧实现会挂到再后面一个节点上）', () => {
  let e = mk(D(H('甲'), UL(LI('a'), LI('b'), LI('c')))); assert.equal(moveNode(e, [1, 0], [1, 1]), true); valid(e)
  assert.equal(tree(e), '甲\n  b\n    a\n  c')
  e = mk(D(H('甲'), UL(LI('a'), LI('b'), LI('c')))); assert.equal(moveNode(e, [1, 0], [1, 2]), true); valid(e)
  assert.equal(tree(e), '甲\n  b\n  c\n    a')
})

t('拖动：到前面的兄弟下面 / 跨列表', () => {
  let e = mk(D(H('甲'), UL(LI('a'), LI('b'), LI('c')))); assert.equal(moveNode(e, [1, 2], [1, 0]), true); valid(e)
  assert.equal(tree(e), '甲\n  a\n    c\n  b')
  e = mk(D(UL(LI('x'), LI('y')), UL(LI('p'), LI('q')))); assert.equal(moveNode(e, [0, 0], [1, 0]), true); valid(e)
  assert.equal(tree(e), 'y\np\n  x\nq')
})

t('拖动：带子孙的节点整棵搬走；目标已有子项时接到末尾', () => {
  const e = mk(D(UL(LI('a', [LI('a1'), LI('a2')]), LI('b', [LI('b1')]))))
  assert.equal(moveNode(e, [0, 0], [0, 1]), true); valid(e)
  assert.equal(tree(e), 'b\n  b1\n  a\n    a1\n    a2')
})

t('拖动：不能拖进自己的子孙，也不能拖到自己上', () => {
  const e = mk(D(UL(LI('a', [LI('a1')]))))
  assert.equal(moveNode(e, [0, 0], [0, 0, 1, 0]), false)
  assert.equal(moveNode(e, [0, 0], [0, 0]), false)
  assert.equal(tree(e), 'a\n  a1')
})

t('拖动：标题拖到列表项下面，变成合法的子条目（旧实现会产出非法文档）', () => {
  const e = mk(D(H('标题甲'), UL(LI('条目1')))); assert.equal(moveNode(e, [0], [1, 0]), true); valid(e)
  assert.equal(tree(e), '条目1\n  标题甲')
})

t('拖动：标题到标题；条目拖到标题下面', () => {
  let e = mk(D(H('甲'), H('乙'), UL(LI('x')))); assert.equal(moveNode(e, [0], [1]), true); valid(e)
  e = mk(D(H('甲'), UL(LI('x')), H('乙'))); assert.equal(moveNode(e, [1, 0], [2]), true); valid(e)
  assert.equal(tree(e), '甲\n乙\n  x')
})

t('拖动：普通项 ↔ 任务项互拖，种类跟着目标列表走，文档始终合法', () => {
  let e = mk(D(UL(LI('普通')), TL(TI('任务', false)))); assert.equal(moveNode(e, [0, 0], [1, 0]), true); valid(e)
  assert.equal(locate(e.state.doc, [0, 0, 1, 0]).node.type.name, 'taskItem')
  e = mk(D(TL(TI('任务', true)), UL(LI('普通')))); assert.equal(moveNode(e, [0, 0], [1, 0]), true); valid(e)
  assert.equal(locate(e.state.doc, [0, 0, 1, 0]).node.type.name, 'listItem')
})

t('拖动：列表里唯一的一项搬走，不留空列表 / 空条目', () => {
  const e = mk(D(H('甲'), UL(LI('唯一')), UL(LI('p'), LI('q')))); assert.equal(moveNode(e, [1, 0], [2, 1]), true); valid(e)
  assert.equal(tree(e), '甲\n  p\n  q\n    唯一')
})

t('拖动：目标不存在 / 不能承载时不改文档', () => {
  const e = base(); const before = JSON.stringify(e.state.doc.toJSON())
  assert.equal(moveNode(e, [1, 0], [9, 9]), false)
  assert.equal(JSON.stringify(e.state.doc.toJSON()), before)
})

console.log(`test-mindmapedit: ${n} 组断言通过`)
