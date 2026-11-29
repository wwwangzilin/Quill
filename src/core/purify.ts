/**
 * 净化规则：阅读时把正文里讨厌的东西去掉 —— 扒来的小说满是「请记住本站网址」、
 * 水印、整行广告、错别字。
 *
 * **不改原文**：规则只作用于「显示出来的那份」，文件和 git 里的原文一个字不动，
 * 规则关掉就恢复原样。（朗读、全书搜索走的也是显示出来的那份，所以广告不会被念出来。）
 *
 * 两种规则：
 *   · 替换文字（replace）：把匹配到的文字换成别的（换成空就是删掉）
 *   · 删除整行（dropLine）：这一行 / 这一段里只要出现匹配，整段都不显示
 * 查找可以是普通文字，也可以是正则（正则的替换里能用 $1 引用分组）。
 *
 * 本文件是纯逻辑，不依赖 React / Tauri，node 下可测。
 */
import type { JSONContent } from '@tiptap/core'

export type PurifyMode = 'replace' | 'dropLine'

export interface PurifyRule {
  id: string
  /** 备注，给人看的；可空 */
  name: string
  find: string
  replace: string
  regex: boolean
  mode: PurifyMode
  /** 'all' 对所有书生效；'book' 只对 book 这一本 */
  scope: 'all' | 'book'
  book?: string
  on: boolean
}

export interface CompiledRule {
  mode: PurifyMode
  /** 带 g 标志，用于替换 */
  re: RegExp
  replace: string
  /** 正则规则：替换里的 $1 有意义；普通文字规则：$ 就是 $ */
  regexMode: boolean
}

/** 查找内容的最大长度：规则是人手写的，太长多半是粘错了，也限制一下正则的体量 */
export const MAX_FIND = 200

export function newRuleId(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 校验一条规则，返回错误提示；没问题返回 null。
 *
 * 会挡掉「能匹配空串」的规则：替换会在每个字符之间插东西，删行则会把所有行都删光，
 * 这几乎一定是手滑（比如写了 `a*`）。
 */
export function validateRule(r: Pick<PurifyRule, 'find' | 'regex' | 'mode'>): string | null {
  if (!r.find) return '请填写要查找的内容'
  if (r.find.length > MAX_FIND) return `查找内容太长了（最多 ${MAX_FIND} 个字符）`
  if (r.regex) {
    let re: RegExp
    try {
      re = new RegExp(r.find)
    } catch (e) {
      return '正则写得不对：' + (e instanceof Error ? e.message.replace(/^Invalid regular expression: /, '') : String(e))
    }
    if (re.test('')) return '这个正则能匹配空内容，会把整篇都改乱——请写得具体一些'
  }
  return null
}

export function compileRule(r: PurifyRule): CompiledRule | null {
  if (!r.on || validateRule(r)) return null
  const re = new RegExp(r.regex ? r.find : escapeRe(r.find), 'g')
  return { mode: r.mode, re, replace: r.replace, regexMode: r.regex }
}

/** 对当前这本书生效的规则：所有书通用的 + 只针对这一本的 */
export function compileFor(rules: PurifyRule[], docId: string): CompiledRule[] {
  const out: CompiledRule[] = []
  for (const r of rules) {
    if (r.scope === 'book' && r.book !== docId) continue
    const c = compileRule(r)
    if (c) out.push(c)
  }
  return out
}

function lineDropped(text: string, rules: CompiledRule[]): boolean {
  for (const r of rules) {
    if (r.mode !== 'dropLine') continue
    r.re.lastIndex = 0
    if (r.re.test(text)) {
      r.re.lastIndex = 0
      return true
    }
  }
  return false
}

function replaceIn(text: string, rules: CompiledRule[]): string {
  let t = text
  for (const r of rules) {
    if (r.mode !== 'replace') continue
    r.re.lastIndex = 0
    // 普通文字规则里 $ 没有特殊含义，用函数形式避免 "$&" 之类被展开；正则规则允许 $1
    t = r.regexMode ? t.replace(r.re, r.replace) : t.replace(r.re, () => r.replace)
  }
  return t
}

/** 处理一段纯文本（超大文档按章取回来的原文）：按行，删行规则整行丢掉，替换规则逐行替换 */
export function purifyText(text: string, rules: CompiledRule[]): string {
  if (!rules.length || !text) return text
  const out: string[] = []
  for (const line of text.split('\n')) {
    if (lineDropped(line, rules)) continue
    out.push(replaceIn(line, rules))
  }
  return out.join('\n')
}

/** 一个块里所有文字拼起来 */
function flat(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? ''
  return (node.content ?? []).map(flat).join('')
}

const hasInline = (n: JSONContent) => (n.content ?? []).some((c) => c.type === 'text' || c.type === 'hardBreak')

function purifyNode(node: JSONContent, rules: CompiledRule[]): JSONContent | null {
  // 带行内内容的块（段落 / 标题）：先看整段该不该删，再逐个文字节点替换
  if (hasInline(node)) {
    if (lineDropped(flat(node), rules)) return null
    const content = (node.content ?? [])
      .map((c) => (c.type === 'text' ? { ...c, text: replaceIn(c.text ?? '', rules) } : c))
      // 替换成空了的文字节点不能留着（ProseMirror 不允许空文本节点）
      .filter((c) => c.type !== 'text' || (c.text ?? '') !== '')
    return { ...node, content }
  }
  // 容器（引用 / 列表 / 表格 …）：递归；删光了就连容器一起删
  if (node.content?.length) {
    const content = node.content.map((c) => purifyNode(c, rules)).filter((c): c is JSONContent => c !== null)
    return content.length ? { ...node, content } : null
  }
  return node
}

/**
 * 处理解析好的文档。没有任何规则时原样返回（同一个引用，调用方的 useMemo 不会白白失效）。
 */
export function purifyDoc(doc: JSONContent, rules: CompiledRule[]): JSONContent {
  if (!rules.length || !doc.content?.length) return doc
  const content = doc.content.map((n) => purifyNode(n, rules)).filter((n): n is JSONContent => n !== null)
  return { ...doc, content }
}

/** 这些规则在一段文字上会命中多少处（给「试一试」用）：删行按行数，替换按匹配次数 */
export function countHits(text: string, rules: CompiledRule[]): { dropped: number; replaced: number } {
  let dropped = 0
  let replaced = 0
  for (const line of text.split('\n')) {
    if (lineDropped(line, rules)) {
      dropped += 1
      continue
    }
    for (const r of rules) {
      if (r.mode !== 'replace') continue
      r.re.lastIndex = 0
      replaced += (line.match(r.re) ?? []).length
      r.re.lastIndex = 0
    }
  }
  return { dropped, replaced }
}

/* ---------------- 常用规则（一键添加，添加即启用，随时可关） ---------------- */

export interface Preset {
  name: string
  find: string
  replace: string
  regex: boolean
  mode: PurifyMode
  /** 给人看的一句话说明 */
  hint: string
}

export const PRESETS: Preset[] = [
  {
    name: '删除含网址的行',
    find: '(https?://|www\\.)\\S+',
    replace: '',
    regex: true,
    mode: 'dropLine',
    hint: '扒来的小说里，带网址的整行基本都是广告 / 水印',
  },
  {
    name: '去掉行首的空格缩进',
    find: '^[\\u3000 \\t]+',
    replace: '',
    regex: true,
    mode: 'replace',
    hint: '用阅读器自带的「首行缩进」，不会和文本里的空格叠加成两层',
  },
  {
    name: '删除「请记住本站」类提示',
    find: '(请记住|记住)本(站|书|文)?.{0,20}(网址|域名|地址)',
    replace: '',
    regex: true,
    mode: 'dropLine',
    hint: '常见的站点提示语，整行删掉',
  },
  {
    name: '去掉文中的零宽字符',
    find: '[\\u200b-\\u200d\\u2060\\ufeff]+',
    replace: '',
    regex: true,
    mode: 'replace',
    hint: '有的站点用它做隐形水印，肉眼看不见但会干扰搜索和朗读',
  },
]

export function ruleFromPreset(p: Preset, scope: 'all' | 'book', book?: string): PurifyRule {
  return {
    id: newRuleId(),
    name: p.name,
    find: p.find,
    replace: p.replace,
    regex: p.regex,
    mode: p.mode,
    scope,
    book: scope === 'book' ? book : undefined,
    on: true,
  }
}

/* ---------------- 本机存取 ---------------- */

const KEY = 'quill:purify-rules'

export function loadRules(): PurifyRule[] {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(j)) return []
    return j.filter(
      (r): r is PurifyRule =>
        r && typeof r === 'object' && typeof r.id === 'string' && typeof r.find === 'string' && (r.mode === 'replace' || r.mode === 'dropLine'),
    )
  } catch {
    return []
  }
}

export function saveRules(rules: PurifyRule[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(rules))
  } catch {
    /* 存不下就下次再设 */
  }
}
