/**
 * 章节编号整理：中途插章、删章之后，「第十二章」「第十三章」会乱。
 * 只改标题里「第N章」的那个数字，从第一个编号开始往后顺着数；
 * 每个标题保留自己的写法（阿拉伯 / 中文数字），其余文字一个不动。纯函数。
 */

const DIGITS = '零一二三四五六七八九'
const UNIT = ['', '十', '百', '千']

/** 0 < n < 10000 → 中文数字：12 → 十二，105 → 一百零五 */
export function toChinese(n: number): string {
  if (!Number.isInteger(n) || n <= 0 || n >= 10000) return String(n)
  const ds = String(n).split('').map(Number)
  let out = ''
  let zero = false
  ds.forEach((d, i) => {
    const u = ds.length - 1 - i
    if (d === 0) {
      zero = out !== ''
      return
    }
    if (zero) out += '零'
    zero = false
    // 「十」开头的 10–19 不读「一十」
    if (!(d === 1 && u === 1 && out === '')) out += DIGITS[d]
    out += UNIT[u]
  })
  return out
}

/** 中文数字 → 数；认不出返回 null（支持到 9999，「两」当 2） */
export function fromChinese(s: string): number | null {
  if (!s) return null
  const map: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  const unit: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
  let total = 0
  let cur = 0
  let seen = false
  for (const ch of s) {
    if (ch in map) {
      cur = map[ch]
      seen = true
    } else if (ch in unit) {
      total += (cur || (ch === '十' && !seen ? 1 : cur === 0 && seen ? 0 : 1)) * unit[ch]
      cur = 0
      seen = true
    } else return null
  }
  return total + cur
}

const RE = /^(\s*第\s*)([0-9０-９]+|[零〇一二两三四五六七八九十百千]+)(\s*[章回节卷集部篇])/

export type NumStyle = 'arabic' | 'cn'

export interface Parsed {
  prefix: string
  num: number
  style: NumStyle
  /** 数字部分在原标题里的起止下标 */
  start: number
  end: number
}

export function parseChapterTitle(title: string): Parsed | null {
  const m = RE.exec(title)
  if (!m) return null
  const raw = m[2]
  const arabic = /^[0-9０-９]+$/.test(raw)
  const num = arabic ? Number(raw.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))) : fromChinese(raw)
  if (num === null || !(num > 0)) return null
  return { prefix: m[1], num, style: arabic ? 'arabic' : 'cn', start: m[1].length, end: m[1].length + raw.length }
}

export interface Fix {
  /** 第几个标题（下标，对应传入的 titles） */
  index: number
  from: string
  to: string
  start: number
  end: number
}

/** 找出需要改的标题。没有「第N章」的标题原样跳过；编号起点取第一个有编号的标题 */
export function renumber(titles: string[]): Fix[] {
  const fixes: Fix[] = []
  let want: number | null = null
  titles.forEach((t, index) => {
    const p = parseChapterTitle(t)
    if (!p) return
    if (want === null) want = p.num
    if (p.num !== want) {
      const to = p.style === 'arabic' ? String(want) : toChinese(want)
      fixes.push({ index, from: t.slice(p.start, p.end), to, start: p.start, end: p.end })
    }
    want += 1
  })
  return fixes
}
