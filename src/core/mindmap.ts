/**
 * 思维导图的布局引擎。
 *
 * 文档大纲 → 一棵树 → 按选定的呈现方式算出每个节点的坐标与连线的 path。
 * 六种布局共用同一份输出结构（nodes + links + bounds），所以渲染层只管画；
 * 换布局就是换一个算法，彼此互不干扰。
 *
 * 节点坐标一律是「左上角」，连线走 SVG 三次贝塞尔 —— 这两个约定让渲染层
 * 不需要知道自己在画哪一种布局。
 */
import { hierarchy, tree, type HierarchyPointNode } from 'd3-hierarchy'
import type { JSONContent } from '@tiptap/core'
import { extractChapters } from './chapters.ts'

export type MapLayout = 'logic' | 'logicLeft' | 'mind' | 'org' | 'outline' | 'fishbone'

export const LAYOUTS: { id: MapLayout; label: string; hint: string }[] = [
  { id: 'logic', label: '逻辑图', hint: '从左往右展开，最接近大纲形态' },
  { id: 'logicLeft', label: '左向逻辑图', hint: '从右往左，适合放在右侧栏' },
  { id: 'mind', label: '思维导图', hint: '根在中间，左右分叉' },
  { id: 'org', label: '组织架构图', hint: '自上而下，层级清晰' },
  { id: 'outline', label: '紧凑大纲', hint: '缩进排版，不画连线，信息密度最高' },
  { id: 'fishbone', label: '鱼骨图', hint: '主干加斜刺，适合归因分析' },
]

export interface OutlineNode {
  id: string
  text: string
  children: OutlineNode[]
  /** 从 doc 根算起的 child index 链，用于点回正文定位、以及改写文档 */
  path: number[]
  /** 节点来源：标题 / 列表项 / 正文段落（段落不再自成节点，类型保留只为兼容旧样式） */
  kind?: 'heading' | 'item' | 'para'
  /** 标题级别 1~6 */
  level?: number
  /**
   * 节点自己的**原文**：不含 ☑ / ☐ 前缀，也不含「(空)」「(空标题)」占位。
   * 双击改名要拿它当初始值 —— 拿显示用的 text 会把这些装饰当成正文写回文档。
   * 没有这个字段（章节节点、根）就用 text。
   */
  raw?: string
  /** 这一节的字数（去空白；标题含子节，章节是正文）。0 不显示 */
  words?: number
  /** 有子节点、可以折叠（折叠状态不写进文档，只在导图界面里） */
  foldable?: boolean
  /** 折叠后藏起来的后代数；没折叠就没有这个字段 */
  hidden?: number
}

const LIST_TYPES = ['bulletList', 'orderedList', 'taskList']

export function textOf(node: JSONContent | undefined): string {
  if (!node) return ''
  if (node.type === 'text') return node.text ?? ''
  return (node.content ?? []).map(textOf).join('')
}

function liToNode(li: JSONContent, id: string, path: number[]): OutlineNode {
  const kids = li.content ?? []
  const head = kids.find((k) => k.type === 'paragraph' || k.type === 'heading')
  const raw = textOf(head).trim()
  // 勾选状态是**这一项自己**的：☑ / ☐ 挂在它自己的文字前面。
  // （曾经是把父项的状态加到每个子项上，于是未完成的子任务会显示成 ☑，而顶层任务反而没有标记。）
  const marker = li.attrs?.checked === true ? '☑ ' : li.attrs?.checked === false ? '☐ ' : ''
  const node: OutlineNode = {
    id,
    text: raw ? marker + raw : '(空)',
    raw,
    children: [],
    path,
    kind: 'item',
  }
  kids.forEach((k, i) => {
    if (!LIST_TYPES.includes(k.type ?? '')) return
    ;(k.content ?? []).forEach((sub, j) => {
      node.children.push(liToNode(sub, `${id}-${i}-${j}`, [...path, i, j]))
    })
  })
  return node
}

/** 双击改名时输入框里该放什么：节点自己的原文（找不到节点就退回显示文字） */
export function editableText(outline: OutlineNode, path: number[], fallback: string): string {
  const key = path.join(',')
  const walk = (n: OutlineNode): OutlineNode | null => {
    if (n.path.join(',') === key) return n
    for (const c of n.children) {
      const hit = walk(c)
      if (hit) return hit
    }
    return null
  }
  const hit = walk(outline)
  return hit ? (hit.raw ?? hit.text) : fallback
}

/**
 * 纯文本里的章名（「第一章」「Chapter 3」「1、开端」……）→ 一排章节节点。
 *
 * 识别规则直接复用阅读视图的 extractChapters，两边认出来的章保持一致。
 * 只收「独占一个段落」的章名：从网页粘来的小说常把章名和上一章结尾挤在
 * 同一块里，点这种节点会连带整块，改名更会把整段正文覆盖掉，宁可不要。
 */
function chapterNodes(doc: JSONContent, counts: number[]): OutlineNode[] {
  const top = doc.content ?? []
  const all = extractChapters(doc)
  const out: OutlineNode[] = []
  all.forEach((c, k) => {
    const block = top[c.start]
    if (!block || block.type !== 'paragraph') return
    if (textOf(block).includes('\n')) return
    // 本章正文 = 章名那块之后、下一章章名之前（下一章认不认得进导图都算边界）
    const end = all[k + 1]?.start ?? top.length
    let words = 0
    for (let i = c.start + 1; i < end; i += 1) words += counts[i] ?? 0
    out.push({
      id: `c${c.start}`,
      text: c.title,
      children: [],
      path: [c.start],
      kind: 'heading',
      level: 2,
      words: words || undefined,
    })
  })
  return out
}

/**
 * 把文档摊成一棵树。
 *
 * 导图表达的是**结构**，不是正文：一段话不是一个想法，一段一个节点只会
 * 把导图淹没，所以段落不进导图。按文档顺序走一遍：
 *   · 标题 → 按级别嵌套成分支
 *   · 列表 → 挂到当前标题下（列表项之间保持缩进层级）
 * 整篇既没标题也没列表（典型是粘进来的纯文本小说）时，退而按章名排一排；
 * 章名也认不出就只剩根节点，界面会提示怎么开始列大纲。
 * 每个节点都记着自己的物理 path，所以点节点照样能跳回正文。
 */
export function extractOutline(content: JSONContent | undefined, title: string): OutlineNode {
  const root: OutlineNode = { id: 'root', text: title || '未命名', children: [], path: [] }
  const nodes = content?.content ?? []
  // 每个顶层块的字数（去空白，口径和统计 / 热力图一致），各节的字数靠它累加
  const counts = nodes.map((n) => textOf(n).replace(/\s/g, '').length)
  root.words = counts.reduce((a, b) => a + b, 0) || undefined
  const hasHeading = nodes.some((n) => n.type === 'heading')
  const hasList = nodes.some((n) => LIST_TYPES.includes(n.type ?? ''))

  if (!hasHeading && !hasList) {
    if (content) root.children = chapterNodes(content, counts)
    return root
  }

  /** 当前的挂载栈：标题级别越小越靠上 */
  const stack: { level: number; node: OutlineNode }[] = []
  const mount = () => (stack.length ? stack[stack.length - 1].node : root)

  nodes.forEach((n, i) => {
    // 非标题块的字数记到所有「还开着」的标题头上（含上层标题：一节的字数包含它的子节）
    if (n.type !== 'heading' && counts[i]) {
      for (const open of stack) open.node.words = (open.node.words ?? 0) + counts[i]
    }
    if (n.type === 'heading') {
      const level = Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1)))
      const headText = textOf(n).trim()
      const node: OutlineNode = {
        id: `h${i}`,
        text: headText || '(空标题)',
        raw: headText,
        children: [],
        path: [i],
        kind: 'heading',
        level,
      }
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
      mount().children.push(node)
      stack.push({ level, node })
      return
    }

    if (LIST_TYPES.includes(n.type ?? '')) {
      const items = (n.content ?? []).map((li, k) => liToNode(li, `n${i}-${k}`, [i, k]))
      mount().children.push(...items)
    }
  })

  return root
}

/* ---------------- 折叠（只存在于界面，不写进文档） ---------------- */

/** 整棵树的节点数（含根） */
export function countNodes(n: OutlineNode): number {
  let c = 1
  for (const k of n.children) c += countNodes(k)
  return c
}

/**
 * 按折叠集合剪一棵新树：折叠的节点 children 清空、记下藏了多少个后代；
 * 有子节点的非根节点都标 foldable，界面据此画折叠标记。原树不动。
 */
export function pruneFolded(outline: OutlineNode, folded: ReadonlySet<string>): OutlineNode {
  const walk = (n: OutlineNode, depth: number): OutlineNode => {
    const foldable = depth >= 1 && n.children.length > 0
    if (foldable && folded.has(n.id)) {
      return { ...n, foldable: true, hidden: countNodes(n) - 1, children: [] }
    }
    return { ...n, foldable: foldable || undefined, children: n.children.map((c) => walk(c, depth + 1)) }
  }
  return walk(outline, 0)
}

/** 所有能折叠的节点 id（「全部折叠」用） */
export function foldableIds(outline: OutlineNode): string[] {
  const out: string[] = []
  const walk = (n: OutlineNode, depth: number) => {
    if (depth >= 1 && n.children.length) out.push(n.id)
    n.children.forEach((c) => walk(c, depth + 1))
  }
  walk(outline, 0)
  return out
}

/**
 * 大文档的初始折叠：节点多到铺不开（> limit）时只展开前两层，
 * 第三层起折起来，用户想看哪支再点开。不大的文档一律全展开。
 */
export function defaultFolded(outline: OutlineNode, limit = 80): Set<string> {
  const out = new Set<string>()
  if (countNodes(outline) <= limit) return out
  const walk = (n: OutlineNode, depth: number) => {
    if (depth >= 2 && n.children.length) out.add(n.id)
    n.children.forEach((c) => walk(c, depth + 1))
  }
  walk(outline, 0)
  return out
}

/* ---------------- 文本测量 ---------------- */

/** 节点框高度 */
export const NODE_H = 26
/** 兄弟节点之间的间距 */
const GAP_SIBLING = 38
/** 层级之间的间距 */
const GAP_DEPTH = 236

function charW(ch: string): number {
  return ch.charCodeAt(0) > 0x2e80 ? 13 : 7.2
}

export function boxWidth(text: string): number {
  let w = 0
  for (const ch of text) w += charW(ch)
  return Math.min(232, Math.max(68, w + 26))
}

/** 字数的紧凑写法：1 万以内写整数（带千分位），以上写「1.2万」 */
export function fmtWords(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return n >= 1000 ? n.toLocaleString('en-US') : String(n)
}

/** 折叠标记：展开时一个小三角，折叠时带上藏起来的个数 */
function foldMark(d: OutlineNode): string {
  if (!d.foldable) return ''
  return d.hidden ? `▸${d.hidden}` : '▾'
}

/** 右侧小标签的文字（字数在前，折叠标记贴最右） */
export function badgeOf(d: OutlineNode): string {
  const w = d.words ? fmtWords(d.words) : ''
  const f = foldMark(d)
  return [w, f].filter(Boolean).join(' ')
}

/** 小标签占的宽度；没有就是 0 */
export function tailWidth(d: OutlineNode): number {
  const b = badgeOf(d)
  if (!b) return 0
  let w = 10
  for (const ch of b) w += ch.charCodeAt(0) > 0x2e80 ? 11 : 6.4
  return Math.ceil(w)
}

/** 节点整框宽度 = 文字宽 + 右侧小标签宽。所有布局都问这一个，连线端点才对得上 */
export function nodeW(d: OutlineNode): number {
  return boxWidth(d.text) + tailWidth(d)
}

/** 节点右侧小标签的那几个字段：各布局造 MapNode 时都展开它，别漏 */
function tailFields(d: OutlineNode): Pick<MapNode, 'badge' | 'foldable' | 'folded' | 'hidden' | 'tw'> {
  return {
    badge: badgeOf(d) || undefined,
    foldable: d.foldable,
    folded: d.foldable ? Boolean(d.hidden) : undefined,
    hidden: d.hidden,
    tw: tailWidth(d),
  }
}

export function fitText(text: string, width: number): string {
  const max = width - 24
  let acc = 0
  let out = ''
  for (const ch of text) {
    const w = charW(ch)
    if (acc + w > max) return out + '…'
    acc += w
    out += ch
  }
  return out
}

/* ---------------- 布局输出 ---------------- */

export interface MapNode {
  id: string
  text: string
  path: number[]
  kind: 'root' | 'heading' | 'item' | 'para'
  level?: number
  depth: number
  x: number
  y: number
  w: number
  h: number
  /** 鱼骨图里这一支朝上还是朝下，渲染层用来决定标签贴哪边 */
  side?: -1 | 1
  /** 右侧小标签：字数 / 折叠标记。tw 是它们占的宽度，文字截断时要让出来 */
  badge?: string
  foldable?: boolean
  folded?: boolean
  hidden?: number
  tw: number
}

export interface MapLink {
  id: string
  d: string
  depth: number
}

export interface MapResult {
  nodes: MapNode[]
  links: MapLink[]
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
}

function finish(nodes: MapNode[], links: MapLink[]): MapResult {
  if (!nodes.length) {
    return { nodes, links, bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of nodes) {
    if (n.x < minX) minX = n.x
    if (n.y < minY) minY = n.y
    if (n.x + n.w > maxX) maxX = n.x + n.w
    if (n.y + n.h > maxY) maxY = n.y + n.h
  }
  return { nodes, links, bounds: { minX, minY, maxX, maxY } }
}

function nodeOf(n: HierarchyPointNode<OutlineNode>, x: number, y: number): MapNode {
  const w = nodeW(n.data)
  const kind = (n.depth === 0 ? 'root' : (n.data.kind ?? 'item')) as MapNode['kind']
  return {
    id: n.data.id,
    text: n.data.text,
    path: n.data.path,
    kind,
    level: n.data.level,
    depth: n.depth,
    x,
    y,
    w,
    h: NODE_H,
    ...tailFields(n.data),
  }
}

const curve = (sx: number, sy: number, tx: number, ty: number, horizontal: boolean) => {
  if (horizontal) {
    const mx = (sx + tx) / 2
    return `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ty}, ${tx} ${ty}`
  }
  const my = (sy + ty) / 2
  return `M ${sx} ${sy} C ${sx} ${my}, ${tx} ${my}, ${tx} ${ty}`
}

/* ---------------- 逻辑图（两个方向） ---------------- */

function layoutLogic(outline: OutlineNode, dir: 1 | -1): MapResult {
  const root = tree<OutlineNode>().nodeSize([GAP_SIBLING, GAP_DEPTH])(hierarchy(outline))
  const nodes: MapNode[] = []
  const links: MapLink[] = []

  root.each((n) => {
    const w = nodeW(n.data)
    nodes.push(nodeOf(n, dir > 0 ? n.y : -n.y - w, n.x - NODE_H / 2))
  })

  root.links().forEach((l) => {
    const pw = nodeW(l.source.data)
    // 向右：父框右缘 → 子框左缘；向左：父框左缘 → 子框右缘
    const sx = dir > 0 ? l.source.y + pw : -l.source.y - pw
    const tx = dir > 0 ? l.target.y : -l.target.y
    links.push({ id: `l-${l.target.data.id}`, d: curve(sx, l.source.x, tx, l.target.x, true), depth: l.source.depth })
  })

  return finish(nodes, links)
}

/* ---------------- 组织架构图（自上而下） ---------------- */

function layoutOrg(outline: OutlineNode): MapResult {
  // 上下布局时兄弟是横向排的，间距得留得下最宽的框，所以用固定值
  const root = tree<OutlineNode>().nodeSize([150, 96])(hierarchy(outline))
  const nodes: MapNode[] = []
  const links: MapLink[] = []

  root.each((n) => {
    const w = nodeW(n.data)
    nodes.push(nodeOf(n, n.x - w / 2, n.y))
  })

  root.links().forEach((l) => {
    links.push({
      id: `l-${l.target.data.id}`,
      d: curve(l.source.x, l.source.y + NODE_H, l.target.x, l.target.y, false),
      depth: l.source.depth,
    })
  })

  return finish(nodes, links)
}

/* ---------------- 思维导图（中心向两侧） ---------------- */

function layoutMind(outline: OutlineNode): MapResult {
  const kids = outline.children
  // 一个孩子都没有就没什么可辐射的，退回逻辑图更实在；
  // 只有一个也照样放右侧 —— 根仍然居中，视觉上依旧是导图
  if (!kids.length) return layoutLogic(outline, 1)

  const rootW = nodeW(outline)
  const nodes: MapNode[] = []
  const links: MapLink[] = []

  // 根居中，中心落在原点
  nodes.push({
    id: outline.id,
    text: outline.text,
    path: outline.path,
    kind: 'root',
    depth: 0,
    x: -rootW / 2,
    y: -NODE_H / 2,
    w: rootW,
    h: NODE_H,
    ...tailFields(outline),
  })

  // 一半往右、一半往左；两边各算一棵树，虚拟根就是真的根
  const half = Math.ceil(kids.length / 2)
  const sides: { list: OutlineNode[]; dir: 1 | -1 }[] = [
    { list: kids.slice(0, half), dir: 1 },
    { list: kids.slice(half), dir: -1 },
  ]
  const GAP_ROOT = 62

  sides.forEach(({ list, dir }) => {
    if (!list.length) return
    const sub = tree<OutlineNode>().nodeSize([GAP_SIBLING, GAP_DEPTH])(
      hierarchy({ ...outline, children: list }),
    )
    const offset = dir > 0 ? rootW / 2 + GAP_ROOT : -rootW / 2 - GAP_ROOT

    sub.each((n) => {
      if (n.depth === 0) return // 虚拟根不画，真根已经放过了
      const w = nodeW(n.data)
      const away = n.y - GAP_DEPTH
      const x = dir > 0 ? offset + away : offset - away - w
      nodes.push(nodeOf(n, x, n.x - NODE_H / 2))
    })

    sub.links().forEach((l) => {
      const goingRight = dir > 0
      const pw = nodeW(l.source.data)
      // 第一层从真实根的边缘出发（虚拟根不画，但连线得接上）
      // 节点的实际位置是 offset ± (y - GAP_DEPTH)，连线必须用同一套坐标
      const srcAway = l.source.y - GAP_DEPTH
      const tgtAway = l.target.y - GAP_DEPTH
      const fx =
        l.source.depth === 0
          ? goingRight
            ? rootW / 2
            : -rootW / 2
          : goingRight
            ? offset + srcAway + pw // 父框右缘
            : offset - srcAway - pw // 父框左缘
      const fy = l.source.depth === 0 ? 0 : l.source.x
      const tx = goingRight
        ? offset + tgtAway // 子框左缘
        : offset - tgtAway // 子框右缘
      links.push({
        id: `m-${l.target.data.id}`,
        d: curve(fx, fy, tx, l.target.x, true),
        depth: l.source.depth,
      })
    })
  })

  return finish(nodes, links)
}

/* ---------------- 紧凑大纲（缩进排版，不画线） ---------------- */

function layoutOutline(outline: OutlineNode): MapResult {
  const nodes: MapNode[] = []
  const INDENT = 26
  const LINE_H = NODE_H + 8
  let row = 0

  const walk = (n: OutlineNode, depth: number) => {
    const w = nodeW(n)
    nodes.push({
      id: n.id,
      text: n.text,
      path: n.path,
      kind: depth === 0 ? 'root' : (n.kind ?? 'item'),
      level: n.level,
      depth,
      x: depth * INDENT,
      y: row * LINE_H,
      w,
      h: NODE_H,
      ...tailFields(n),
    })
    row += 1
    n.children.forEach((c) => walk(c, depth + 1))
  }
  walk(outline, 0)

  return finish(nodes, [])
}

/* ---------------- 鱼骨图 ---------------- */

function layoutFishbone(outline: OutlineNode): MapResult {
  const nodes: MapNode[] = []
  const links: MapLink[] = []
  const rootW = nodeW(outline)

  // 鱼头在右，主干向左延伸
  nodes.push({
    id: outline.id,
    text: outline.text,
    path: outline.path,
    kind: 'root',
    depth: 0,
    x: 0,
    y: -NODE_H / 2,
    w: rootW,
    h: NODE_H,
    ...tailFields(outline),
  })

  const kids = outline.children
  const STEM_GAP = 168
  const SPUR_X = 150
  const SPUR_Y = 92
  const stemLen = Math.max(120, kids.length * STEM_GAP + 60)
  links.push({ id: 'stem', d: `M ${-stemLen} 0 L ${-rootW / 2} 0`, depth: 0 })

  kids.forEach((kid, i) => {
    const side: -1 | 1 = i % 2 === 0 ? -1 : 1
    const bx = -90 - i * STEM_GAP
    const tipX = bx - SPUR_X
    const tipY = side * SPUR_Y

    links.push({ id: `sp-${kid.id}`, d: `M ${bx} 0 L ${tipX} ${tipY}`, depth: 1 })

    const w = nodeW(kid)
    nodes.push({
      id: kid.id,
      text: kid.text,
      path: kid.path,
      kind: kid.kind ?? 'item',
      level: kid.level,
      depth: 1,
      x: tipX - w / 2,
      y: tipY - NODE_H / 2,
      w,
      h: NODE_H,
      side,
      ...tailFields(kid),
    })

    // 二级及更深：沿刺的延长线一路排下去，不能只画两层 —— 那样深层节点全丢
    const place = (
      list: OutlineNode[],
      fromX: number,
      fromY: number,
      depth: number,
      branch: string,
      scale: number,
    ) => {
      list.forEach((sub, j) => {
        const sw = nodeW(sub)
        const step = 0.6 * scale
        const px = fromX - SPUR_X * step * (1 + j * 0.9)
        const py = fromY + side * SPUR_Y * step * (1 + j * 0.9)
        links.push({ id: `ss-${sub.id}`, d: `M ${fromX} ${fromY} L ${px} ${py}`, depth })
        nodes.push({
          id: sub.id,
          text: sub.text,
          path: sub.path,
          kind: sub.kind ?? 'item',
          level: sub.level,
          depth,
          x: px - sw / 2,
          y: py - NODE_H / 2,
          w: sw,
          h: NODE_H,
          side,
          ...tailFields(sub),
        })
        if (sub.children.length) place(sub.children, px, py, depth + 1, `${branch}-${j}`, scale * 0.72)
      })
    }
    place(kid.children, tipX, tipY, 2, String(i), 1)
  })

  return finish(nodes, links)
}

/* ---------------- 入口 ---------------- */

export function computeMap(outline: OutlineNode, layout: MapLayout): MapResult {
  switch (layout) {
    case 'logicLeft':
      return layoutLogic(outline, -1)
    case 'org':
      return layoutOrg(outline)
    case 'mind':
      return layoutMind(outline)
    case 'outline':
      return layoutOutline(outline)
    case 'fishbone':
      return layoutFishbone(outline)
    case 'logic':
    default:
      return layoutLogic(outline, 1)
  }
}
