/**
 * 思维导图的编辑操作。
 *
 * 关键约定：**导图不改自己的数据**。所有编辑都翻译成 ProseMirror 事务落到文档上，
 * 于是撤销栈、自动保存、git 历史、`.md` 文件全都照旧有效 —— 导图只是文档的另一个视图。
 *
 * 节点定位靠 path（从 doc 根算起的 child index 链），和 extractOutline 里存的是同一套。
 *
 * 位置约定：本文件里的 `pos` 一律是 ProseMirror 的**真实位置**，即「这个节点开标记之前」，
 * `pos + 1` 才是进到节点里面。所有事务在 dispatch 之前都会校验结果文档合法
 * （`doc.check()`）—— 不合法就放弃，宁可操作没生效，也不把文档弄坏。
 */
import type { Editor } from '@tiptap/core'
import {
  Fragment,
  Slice,
  type Node as PMNode,
  type NodeType,
} from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'

const LIST_TYPES = ['bulletList', 'orderedList', 'taskList']
const ITEM_TYPES = ['listItem', 'taskItem']

/** 按 path 找到文档里的那个节点，以及它的真实位置（开标记之前） */
export function locate(doc: PMNode, path: number[]): { node: PMNode; pos: number } | null {
  let node: PMNode = doc
  // doc 的内容从 0 开始；其余节点的内容从「它的位置 + 1」开始（要跨过开标记）
  let contentStart = 0
  let pos = 0
  for (const idx of path) {
    if (idx < 0 || idx >= node.childCount) return null
    let offset = 0
    for (let i = 0; i < idx; i += 1) offset += node.child(i).nodeSize
    pos = contentStart + offset
    node = node.child(idx)
    contentStart = pos + 1
  }
  return { node, pos }
}

/** p 是不是在 base 的子树里（用来挡住「把节点拖进自己的子孙」） */
export function isUnder(p: number[], base: number[]): boolean {
  if (p.length <= base.length) return false
  return base.every((v, i) => p[i] === v)
}

/**
 * 从文档里移除 `removed` 之后，原来指向 `p` 的路径应该变成什么。
 *
 * 只有「和被移除节点同一个父级、且排在它后面的兄弟（及其后代）」的下标会减一；
 * 不修正的话，删完再按旧路径找目标，找到的就是它后面那个节点。
 */
export function pathAfterRemoval(p: number[], removed: number[]): number[] {
  const k = removed.length - 1
  if (k < 0 || p.length <= k) return p
  for (let i = 0; i < k; i += 1) if (p[i] !== removed[i]) return p
  if (p[k] <= removed[k]) return p
  const q = [...p]
  q[k] -= 1
  return q
}

/**
 * 找节点里「写着文字的那一块」。
 *
 * 标题自己就是 textblock；列表项则是它第一个段落 —— 后面还可能跟着子列表，
 * 所以不能把整个列表项的内容当文本替换掉。
 * 返回的偏移是**相对该节点开头（开标记之前）**，指向该文本块内容的起点。
 */
function textBlockOf(node: PMNode): { node: PMNode; offset: number } | null {
  if (node.isTextblock) return { node, offset: 1 }
  for (let i = 0; i < node.childCount; i += 1) {
    const child = node.child(i)
    if (!child.isTextblock) continue
    let offset = 2 // 跨过本节点和这个文本块各自的开标记
    for (let j = 0; j < i; j += 1) offset += node.child(j).nodeSize
    return { node: child, offset }
  }
  return null
}

/** 这个节点能不能承载子节点（标题 / 段落 / 列表项 / 任务项） */
function canHostChildren(node: PMNode): boolean {
  return ITEM_TYPES.includes(node.type.name) || node.isTextblock
}

/** 列表项的种类跟着它所在的列表走：任务列表里放任务项，其余放普通项 */
function itemTypeFor(listName: string, schema: Editor['schema']): NodeType | null {
  return (listName === 'taskList' ? schema.nodes.taskItem : schema.nodes.listItem) ?? null
}

/** 往这个宿主下面「新建一个子列表」时用哪种列表：任务项下面接任务列表，其余普通列表 */
function newListNameFor(host: PMNode, source?: PMNode): 'taskList' | 'bulletList' {
  if (host.type.name === 'taskItem') return 'taskList'
  if (host.type.name === 'listItem') return 'bulletList'
  return source?.type.name === 'taskItem' ? 'taskList' : 'bulletList'
}

/** 造一个条目：{listItem|taskItem} > paragraph(可带文字) */
function makeItem(
  schema: Editor['schema'],
  listName: string,
  content?: Fragment,
  checked = false,
): PMNode | null {
  const itemType = itemTypeFor(listName, schema)
  const paraType = schema.nodes.paragraph
  if (!itemType || !paraType) return null
  const attrs = itemType.name === 'taskItem' ? { checked } : null
  return itemType.create(attrs, paraType.create(null, content))
}

type Slot = {
  at: number
  /** item：插到已有子列表末尾，形态是单个条目；list：新建一个子列表 */
  mode: 'item' | 'list'
  /** 已有子列表的名字（mode=item）或应新建的列表名（mode=list） */
  listName: string
  host: PMNode
}

/**
 * 「往这个节点下面挂东西」应该插在哪、插什么形态。
 *
 * 三种情况：
 *   · 列表项已经有子列表 → 插到子列表末尾，形态是单个条目
 *   · 列表项还没有子列表 → 插在它自己末尾，形态是一整个新列表
 *   · 标题 / 段落          → 插在它后面，形态是一整个新列表
 */
function childSlotOf(doc: PMNode, path: number[], source?: PMNode): Slot | null {
  const found = locate(doc, path)
  if (!found) return null
  const { node, pos } = found
  if (!canHostChildren(node)) return null

  if (ITEM_TYPES.includes(node.type.name)) {
    for (let i = 0; i < node.childCount; i += 1) {
      const child = node.child(i)
      if (!LIST_TYPES.includes(child.type.name)) continue
      let offset = 1
      for (let j = 0; j < i; j += 1) offset += node.child(j).nodeSize
      // 插进已有的子列表：新条目在这个节点**里面**，落在子列表闭标记之前
      return {
        at: pos + offset + child.nodeSize - 1,
        mode: 'item',
        listName: child.type.name,
        host: node,
      }
    }
    // 在列表项末尾新建子列表：同样在它里面（闭标记之前）
    return { at: pos + node.nodeSize - 1, mode: 'list', listName: newListNameFor(node, source), host: node }
  }

  // 标题 / 段落：新列表落在它**后面**，也就是父节点的孩子里
  return { at: pos + node.nodeSize, mode: 'list', listName: newListNameFor(node, source), host: node }
}

/** 事务产出的文档合法才放行；任何异常都当不合法 */
function dispatchIfValid(editor: Editor, tr: Transaction): boolean {
  try {
    tr.doc.check()
  } catch {
    return false
  }
  editor.view.dispatch(tr)
  return true
}

/* ---------------- 改文字 ---------------- */

/** 双击改字：只替换节点自己的文本，不动它的子节点 */
export function renameNode(editor: Editor, path: number[], text: string): boolean {
  const { state } = editor
  const found = locate(state.doc, path)
  if (!found) return false
  const block = textBlockOf(found.node)
  if (!block) return false

  const from = found.pos + block.offset
  const to = from + block.node.content.size
  const clean = text.trim()
  if (from === to && !clean) return false

  return dispatchIfValid(editor, state.tr.insertText(clean, from, to))
}

/* ---------------- 加子节点 ---------------- */

/** 在这个节点下面挂一个新的空条目，返回新节点的 path（好让界面立刻进入改名态） */
export function addChild(editor: Editor, path: number[]): number[] | null {
  const { state, schema } = editor
  const found = locate(state.doc, path)
  if (!found) return null
  const { node, pos } = found
  if (!canHostChildren(node)) return null

  // 统一用「整块替换」而不是「在某个偏移插入」——
  // 插入点会被 ProseMirror 按 schema 校正，落点未必是你算的那个位置；
  // 替换整块则是把新内容原样放回去，位置不会有歧义。
  if (ITEM_TYPES.includes(node.type.name)) {
    let subIdx = -1
    for (let i = 0; i < node.childCount; i += 1) {
      if (LIST_TYPES.includes(node.child(i).type.name)) {
        subIdx = i
        break
      }
    }

    if (subIdx >= 0) {
      // 已经有子列表：新条目（种类跟着这个子列表）接到它末尾
      const sub = node.child(subIdx)
      const item = makeItem(schema, sub.type.name)
      if (!item) return null
      const grown = sub.type.create(sub.attrs, sub.content.append(Fragment.from(item)))
      let offset = 1
      for (let j = 0; j < subIdx; j += 1) offset += node.child(j).nodeSize
      const tr = state.tr.replaceWith(pos + offset, pos + offset + sub.nodeSize, grown)
      return dispatchIfValid(editor, tr) ? [...path, subIdx, sub.childCount] : null
    }

    // 没有子列表：在节点内容末尾接一个新列表
    const listName = newListNameFor(node)
    const listType = schema.nodes[listName]
    const item = makeItem(schema, listName)
    if (!listType || !item) return null
    const fresh = listType.create(null, [item])
    const grown = node.type.create(node.attrs, node.content.append(Fragment.from(fresh)))
    const tr = state.tr.replaceWith(pos, pos + node.nodeSize, grown)
    // 新列表成了这个列表项的最后一个子块
    return dispatchIfValid(editor, tr) ? [...path, node.childCount, 0] : null
  }

  // 标题 / 段落：它自己只装行内文字，不能往里塞列表 —— 新列表落在它后面，是它的下一个兄弟
  const listName = newListNameFor(node)
  const listType = schema.nodes[listName]
  const item = makeItem(schema, listName)
  if (!listType || !item) return null
  const tr = state.tr.insert(pos + node.nodeSize, listType.create(null, [item]))
  return dispatchIfValid(editor, tr)
    ? [...path.slice(0, -1), path[path.length - 1] + 1, 0]
    : null
}

/* ---------------- 删节点 ---------------- */

/**
 * 删一个节点要删掉的范围，以及因此从文档里消失的那个节点的路径。
 *
 * 它是所在列表的**唯一一项**时，要连列表一起删：只删这一项的话，
 * ProseMirror 会补一个空条目让列表合法，界面上就是「删了又冒出一个 (空)」。
 */
function removalOf(
  doc: PMNode,
  path: number[],
): { from: number; to: number; removedPath: number[]; node: PMNode } | null {
  const found = locate(doc, path)
  if (!found) return null
  if (path.length >= 2 && ITEM_TYPES.includes(found.node.type.name)) {
    const parentPath = path.slice(0, -1)
    const parent = locate(doc, parentPath)
    if (parent && LIST_TYPES.includes(parent.node.type.name) && parent.node.childCount === 1) {
      return {
        from: parent.pos,
        to: parent.pos + parent.node.nodeSize,
        removedPath: parentPath,
        node: found.node,
      }
    }
  }
  return {
    from: found.pos,
    to: found.pos + found.node.nodeSize,
    removedPath: path,
    node: found.node,
  }
}

/** 删掉这个节点连同它的整棵子树 */
export function deleteNode(editor: Editor, path: number[]): boolean {
  const { state } = editor
  if (!path.length) return false // 根节点不给删
  const rm = removalOf(state.doc, path)
  if (!rm) return false
  return dispatchIfValid(editor, state.tr.delete(rm.from, rm.to))
}

/* ---------------- 拖动调层级 ---------------- */

/**
 * 把 from 节点整棵搬到 to 节点下面，成为它的最后一个子节点。
 *
 * 顺序很讲究：先从文档里剪下来，**再用事务产出的新文档重新定位 to** ——
 * 删除会让目标前面的节点位置变化，所以目标路径要按「源被移除」修正一遍
 * （同一父级里排在源后面的兄弟，下标要减一），否则会挂到目标后面那个节点上。
 */
export function moveNode(editor: Editor, from: number[], to: number[]): boolean {
  const { state, schema } = editor
  if (!from.length || !to.length) return false
  if (isUnder(to, from) || from.join() === to.join()) return false

  const rm = removalOf(state.doc, from)
  if (!rm) return false
  const src = rm.node
  const srcIsItem = ITEM_TYPES.includes(src.type.name)
  if (!srcIsItem && !src.isTextblock) return false

  const tr = state.tr.delete(rm.from, rm.to)
  const slot = childSlotOf(tr.doc, pathAfterRemoval(to, rm.removedPath), src)
  if (!slot) return false

  // 把源「翻译」成目标列表里的条目：内容保留（子孙跟着走），条目种类跟目标列表走
  const itemType = itemTypeFor(slot.listName, schema)
  const listType = schema.nodes[slot.listName]
  if (!itemType || !listType) return false
  const checked = src.type.name === 'taskItem' ? Boolean(src.attrs.checked) : false
  const attrs = itemType.name === 'taskItem' ? { checked } : null
  const item = srcIsItem
    ? itemType.create(attrs, src.content)
    : // 标题 / 段落里装的是行内文字，列表项里必须先有一个段落包住它
      itemType.create(attrs, schema.nodes.paragraph.create(null, src.content))

  const payload =
    slot.mode === 'item'
      ? new Slice(Fragment.from(item), 0, 0)
      : new Slice(Fragment.from(listType.create(null, [item])), 0, 0)
  tr.replace(slot.at, slot.at, payload)
  return dispatchIfValid(editor, tr)
}
