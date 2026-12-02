// 文章分析：写完回头看「这篇文章长什么样」。
//
// 对话占比、段落长短节奏、句子长短分布、反复出现的说法（口头禅）。
// 全在本机算，纯逻辑：输入是一段段文字，输出是一份报告，界面层负责画。

export interface Phrase {
  text: string
  count: number
}

export interface Analysis {
  /** 去空白后的总字数 */
  chars: number
  /** 非空段落数 */
  paras: number
  /** 引号里的字占总字数的百分比（整数） */
  dialoguePct: number
  /** 平均段长（字） */
  avgPara: number
  /** 最长的一段：第几段（0 起，指向传入数组的下标）与字数 */
  longestPara: { index: number; len: number } | null
  /** 每段字数（只含非空段，保持顺序）——画节奏条用 */
  paraLens: number[]
  /** 句子总数与平均句长 */
  sentences: number
  avgSentence: number
  /** 句长分布：短（≤10）/ 中（11–30）/ 长（>30）的句子数 */
  sentenceBuckets: { short: number; mid: number; long: number }
  /** 反复出现的说法，按「出现次数 × 长度」从高到低 */
  phrases: Phrase[]
}

const OPEN = new Set(['“', '「', '‘', '『'])
const CLOSE = new Set(['”', '」', '’', '』'])
/** 做词头 / 词尾几乎一定不成词的功能字：「了一个」「的时候」这种跨词边界的片段靠它挡掉 */
const EDGE_STOP = new Set('的了是在我你他她它们这那也就都和与着把被让给对从到而但又还才只很更最将已于之其所以为'.split(''))

/** 反复出现的说法至少出现几次：长文章要求高一点，免得全是巧合 */
export function minCount(chars: number): number {
  return Math.max(4, Math.ceil(chars / 3000))
}

/**
 * 找反复出现的 2~4 字说法。
 * 只在连续汉字里数；词头词尾是功能字的丢掉；
 * 同一个次数下，被更长的说法包住的短片段丢掉（「不知道」出现 6 次，就不再单独报「知道」6 次）。
 */
export function topPhrases(paras: string[], limit = 20): Phrase[] {
  let chars = 0
  const counts = new Map<string, number>()
  for (const p of paras) {
    for (const run of p.match(/[一-鿿]+/g) ?? []) {
      chars += run.length
      for (let n = 2; n <= 4; n++) {
        for (let i = 0; i + n <= run.length; i++) {
          const g = run.slice(i, i + n)
          counts.set(g, (counts.get(g) ?? 0) + 1)
        }
      }
    }
  }
  const min = minCount(chars)
  const cand: Phrase[] = []
  for (const [text, count] of counts) {
    if (count < min) continue
    if (EDGE_STOP.has(text[0]) || EDGE_STOP.has(text[text.length - 1])) continue
    if (new Set(text).size === 1) continue // 「哈哈」「啊啊啊」这类叠字
    cand.push({ text, count })
  }
  // 被更长且次数一样的说法完全包住的，去掉
  const kept = cand.filter(
    (a) => !cand.some((b) => b.text.length > a.text.length && b.count >= a.count && b.text.includes(a.text)),
  )
  kept.sort((x, y) => y.count * y.text.length - x.count * x.text.length || y.count - x.count || (x.text < y.text ? -1 : 1))
  // 同一句话反复出现时，它的各个重叠片段次数都一样（「风雪山神」「雪山神庙」…）；
  // 只留排在最前的那个，别让同一个说法占满整个榜单
  const out: Phrase[] = []
  for (const c of kept) {
    const dup = out.some(
      (a) => a.count === c.count && (a.text.includes(c.text.slice(0, 2)) || a.text.includes(c.text.slice(-2))),
    )
    if (!dup) out.push(c)
    if (out.length >= limit) break
  }
  return out
}

/** 引号里的字数：开引号后到闭引号前，跨段延续（多段连续引语） */
export function dialogueChars(paras: string[]): number {
  let depth = 0
  let n = 0
  for (const p of paras) {
    for (const c of p) {
      if (OPEN.has(c)) depth += 1
      else if (CLOSE.has(c)) depth = Math.max(0, depth - 1)
      else if (depth > 0 && !/\s/.test(c)) n += 1
    }
  }
  return n
}

export function analyze(paras: string[]): Analysis {
  const lens: number[] = []
  let longest: Analysis['longestPara'] = null
  let chars = 0
  paras.forEach((p, index) => {
    const len = p.replace(/\s/g, '').length
    if (len === 0) return
    lens.push(len)
    chars += len
    if (!longest || len > longest.len) longest = { index, len }
  })

  let sentences = 0
  let sentChars = 0
  const b = { short: 0, mid: 0, long: 0 }
  for (const p of paras) {
    for (const s of p.split(/[。！？!?；;…\n]+/)) {
      // 去掉引号等标点后看实际字数；纯标点 / 空的不算一句
      const len = s.replace(/[\s，、：“”‘’「」『』（）《》—,.:"'()]/g, '').length
      if (len === 0) continue
      sentences += 1
      sentChars += len
      if (len <= 10) b.short += 1
      else if (len <= 30) b.mid += 1
      else b.long += 1
    }
  }

  return {
    chars,
    paras: lens.length,
    dialoguePct: chars ? Math.round((dialogueChars(paras) * 100) / chars) : 0,
    avgPara: lens.length ? Math.round(chars / lens.length) : 0,
    longestPara: longest,
    paraLens: lens,
    sentences,
    avgSentence: sentences ? Math.round(sentChars / sentences) : 0,
    sentenceBuckets: b,
    phrases: topPhrases(paras),
  }
}

/** 把很多段压成最多 max 根柱子（每根取这一组里最长的一段），节奏条不至于画几千根 */
export function bucketLens(lens: number[], max = 80): number[] {
  if (lens.length <= max) return lens
  const size = lens.length / max
  const out: number[] = []
  for (let i = 0; i < max; i++) {
    const from = Math.floor(i * size)
    const to = Math.max(from + 1, Math.floor((i + 1) * size))
    out.push(Math.max(...lens.slice(from, to)))
  }
  return out
}
