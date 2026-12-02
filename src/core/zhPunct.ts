/**
 * 中文标点与排版的纯逻辑（不碰 DOM / 编辑器，方便测试）。两处用它：
 *   · 输入时的智能标点（editor/smartPunct.ts）：打 " 变成成对的 “ ”，... 变 ……，-- 变 ——
 *   · 一键整理排版（editor/tidy.ts）：把粘贴来的半角标点、段首空格、字间空格一次理顺
 *
 * 原则是「宁可不动，也别改错」：每条规则都要有中文语境才触发 ——
 * 英文句子里的 "..."、小数点、网址、时间（12:30）、代码都不碰。
 */

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

/** 汉字（含扩展 A 与兼容区） */
export function isCjk(ch: string | undefined): boolean {
  return !!ch && CJK_RE.test(ch)
}

/** 中文标点：全角逗号句号、引号、括号、书名号、省略号、破折号 */
const ZH_PUNCT = '，。、；：？！“”‘’（）【】《》〈〉「」『』…—～·'
export function isZhPunct(ch: string | undefined): boolean {
  return !!ch && ZH_PUNCT.includes(ch)
}

/** 「中文语境」：汉字或中文标点 */
export function isZh(ch: string | undefined): boolean {
  return isCjk(ch) || isZhPunct(ch)
}

const isLatinOrDigit = (ch: string | undefined) => !!ch && /[A-Za-z0-9]/.test(ch)

/* ------------------------------------------------------------------ */
/* 输入时：该用哪个引号 / 省略号                                        */
/* ------------------------------------------------------------------ */

/**
 * 输入引号时用开引号还是闭引号：看光标前（同一段内）还有没有没配上的开引号。
 * 比「看前一个字符」可靠：他说：“你好，”他笑了 —— 逗号后面既可能是开也可能是闭。
 *
 * 单引号多一层：英文撇号（don't）长得和闭单引号一样，前面紧挨字母 / 数字的 ’
 * 当撇号处理，既不算「配上了一个开引号」，输入时也直接给 ’。
 */
export function pickQuote(before: string, kind: 'double' | 'single'): string {
  if (kind === 'double') {
    let open = 0
    let close = 0
    for (const ch of before) {
      if (ch === '“') open += 1
      else if (ch === '”') close += 1
    }
    return open > close ? '”' : '“'
  }
  // 撇号：前面紧挨字母 / 数字，当 ’ 用
  if (isLatinOrDigit(before[before.length - 1])) return '’'
  let open = 0
  let close = 0
  for (let i = 0; i < before.length; i += 1) {
    const ch = before[i]
    if (ch === '‘') open += 1
    else if (ch === '’' && !isLatinOrDigit(before[i - 1])) close += 1
  }
  return open > close ? '’' : '‘'
}

/**
 * ... 该变成中文的 ……（两个）还是英文的 …（一个）：
 * 前面是汉字 / 中文标点 / 段首就用中文的，前面是英文字母就不动。返回 null 表示不转换。
 */
export function pickEllipsis(prev: string): string | null {
  if (prev === '' || isZh(prev)) return '……'
  return null
}

/* ------------------------------------------------------------------ */
/* 一键整理                                                             */
/* ------------------------------------------------------------------ */

export interface TidyStats {
  /** 半角标点 → 全角（，。？！：；与括号） */
  punct: number
  /** ... / 。。。 → …… */
  ellipsis: number
  /** -- / 单个 — → —— */
  dash: number
  /** 直引号 → 成对的弯引号 */
  quotes: number
  /** 去掉的 / 合并的空格 */
  spaces: number
  /** 去掉的段首缩进空格 */
  lead: number
}

export const emptyStats = (): TidyStats => ({ punct: 0, ellipsis: 0, dash: 0, quotes: 0, spaces: 0, lead: 0 })
export const totalChanges = (s: TidyStats): number => s.punct + s.ellipsis + s.dash + s.quotes + s.spaces + s.lead

/** 行内「不透明」节点（行内代码、链接、图片、硬换行……）在虚拟串里的占位符：不是空格、不是汉字 */
const OPAQUE = '\u0001'

const HALF_TO_FULL: Record<string, string> = { ',': '，', '.': '。', '?': '？', '!': '！', ':': '：', ';': '；' }
/** 这些字符后面跟半角标点，说明标点是接在中文句子后面的（如 他说：“好。”,） */
const CLOSERS = '”’）】》」』'

const isSpace = (ch: string | undefined) => ch === ' ' || ch === '\t' || ch === '\u00a0'

/**
 * 整理一个文本块（段落 / 标题）里的文字。
 *
 * parts 是这个块里按顺序排列的行内片段：字符串是可以改的文字，null 是不能碰的
 * 行内节点（代码 / 链接 / 图片）。返回同样长度的数组，null 原样保留。
 * 把它们拼成一个虚拟串再逐字处理，规则才看得到跨片段的上下文
 * （比如「**强调**，」里逗号前面的汉字在另一个加粗片段里）。
 */
export function tidyBlock(parts: (string | null)[]): { parts: (string | null)[]; stats: TidyStats } {
  const stats = emptyStats()
  // 虚拟串 + 每个字符属于哪个片段
  let S = ''
  const owner: number[] = []
  parts.forEach((p, idx) => {
    const t = p === null ? OPAQUE : p
    S += t
    for (let i = 0; i < t.length; i += 1) owner.push(idx)
  })
  const hasCjk = isCjk2(S)

  const out: { ch: string; seg: number }[] = []
  const outText = () => out.map((o) => o.ch).join('')
  const prevOut = () => (out.length ? out[out.length - 1].ch : '')
  const push = (ch: string, seg: number) => {
    for (const c of ch) out.push({ ch: c, seg })
  }

  let i = 0
  while (i < S.length) {
    const ch = S[i]
    const seg = owner[i]

    /* ---- 空白 ---- */
    // 段首的全角空格也算缩进（Quill 有自己的首行缩进设置，粘贴来的 　　 是多余的）
    const atStart = out.length === 0
    const isWs = (c: string | undefined) => isSpace(c) || (atStart && c === '\u3000')
    if (isWs(ch)) {
      let j = i
      while (j < S.length && isWs(S[j])) j += 1
      const run = S.slice(i, j)
      const prev = prevOut()
      const next = S[j]
      if (atStart) {
        stats.lead += run.length
      } else if (next === undefined) {
        stats.spaces += run.length // 段尾的空格
      } else if (isZh(prev) && isZh(next)) {
        stats.spaces += run.length // 汉字之间的空格
      } else {
        push(' ', seg)
        if (run !== ' ') stats.spaces += 1 // 连续空格 / 制表符 / 不换行空格 → 一个普通空格
      }
      i = j
      continue
    }

    /* ---- 省略号：... / 。。。 / ………… ---- */
    if (ch === '.' || ch === '。' || ch === '…') {
      let j = i
      while (j < S.length && S[j] === ch) j += 1
      const n = j - i
      const prev = prevOut()
      const next = S[j]
      if (ch === '。' && n >= 3) {
        push('……', seg)
        stats.ellipsis += 1
        i = j
        continue
      }
      if (ch === '.' && n >= 3 && (isZh(prev) || isCjk(next))) {
        push('……', seg)
        stats.ellipsis += 1
        i = j
        continue
      }
      if (ch === '…' && n >= 3) {
        push('……', seg)
        stats.ellipsis += 1
        i = j
        continue
      }
      // 单个 . 走下面的句号规则；其余原样
      if (!(ch === '.' && n === 1)) {
        push(S.slice(i, j), seg)
        i = j
        continue
      }
    }

    /* ---- 破折号：-- → ——；汉字之间孤零零的 — → —— ---- */
    if (ch === '-') {
      let j = i
      while (j < S.length && S[j] === '-') j += 1
      const n = j - i
      const prev = prevOut()
      const next = S[j]
      if (n === 2 && (isZh(prev) || isCjk(next))) {
        push('——', seg)
        stats.dash += 1
        i = j
        continue
      }
      push(S.slice(i, j), seg) // 单个 - / --- 以上（分割线、负号、列表）不动
      i = j
      continue
    }
    if (ch === '—') {
      let j = i
      while (j < S.length && S[j] === '—') j += 1
      if (j - i === 1 && isCjk(prevOut()) && isCjk(S[j])) {
        push('——', seg)
        stats.dash += 1
      } else {
        push(S.slice(i, j), seg)
      }
      i = j
      continue
    }

    /* ---- 直引号 → 弯引号（整块里有汉字才动，纯英文段落别碰） ---- */
    if ((ch === '"' || ch === "'") && hasCjk) {
      const q = pickQuote(outText(), ch === '"' ? 'double' : 'single')
      // 英文撇号（don't）留着 ASCII 就好，不值得算一处修改
      if (ch === "'" && isLatinOrDigit(prevOut())) {
        push(ch, seg)
      } else {
        push(q, seg)
        stats.quotes += 1
      }
      i += 1
      continue
    }

    /* ---- 半角标点 → 全角：只在紧跟汉字 / 中文收尾标点之后，且后面不是字母数字 ---- */
    if (ch in HALF_TO_FULL) {
      const prev = prevOut()
      const next = S[i + 1]
      const afterZh = isCjk(prev) || CLOSERS.includes(prev)
      const nextOk = next === undefined || isSpace(next) || isZh(next) || next === OPAQUE || next === '"' || next === "'"
      if (afterZh && nextOk) {
        push(HALF_TO_FULL[ch], seg)
        stats.punct += 1
        i += 1
        continue
      }
    }

    /* ---- 括号：( 后面是汉字、) 前面是汉字，才换成全角 ---- */
    if (ch === '(' && isCjk(S[i + 1])) {
      push('（', seg)
      stats.punct += 1
      i += 1
      continue
    }
    if (ch === ')' && isCjk(prevOut())) {
      push('）', seg)
      stats.punct += 1
      i += 1
      continue
    }

    push(ch, seg)
    i += 1
  }

  // 按片段拆回去；占位符丢掉，null 片段原样返回
  const bySeg: string[] = parts.map(() => '')
  for (const o of out) if (o.ch !== OPAQUE) bySeg[o.seg] += o.ch
  const result = parts.map((p, idx) => (p === null ? null : bySeg[idx]))
  return { parts: result, stats }
}

function isCjk2(s: string): boolean {
  return CJK_RE.test(s)
}
