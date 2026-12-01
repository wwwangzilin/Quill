// 排版整理：把粘贴来的、不同来源拼起来的中文文字，一次性整成统一的样子。
//
// 每条规则只做「几乎没有争议」的替换，并且全部可以单独开关：
// 拿不准的（比如中英文之间要不要空格，各家习惯不同）默认关着。
// 代码块和行内代码原样不动。纯逻辑，对接编辑器的部分在界面层。
import type { JSONContent } from '@tiptap/react'

export type QuoteStyle = 'off' | 'curly' | 'corner'
export type BlankMode = 'off' | 'collapse' | 'remove'

export interface TypesetOptions {
  /** 汉字后面的半角 , ; ? ! : . → 全角 */
  fullwidth: boolean
  /** ... / 。。。 / … → …… */
  ellipsis: boolean
  /** -- / — → —— */
  dash: boolean
  /** 引号风格：curly = “ ”，corner = 「 」『 』 */
  quotes: QuoteStyle
  /** 去掉每段末尾多余的空白 */
  trimEnd: boolean
  /** 去掉每段开头的空格 / 全角空格（网文常见的首行缩进） */
  stripIndent: boolean
  /** 汉字与英文 / 数字之间补一个空格 */
  spaceCjk: boolean
  /** 空段落：collapse = 连续的只留一个，remove = 全删 */
  blank: BlankMode
}

export const DEFAULT_OPTIONS: TypesetOptions = {
  fullwidth: true,
  ellipsis: true,
  dash: true,
  quotes: 'curly',
  trimEnd: true,
  stripIndent: false,
  spaceCjk: false,
  blank: 'collapse',
}

export type RuleId = keyof Omit<TypesetOptions, never>
export type Stats = Partial<Record<RuleId, number>>

export const RULE_LABEL: Record<RuleId, string> = {
  fullwidth: '半角标点 → 全角',
  ellipsis: '省略号规范为 ……',
  dash: '破折号规范为 ——',
  quotes: '引号',
  trimEnd: '去掉段末空白',
  stripIndent: '去掉行首缩进',
  spaceCjk: '中英文之间加空格',
  blank: '空段落',
}

const HAN = '\\u4e00-\\u9fff'
const isHan = (c: string | undefined) => !!c && /[一-鿿]/.test(c)

/** 汉字，或者这段中文里的引号 / 括号：省略号、破折号贴着它们时也该当作中文用法 */
const cnNear = (c: string | undefined, hanContext: boolean) =>
  isHan(c) || (hanContext && !!c && /["“”‘’「」『』（）]/.test(c))

interface BlockState {
  /** 当前段里直引号开了没有 */
  quoteOpen: boolean
}

function bump(stats: Stats, k: RuleId, n: number) {
  if (n > 0) stats[k] = (stats[k] ?? 0) + n
}

const FULL: Record<string, string> = { ',': '，', ';': '；', '?': '？', '!': '！', ':': '：', '.': '。' }

/**
 * 整理一段文字。`first` / `last` 表示这是该段的第一个 / 最后一个文字节点
 * （去缩进只管开头，去段末空白只管结尾）。
 */
export function typesetText(text: string, o: TypesetOptions, st: BlockState, stats: Stats, first = true, last = true): string {
  let t = text
  const hanContext = /[\u4e00-\u9fff]/.test(text)

  if (o.stripIndent && first) {
    const m = /^[ 　\t]+/.exec(t)
    if (m) {
      t = t.slice(m[0].length)
      bump(stats, 'stripIndent', 1)
    }
  }
  if (o.trimEnd && last) {
    const m = /[ 　\t]+$/.exec(t)
    if (m) {
      t = t.slice(0, t.length - m[0].length)
      bump(stats, 'trimEnd', 1)
    }
  }

  if (o.ellipsis) {
    let n = 0
    t = t.replace(/\.{3,}|。{3,}|…+/g, (m, i: number) => {
      // 纯英文里的 "..." 不动：前后得有汉字（或本来就是 …）
      if (m[0] === '.' && !cnNear(t[i - 1], hanContext) && !cnNear(t[i + m.length], hanContext)) return m
      if (m === '……') return m
      n += 1
      return '……'
    })
    bump(stats, 'ellipsis', n)
  }

  if (o.dash) {
    let n = 0
    t = t.replace(/-{2,}|—+/g, (m, i: number) => {
      if (m === '——') return m
      if (m[0] === '-' && !cnNear(t[i - 1], hanContext) && !cnNear(t[i + m.length], hanContext)) return m
      if (m[0] === '—' && m.length === 1 && !cnNear(t[i - 1], hanContext) && !cnNear(t[i + 1], hanContext)) return m
      n += 1
      return '——'
    })
    bump(stats, 'dash', n)
  }

  if (o.fullwidth) {
    let n = 0
    t = t.replace(/([,;?!:.])/g, (m, c: string, i: number) => {
      const prev = t[i - 1]
      // 紧跟在汉字后，或者紧跟在收尾的引号 / 括号后（「走吧」,）且这段本来就是中文
      if (!(isHan(prev) || (hanContext && prev !== undefined && /["”’」』）】》]/.test(prev)))) return m
      const next = t[i + 1]
      // 冒号只在后面是空白 / 汉字 / 引号时才换（10:30 这种不动）；句点只在行尾或空白前换（v1.2 不动）
      if (c === ':' && !(next === undefined || /[\s一-鿿“「]/.test(next))) return m
      if (c === '.' && !(next === undefined || /\s/.test(next))) return m
      n += 1
      return FULL[c]
    })
    bump(stats, 'fullwidth', n)
  }

  if (o.quotes !== 'off') {
    let n = 0
    if (o.quotes === 'curly') {
      // 只处理这一段里确有汉字的直引号，纯英文里的 " 不碰
      t = t.replace(/"/g, (m) => {
        if (!hanContext && !st.quoteOpen) return m // 纯英文段落里的 " 不碰
        const open = !st.quoteOpen
        st.quoteOpen = open
        n += 1
        return open ? '“' : '”'
      })
    } else {
      t = t.replace(/["“”‘’]/g, (m) => {
        n += 1
        if (m === '"') {
          if (!hanContext && !st.quoteOpen) {
            n -= 1
            return m
          }
          const open = !st.quoteOpen
          st.quoteOpen = open
          return open ? '「' : '」'
        }
        return { '“': '「', '”': '」', '‘': '『', '’': '』' }[m] as string
      })
    }
    bump(stats, 'quotes', n)
  }

  if (o.spaceCjk) {
    let n = 0
    // 用前瞻而不是一个正则吃两边：「写3个」里的「3」同时要和前后的汉字隔开
    t = t.replace(new RegExp(`[${HAN}](?=[A-Za-z0-9])|[A-Za-z0-9](?=[${HAN}])`, 'g'), (m) => {
      n += 1
      return m + ' '
    })
    bump(stats, 'spaceCjk', n)
  }
  return t
}

const SKIP_NODES = new Set(['codeBlock'])

const isEmptyPara = (n: JSONContent) =>
  n.type === 'paragraph' && !(n.content ?? []).some((c) => c.type !== 'text' || (c.text ?? '').trim() !== '')

function walkBlock(node: JSONContent, o: TypesetOptions, stats: Stats): JSONContent {
  if (node.type && SKIP_NODES.has(node.type)) return node
  const kids = node.content
  if (!kids?.length) return node
  // 文本块：直接子节点里有文字
  if (kids.some((k) => k.type === 'text')) {
    const st: BlockState = { quoteOpen: false }
    const textIdx = kids.map((k, i) => (k.type === 'text' ? i : -1)).filter((i) => i >= 0)
    const firstI = textIdx[0]
    const lastI = textIdx[textIdx.length - 1]
    let changed = false
    const next = kids.map((k, i) => {
      if (k.type !== 'text' || !k.text) return k
      if (k.marks?.some((m) => m.type === 'code')) return k
      const out = typesetText(k.text, o, st, stats, i === firstI, i === lastI)
      if (out === k.text) return k
      changed = true
      return { ...k, text: out }
    })
    return changed ? { ...node, content: next } : node
  }
  let changed = false
  let next = kids.map((k) => {
    const r = walkBlock(k, o, stats)
    if (r !== k) changed = true
    return r
  })
  // 空段落只在能当「列表式」直接子节点时处理（顶层 / 引用里）
  if (o.blank !== 'off') {
    const out: JSONContent[] = []
    let prevBlank = false
    let dropped = 0
    for (const k of next) {
      const blank = isEmptyPara(k)
      if (blank && (o.blank === 'remove' || prevBlank)) {
        dropped += 1
        prevBlank = true
        continue
      }
      prevBlank = blank
      out.push(k)
    }
    if (dropped) {
      bump(stats, 'blank', dropped)
      next = out
      changed = true
    }
  }
  return changed ? { ...node, content: next } : node
}

export interface TypesetResult {
  doc: JSONContent
  stats: Stats
  /** 总共改了多少处 */
  total: number
}

/** 整篇整理。没有任何改动时 doc 就是传进来的同一个引用 */
export function typesetDoc(doc: JSONContent, o: TypesetOptions): TypesetResult {
  const stats: Stats = {}
  const out = walkBlock(doc, o, stats)
  const total = Object.values(stats).reduce((a, b) => a + (b ?? 0), 0)
  return { doc: total ? out : doc, stats, total }
}

const KEY = 'quill:typeset-opts'

export function loadOptions(): TypesetOptions {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<TypesetOptions>
    const q = j.quotes
    const b = j.blank
    return {
      fullwidth: j.fullwidth ?? DEFAULT_OPTIONS.fullwidth,
      ellipsis: j.ellipsis ?? DEFAULT_OPTIONS.ellipsis,
      dash: j.dash ?? DEFAULT_OPTIONS.dash,
      quotes: q === 'off' || q === 'curly' || q === 'corner' ? q : DEFAULT_OPTIONS.quotes,
      trimEnd: j.trimEnd ?? DEFAULT_OPTIONS.trimEnd,
      stripIndent: j.stripIndent ?? DEFAULT_OPTIONS.stripIndent,
      spaceCjk: j.spaceCjk ?? DEFAULT_OPTIONS.spaceCjk,
      blank: b === 'off' || b === 'collapse' || b === 'remove' ? b : DEFAULT_OPTIONS.blank,
    }
  } catch {
    return DEFAULT_OPTIONS
  }
}

export function saveOptions(o: TypesetOptions): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(o))
  } catch {
    /* 存不下就下次再选 */
  }
}
