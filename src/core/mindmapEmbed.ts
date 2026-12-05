/**
 * 嵌在正文里的导图：数据层。
 *
 * 导图在 `.md` 里就是一个 ```mindmap 围栏代码块，里面是缩进的列表：
 *
 *   ```mindmap
 *   - 项目计划
 *     - 调研
 *       - 竞品
 *     - 开发
 *   ```
 *
 * 所以**纯 Markdown 仍是唯一真相源**：别的编辑器里打开，看到的就是一份可读的大纲。
 * 这个文件只管「源文本 ⇄ 树」和树上的编辑操作；全是纯函数，不碰 ProseMirror，
 * 所以能直接用 node 跑断言。界面层（editor/mindmapBlock.tsx）拿这些函数改树，
 * 改完再序列化回源文本写进节点属性 —— 撤销 / 自动保存 / git 历史照旧有效。
 *
 * 树用 OutlineNode（和整篇文档的导图同一个结构），于是布局引擎 computeMap、
 * 折叠 pruneFolded 都能直接复用。每个节点有**稳定的 id**（跨编辑保持不变），
 * 折叠状态、选中状态都按 id 记，拖动 / 排序之后不会错位。
 */
import type { MapLayout, OutlineNode } from './mindmap.ts'

let seq = 0
const nid = (): string => `m${(seq += 1)}`

/** 新插入的导图给什么内容 */
export const DEFAULT_SOURCE = '- 中心主题\n  - 分支一\n  - 分支二'

/** 空文字的占位显示（和整篇导图里一致） */
const EMPTY = '(空)'

function makeNode(raw: string, id = nid()): OutlineNode {
  const r = raw.trim()
  return { id, text: r || EMPTY, raw: r, children: [], path: [], kind: 'item' }
}

/** 重新给整棵树标 path（编辑之后下标变了）。根的 path 是 []，其余是从根往下的 child 下标链 */
function reindex(root: OutlineNode): OutlineNode {
  const walk = (n: OutlineNode, path: number[]) => {
    n.path = path
    n.kind = path.length ? 'item' : 'heading'
    n.level = path.length ? undefined : 1
    n.children.forEach((c, i) => walk(c, [...path, i]))
  }
  walk(root, [])
  return root
}

/* ------------------------------ 围栏信息串 ------------------------------ */

/** 嵌入导图可选的布局（和整篇导图同一套；鱼骨图放在小块里太挤也照样给，由用户选） */
export const EMBED_LAYOUTS: MapLayout[] = ['logic', 'logicLeft', 'mind', 'org', 'outline', 'fishbone']
export const DEFAULT_LAYOUT: MapLayout = 'logic'

/**
 * 围栏的信息串是不是导图：`mindmap` 或 `mindmap <布局>`（大小写不论）。
 * 是就返回布局（写错 / 没写都用默认），不是返回 null —— 那就是一个普通代码块。
 */
export function parseMindmapInfo(info: string | null | undefined): { layout: MapLayout } | null {
  const m = /^mindmap(?:\s+(\S+))?$/i.exec((info ?? '').trim())
  if (!m) return null
  const want = EMBED_LAYOUTS.find((l) => l.toLowerCase() === (m[1] ?? '').toLowerCase())
  return { layout: want ?? DEFAULT_LAYOUT }
}

/** 写回围栏时的信息串：默认布局只写 `mindmap`，其余带上布局名 */
export function mindmapInfo(layout: string | null | undefined): string {
  const l = EMBED_LAYOUTS.find((x) => x === layout) ?? DEFAULT_LAYOUT
  return l === DEFAULT_LAYOUT ? 'mindmap' : `mindmap ${l}`
}

/* ------------------------------ 解析 / 序列化 ------------------------------ */

const ITEM = /^(\s*)(?:[-*+]|\d+[.)])(?:[ \t]+(.*))?$/

/**
 * 源文本 → 树。
 *
 * 宽容：缩进可以是任意宽度（按相对深浅判断），制表符当两个空格，序号 / `*` / `+` 也认；
 * 不是列表行的非空行当作一个节点。顶层只有一项时它就是根；多项（或没有）时包一个「导图」根，
 * 这样手写的内容也总能显示成一张图。
 */
export function parseEmbed(source: string): OutlineNode {
  const tops: OutlineNode[] = []
  const stack: { indent: number; node: OutlineNode }[] = []
  for (const rawLine of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (!rawLine.trim()) continue
    const line = rawLine.replace(/\t/g, '  ')
    const m = line.match(ITEM)
    const indent = m ? m[1].length : (line.match(/^\s*/)?.[0].length ?? 0)
    const text = m ? (m[2] ?? '') : line.trim()
    const node = makeNode(text)
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    if (stack.length) stack[stack.length - 1].node.children.push(node)
    else tops.push(node)
    stack.push({ indent, node })
  }
  if (tops.length === 1) return reindex(tops[0])
  const root = makeNode(tops.length ? '导图' : '中心主题')
  root.children = tops
  return reindex(root)
}

const oneLine = (s: string): string => s.replace(/\s*\n\s*/g, ' ').trim()

/** 树 → 源文本（两个空格缩进的无序列表） */
export function serializeEmbed(root: OutlineNode): string {
  const lines: string[] = []
  const walk = (n: OutlineNode, depth: number) => {
    const t = oneLine(n.raw ?? (n.text === EMPTY ? '' : n.text))
    lines.push(`${'  '.repeat(depth)}-${t ? ' ' + t : ''}`)
    n.children.forEach((c) => walk(c, depth + 1))
  }
  walk(root, 0)
  return lines.join('\n')
}

/* ------------------------------ 查找 ------------------------------ */

export interface Found {
  node: OutlineNode
  parent: OutlineNode | null
  index: number
}

export function findById(root: OutlineNode, id: string): Found | null {
  if (root.id === id) return { node: root, parent: null, index: 0 }
  const walk = (parent: OutlineNode): Found | null => {
    for (let i = 0; i < parent.children.length; i += 1) {
      const c = parent.children[i]
      if (c.id === id) return { node: c, parent, index: i }
      const hit = walk(c)
      if (hit) return hit
    }
    return null
  }
  return walk(root)
}

/** a 是不是 b 的后代（用来挡住「拖进自己的子孙」） */
export function isDescendant(b: OutlineNode, a: string): boolean {
  return b.children.some((c) => c.id === a || isDescendant(c, a))
}

/** 深拷贝，保留 id（编辑都在拷贝上做，原树不动，React 才认得出变了） */
export function cloneTree(n: OutlineNode): OutlineNode {
  return { ...n, path: [...n.path], children: n.children.map(cloneTree) }
}

/* ------------------------------ 编辑 ------------------------------ */

/** 改字。返回新树；没找到返回 null */
export function renameNode(root: OutlineNode, id: string, text: string): OutlineNode | null {
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f) return null
  const r = oneLine(text)
  f.node.raw = r
  f.node.text = r || EMPTY
  return reindex(next)
}

/** 在节点下面接一个新子节点（排在最后）。返回新树和新节点 id */
export function addChildNode(root: OutlineNode, id: string): { root: OutlineNode; newId: string } | null {
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f) return null
  const child = makeNode('')
  f.node.children.push(child)
  return { root: reindex(next), newId: child.id }
}

/** 在节点后面接一个同级新节点。根没有同级，返回 null */
export function addSiblingNode(root: OutlineNode, id: string): { root: OutlineNode; newId: string } | null {
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f || !f.parent) return null
  const sib = makeNode('')
  f.parent.children.splice(f.index + 1, 0, sib)
  return { root: reindex(next), newId: sib.id }
}

/** 删节点（连子树）。根不给删 */
export function removeNode(root: OutlineNode, id: string): OutlineNode | null {
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f || !f.parent) return null
  f.parent.children.splice(f.index, 1)
  return reindex(next)
}

/** 把节点整棵搬到目标下面，成为它的最后一个子节点。不能拖进自己的子孙 / 自己身上 / 动根 */
export function moveInto(root: OutlineNode, id: string, targetId: string): OutlineNode | null {
  if (id === targetId) return null
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f || !f.parent) return null
  if (isDescendant(f.node, targetId)) return null
  const t = findById(next, targetId)
  if (!t) return null
  f.parent.children.splice(f.index, 1)
  t.node.children.push(f.node)
  return reindex(next)
}

/**
 * 把节点搬到目标的前面 / 后面，成为它的兄弟（可以跨父级）。
 * 目标是根时没有兄弟，返回 null。
 */
export function moveNear(
  root: OutlineNode,
  id: string,
  targetId: string,
  where: 'before' | 'after',
): OutlineNode | null {
  if (id === targetId) return null
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f || !f.parent) return null
  if (isDescendant(f.node, targetId)) return null
  f.parent.children.splice(f.index, 1)
  // 先摘掉再找目标：同一个父级里源在目标前面时，目标的下标会少一
  const t = findById(next, targetId)
  if (!t || !t.parent) return null
  t.parent.children.splice(t.index + (where === 'after' ? 1 : 0), 0, f.node)
  return reindex(next)
}

/** 在同级里上移 / 下移一格（delta = -1 / 1）。已经到头返回 null */
export function shiftNode(root: OutlineNode, id: string, delta: -1 | 1): OutlineNode | null {
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f || !f.parent) return null
  const to = f.index + delta
  if (to < 0 || to >= f.parent.children.length) return null
  const [n] = f.parent.children.splice(f.index, 1)
  f.parent.children.splice(to, 0, n)
  return reindex(next)
}

/** 缩进：变成前一个兄弟的最后一个子节点。没有前一个兄弟返回 null */
export function indentNode(root: OutlineNode, id: string): OutlineNode | null {
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f || !f.parent || f.index === 0) return null
  const prev = f.parent.children[f.index - 1]
  f.parent.children.splice(f.index, 1)
  prev.children.push(f.node)
  return reindex(next)
}

/** 减少缩进：变成父节点的下一个兄弟。父节点是根（没有祖父）返回 null */
export function outdentNode(root: OutlineNode, id: string): OutlineNode | null {
  const next = cloneTree(root)
  const f = findById(next, id)
  if (!f || !f.parent) return null
  const gp = findById(next, f.parent.id)
  if (!gp || !gp.parent) return null
  f.parent.children.splice(f.index, 1)
  gp.parent.children.splice(gp.index + 1, 0, f.node)
  return reindex(next)
}
