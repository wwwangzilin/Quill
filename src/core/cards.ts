// 设定卡：人物、地点、物品……写长篇时「他眼睛是什么颜色来着」的备忘。
//
// 整个文档库共用一份（设定不属于某一章）。写到名字时，鼠标停上去就能看到卡片；
// 卡片里填的「容易写错的写法」会自动并进文稿体检，写错就提醒。
// 纯逻辑：匹配、去重、与体检词表联动；存取走 storage.cards / setCards。

export const CARD_KINDS = ['人物', '地点', '物品', '其他'] as const

export interface Card {
  id: string
  name: string
  kind: string
  aliases: string[]
  /** 容易写错的写法 */
  wrongs: string[]
  note: string
  created: number
}

export const MAX_CARDS = 300
export const MAX_NOTE = 400

export function newCardId(): string {
  return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

/** 「张真人，老张、张三丰」→ ['张真人','老张','张三丰']：逗号 / 顿号 / 分号 / 换行分隔，去重，去掉与自己同名的 */
export function parseList(input: string, self = ''): string[] {
  const out: string[] = []
  for (const raw of input.split(/[,，、;；\n]+/)) {
    const t = raw.trim().slice(0, 30)
    if (t && t !== self && !out.includes(t)) out.push(t)
    if (out.length >= 12) break
  }
  return out
}

/** 保存前整理：名字必填、列表去重、备注限长 */
export function cleanCard(c: Card): Card | null {
  const name = c.name.trim().slice(0, 30)
  if (!name) return null
  return {
    ...c,
    name,
    kind: c.kind.trim() || '其他',
    aliases: c.aliases.map((a) => a.trim()).filter((a, i, arr) => a && a !== name && arr.indexOf(a) === i),
    wrongs: c.wrongs.map((a) => a.trim()).filter((a, i, arr) => a && a !== name && arr.indexOf(a) === i),
    note: c.note.trim().slice(0, MAX_NOTE),
  }
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export interface Matcher {
  /** 在一段文字里找出所有提到的卡：[起, 止) 与对应的卡 */
  find: (text: string) => { start: number; end: number; card: Card }[]
}

/** 名字和别称合起来编成一个正则，长的优先（「张三丰」先于「张三」）；同一个称呼属于多张卡时，先建的卡优先 */
export function buildMatcher(cards: Card[]): Matcher | null {
  const owner = new Map<string, Card>()
  const sorted = [...cards].sort((a, b) => a.created - b.created)
  for (const c of sorted) {
    for (const n of [c.name, ...c.aliases]) {
      if (n && !owner.has(n)) owner.set(n, c)
    }
  }
  const keys = [...owner.keys()].sort((a, b) => b.length - a.length)
  if (!keys.length) return null
  const re = new RegExp(keys.map(esc).join('|'), 'g')
  return {
    find(text) {
      const out: { start: number; end: number; card: Card }[] = []
      re.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = re.exec(text))) {
        if (!m[0]) {
          re.lastIndex += 1
          continue
        }
        out.push({ start: m.index, end: m.index + m[0].length, card: owner.get(m[0])! })
      }
      return out
    },
  }
}

/** 下标 offset 落在哪张卡的名字上；没有返回 null（悬停提示用） */
export function cardAt(matcher: Matcher | null, text: string, offset: number): Card | null {
  if (!matcher) return null
  for (const h of matcher.find(text)) {
    if (offset >= h.start && offset < h.end) return h.card
    if (h.start > offset) break
  }
  return null
}

/** 这几段文字里每张卡出现了多少次（没出现的不返回），按次数从多到少 */
export function mentionCounts(paras: string[], cards: Card[]): { card: Card; count: number }[] {
  const m = buildMatcher(cards)
  if (!m) return []
  const n = new Map<string, { card: Card; count: number }>()
  for (const p of paras) {
    for (const h of m.find(p)) {
      const cur = n.get(h.card.id) ?? { card: h.card, count: 0 }
      cur.count += 1
      n.set(h.card.id, cur)
    }
  }
  return [...n.values()].sort((a, b) => b.count - a.count || a.card.name.localeCompare(b.card.name, 'zh'))
}

/** 卡片里填的「容易写错的写法」→ 体检的「错写=正写」词表 */
export function cardTerms(cards: Card[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const c of cards) for (const w of c.wrongs) if (w && w !== c.name && !(w in out)) out[w] = c.name
  return out
}

/** 把手写词表和设定卡词表合起来；两边都有同一个错写时，以手写的为准 */
export function mergeTerms(manual: Record<string, string>, fromCards: Record<string, string>): Record<string, string> {
  return { ...fromCards, ...manual }
}

export function filterCards(cards: Card[], q: string, kind: string): Card[] {
  const s = q.trim().toLowerCase()
  return cards.filter((c) => {
    if (kind !== 'all' && c.kind !== kind) return false
    if (!s) return true
    return [c.name, ...c.aliases, c.note].some((t) => t.toLowerCase().includes(s))
  })
}

/** 导出为 Markdown：给人看 / 贴进别处 */
export function cardsToMarkdown(cards: Card[]): string {
  const lines = ['# 设定集', '']
  const kinds = [...new Set(cards.map((c) => c.kind))]
  for (const k of kinds) {
    lines.push(`## ${k}`, '')
    for (const c of cards.filter((x) => x.kind === k)) {
      lines.push(`### ${c.name}`)
      if (c.aliases.length) lines.push(`别称：${c.aliases.join('、')}`)
      if (c.note) lines.push('', c.note)
      lines.push('')
    }
  }
  return lines.join('\n').trimEnd() + '\n'
}
