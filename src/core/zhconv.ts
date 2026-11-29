// 简繁转换：阅读时按「显示」转，原文不动。纯逻辑，字典数据由调用方传入（界面按需懒加载）。
//
// 先按词（最长匹配，处理「头发→頭髮」「后面→後面」这类一字多译），再按字。
// 只收「转换前后长度相同」的条目：这样转换不改变任何文字下标，
// 书签 / 朗读进度 / 搜索命中的位置不会错位。
import type { JSONContent } from '@tiptap/react'

export type ZhMode = 'off' | 's2t' | 't2s'
export type ZhFn = (text: string) => string

export interface ZhData {
  chars: string
  phrases: string
}

const KEY = 'quill:zh-mode'

function parse(s: string): [string, string][] {
  const out: [string, string][] = []
  for (const e of s.split('|')) {
    const i = e.indexOf(' ')
    if (i <= 0) continue
    const k = e.slice(0, i)
    const v = e.slice(i + 1)
    if (k.length === v.length) out.push([k, v])
  }
  return out
}

export function buildConverter(data: ZhData): ZhFn {
  const chars = new Map<string, string>()
  for (const [k, v] of parse(data.chars)) if (k.length === 1) chars.set(k, v)
  // 词表：首字 → 可能的长度（从长到短），再按词查值
  const phrases = new Map<string, string>()
  const lens = new Map<string, number[]>()
  for (const [k, v] of parse(data.phrases)) {
    if (k.length < 2) continue
    phrases.set(k, v)
    const first = k[0]
    const l = lens.get(first)
    if (!l) lens.set(first, [k.length])
    else if (!l.includes(k.length)) l.push(k.length)
  }
  for (const l of lens.values()) l.sort((a, b) => b - a)

  return (text: string): string => {
    let out = ''
    const n = text.length
    for (let i = 0; i < n; ) {
      const c = text[i]
      const l = lens.get(c)
      if (l) {
        let hit = false
        for (const len of l) {
          if (i + len > n) continue
          const v = phrases.get(text.slice(i, i + len))
          if (v !== undefined) {
            out += v
            i += len
            hit = true
            break
          }
        }
        if (hit) continue
      }
      out += chars.get(c) ?? c
      i += 1
    }
    return out
  }
}

/** 逐个文字节点转换。fn 为 null（没加载好 / 关闭）时原样返回同一个引用 */
export function convertDoc(doc: JSONContent, fn: ZhFn | null): JSONContent {
  if (!fn) return doc
  const walk = (n: JSONContent): JSONContent => {
    if (n.type === 'text') return n.text ? { ...n, text: fn(n.text) } : n
    if (n.content?.length) return { ...n, content: n.content.map(walk) }
    return n
  }
  return doc.content?.length ? { ...doc, content: doc.content.map(walk) } : doc
}

export function loadZhMode(): ZhMode {
  try {
    const v = localStorage.getItem(KEY)
    return v === 's2t' || v === 't2s' ? v : 'off'
  } catch {
    return 'off'
  }
}

export function saveZhMode(m: ZhMode): void {
  try {
    localStorage.setItem(KEY, m)
  } catch {
    /* 存不下就下次再设 */
  }
}

export const ZH_LABEL: Record<ZhMode, string> = { off: '原文', s2t: '简→繁', t2s: '繁→简' }
export const nextZhMode = (m: ZhMode): ZhMode => (m === 'off' ? 's2t' : m === 's2t' ? 't2s' : 'off')
