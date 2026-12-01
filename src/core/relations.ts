// 人物关系图：把「章笔记」里的人物拼成图。
//
// 人物 / 出场章数 / 同章出场（共现）全从章笔记里算，不额外花调用；
// 只有「他们之间是什么关系」这一步要问一次模型。
// 防剧透靠上游：章笔记只来自当前章之前的章节。纯逻辑，可在 node 下测。
import { extractJson, type ChapterNote, type PromptReq } from './recap.ts'
import { fnv1a32 } from './chapterOrigin.ts'

export interface PersonNode {
  id: string
  name: string
  /** 出场章数 */
  count: number
  /** 最近一次出场时的状态描述 */
  desc: string
  /** 合并进来的其它称呼 */
  aliases: string[]
}
export interface Edge {
  a: string
  b: string
  /** 同章出场次数 */
  weight: number
  /** AI 标的关系（两三个字），没标就是空串 */
  label: string
}
export interface Graph {
  nodes: PersonNode[]
  edges: Edge[]
}

/** 图上最多画几个人：再多就是一团毛线 */
export const MAX_NODES = 16
/** 回看范围可选项（章数） */
export const REL_WINDOWS = [10, 30, 60] as const
export const DEFAULT_REL_WINDOW = 30

const norm = (s: string) => s.replace(/\s+/g, '').replace(/[「」『』“”"'（）()]/g, '')

/**
 * 从章笔记建图。
 * 称呼合并很保守：较短的名字（≥2 字）是较长名字的子串、且两者**从未出现在同一章**，
 * 才认作同一个人（「老张」「张三」不会被错并；同章出现的两个人必然是两个人）。
 */
export function buildGraph(notes: ChapterNote[], maxNodes = MAX_NODES): Graph {
  // 先按规范名收集出场章集合
  const seen = new Map<string, { chapters: Set<number>; desc: string; display: string }>()
  notes.forEach((note, ci) => {
    for (const c of note.c) {
      const key = norm(c.n)
      if (!key) continue
      const cur = seen.get(key) ?? { chapters: new Set<number>(), desc: '', display: c.n.trim() }
      cur.chapters.add(ci)
      if (c.d.trim()) cur.desc = c.d.trim()
      seen.set(key, cur)
    }
  })

  // 称呼合并：长名优先当主名
  const keys = [...seen.keys()].sort((x, y) => y.length - x.length)
  const parent = new Map<string, string>()
  const root = (k: string): string => {
    let r = k
    while (parent.has(r)) r = parent.get(r)!
    return r
  }
  for (const short of keys) {
    if (short.length < 2) continue
    for (const long of keys) {
      if (long.length <= short.length || !long.includes(short)) continue
      const lr = root(long)
      const sr = root(short)
      if (lr === sr) continue
      const a = seen.get(lr)!.chapters
      const b = seen.get(sr)!.chapters
      if ([...b].some((c) => a.has(c))) continue // 同章出现过 → 是两个人
      parent.set(sr, lr)
      break
    }
  }

  const groups = new Map<string, { chapters: Set<number>; desc: string; descAt: number; display: string; aliases: Set<string> }>()
  for (const [k, v] of seen) {
    const r = root(k)
    const g = groups.get(r) ?? {
      chapters: new Set<number>(),
      desc: '',
      descAt: -1,
      display: seen.get(r)!.display,
      aliases: new Set<string>(),
    }
    v.chapters.forEach((c) => g.chapters.add(c))
    const last = Math.max(...v.chapters)
    if (v.desc && last >= g.descAt) {
      g.desc = v.desc
      g.descAt = last
    }
    if (k !== r) g.aliases.add(v.display)
    groups.set(r, g)
  }

  const ranked = [...groups.entries()]
    .sort((x, y) => y[1].chapters.size - x[1].chapters.size || x[0].localeCompare(y[0]))
    .slice(0, maxNodes)
  const nodes: PersonNode[] = ranked.map(([k, g]) => ({
    id: k,
    name: g.display,
    count: g.chapters.size,
    desc: g.desc.slice(0, 60),
    aliases: [...g.aliases],
  }))

  const chaptersOf = new Map(ranked.map(([k, g]) => [k, g.chapters]))
  const edges: Edge[] = []
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = chaptersOf.get(nodes[i].id)!
      const b = chaptersOf.get(nodes[j].id)!
      let w = 0
      a.forEach((c) => b.has(c) && (w += 1))
      if (w > 0) edges.push({ a: nodes[i].id, b: nodes[j].id, weight: w, label: '' })
    }
  }
  return { nodes, edges }
}

/** 名字（含别称）→ 节点 id */
export function resolver(graph: Graph): (name: string) => string | null {
  const m = new Map<string, string>()
  for (const n of graph.nodes) {
    m.set(norm(n.name), n.id)
    n.aliases.forEach((a) => m.set(norm(a), n.id))
  }
  return (name) => m.get(norm(name)) ?? null
}

/* ---------------- 问模型：他们之间是什么关系 ---------------- */

export interface RelLabel {
  a: string
  b: string
  l: string
}

export function buildRelPrompt(graph: Graph, summaries: string[]): PromptReq {
  const people = graph.nodes
    .map((n) => `${n.name}${n.aliases.length ? `（又称${n.aliases.join('、')}）` : ''}：${n.desc || '—'}`)
    .join('\n')
  const story = summaries.map((s, i) => `${i + 1}. ${s}`).join('\n')
  return {
    system:
      '你是小说阅读助手。只依据给出的人物与各章概括判断人物关系，严禁推测或透露之后的剧情。只输出 JSON，不要任何别的文字。',
    prompt:
      `人物：\n${people}\n\n各章概括（按先后顺序）：\n${story}\n\n` +
      '请输出 JSON：{"r":[{"a":"人物甲","b":"人物乙","l":"关系，2~4 个字，如 师徒 / 夫妻 / 仇敌 / 同伴"}]}。' +
      'a、b 必须是上面「人物」里的名字；只写文中能明确看出的关系，不确定的不要写；最多 24 条。',
    maxTokens: 900,
    temperature: 0.2,
  }
}

export function parseRelations(raw: string): RelLabel[] {
  const j = extractJson(raw) as { r?: unknown } | null
  if (!j || !Array.isArray(j.r)) return []
  const out: RelLabel[] = []
  for (const x of j.r) {
    if (!x || typeof x !== 'object') continue
    const o = x as { a?: unknown; b?: unknown; l?: unknown }
    const a = String(o.a ?? '').trim()
    const b = String(o.b ?? '').trim()
    const l = String(o.l ?? '').trim().slice(0, 6)
    if (a && b && l) out.push({ a, b, l })
    if (out.length >= 24) break
  }
  return out
}

/**
 * 把模型标的关系贴到图上：名字对不上的丢掉、自己和自己的丢掉、同一对只留第一条。
 * 模型标了但同章从没一起出场的一对，也加一条边（权重 0）—— 比如「师父」只在别人口中提起。
 */
export function applyLabels(graph: Graph, labels: RelLabel[]): Graph {
  const find = resolver(graph)
  const edges = graph.edges.map((e) => ({ ...e }))
  const done = new Set<string>()
  for (const r of labels) {
    const a = find(r.a)
    const b = find(r.b)
    if (!a || !b || a === b) continue
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    if (done.has(key)) continue
    done.add(key)
    const e = edges.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a))
    if (e) e.label = r.l
    else edges.push({ a, b, weight: 0, label: r.l })
  }
  return { nodes: graph.nodes, edges }
}

/* ---------------- 布局 ---------------- */

export interface Pos {
  x: number
  y: number
}

/**
 * 力导向布局（Fruchterman–Reingold），结果归一到 [0.06, 0.94]。
 * 起点是确定的圆周、没有随机数：同一份图每次画出来一模一样，不会「刷新一下人物全换位置」。
 */
export function layout(graph: Graph, iterations = 220): Map<string, Pos> {
  const n = graph.nodes.length
  const out = new Map<string, Pos>()
  if (n === 0) return out
  if (n === 1) {
    out.set(graph.nodes[0].id, { x: 0.5, y: 0.5 })
    return out
  }
  const idx = new Map(graph.nodes.map((v, i) => [v.id, i]))
  const px = new Float64Array(n)
  const py = new Float64Array(n)
  graph.nodes.forEach((_, i) => {
    const t = (2 * Math.PI * i) / n
    px[i] = 0.5 + 0.35 * Math.cos(t)
    py[i] = 0.5 + 0.35 * Math.sin(t)
  })
  const k = Math.sqrt(1 / n) * 0.9
  const links = graph.edges
    .map((e) => [idx.get(e.a), idx.get(e.b), Math.min(1 + Math.log2(1 + e.weight), 4)] as const)
    .filter((l): l is readonly [number, number, number] => l[0] !== undefined && l[1] !== undefined)

  for (let it = 0; it < iterations; it++) {
    const t = 0.1 * (1 - it / iterations) + 0.002
    const dx = new Float64Array(n)
    const dy = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let vx = px[i] - px[j]
        let vy = py[i] - py[j]
        let d = Math.hypot(vx, vy)
        if (d < 1e-4) {
          // 完全重合：按下标错开一点，避免除零
          vx = 1e-3 * (i + 1)
          vy = 1e-3 * (j + 1)
          d = Math.hypot(vx, vy)
        }
        const f = (k * k) / d
        dx[i] += (vx / d) * f
        dy[i] += (vy / d) * f
        dx[j] -= (vx / d) * f
        dy[j] -= (vy / d) * f
      }
    }
    for (const [a, b, w] of links) {
      const vx = px[a] - px[b]
      const vy = py[a] - py[b]
      const d = Math.hypot(vx, vy) || 1e-4
      const f = ((d * d) / k) * 0.6 * (w / 2)
      dx[a] -= (vx / d) * f
      dy[a] -= (vy / d) * f
      dx[b] += (vx / d) * f
      dy[b] += (vy / d) * f
    }
    for (let i = 0; i < n; i++) {
      // 轻轻往中心拉，免得孤立的人飞出去
      dx[i] += (0.5 - px[i]) * 0.2
      dy[i] += (0.5 - py[i]) * 0.2
      const d = Math.hypot(dx[i], dy[i]) || 1e-4
      const m = Math.min(d, t)
      px[i] += (dx[i] / d) * m
      py[i] += (dy[i] / d) * m
    }
  }
  const minX = Math.min(...px)
  const maxX = Math.max(...px)
  const minY = Math.min(...py)
  const maxY = Math.max(...py)
  const sx = maxX - minX || 1
  const sy = maxY - minY || 1
  graph.nodes.forEach((v, i) => {
    out.set(v.id, { x: 0.06 + (0.88 * (px[i] - minX)) / sx, y: 0.06 + (0.88 * (py[i] - minY)) / sy })
  })
  return out
}

/* ---------------- 本机缓存（关系标签） ---------------- */

const KEY = (docId: string) => `quill:relations:${docId}`

/** 缓存键：参与的人物 + 章数范围。人物或范围变了，旧标签就不再适用 */
export function relKey(graph: Graph, from: number, to: number): string {
  return `${from}-${to}-${fnv1a32(graph.nodes.map((n) => n.id).join('|'))}`
}

export function loadLabels(docId: string, key: string): RelLabel[] | null {
  try {
    const j = JSON.parse(localStorage.getItem(KEY(docId)) ?? 'null')
    return j && j.key === key && Array.isArray(j.labels) ? (j.labels as RelLabel[]) : null
  } catch {
    return null
  }
}

export function saveLabels(docId: string, key: string, labels: RelLabel[]): void {
  try {
    localStorage.setItem(KEY(docId), JSON.stringify({ key, labels }))
  } catch {
    /* 存不下就下次重新问 */
  }
}

export function clearLabels(docId: string): void {
  try {
    localStorage.removeItem(KEY(docId))
  } catch {
    /* ignore */
  }
}
