/**
 * 读书笔记：把一本书的阅读记录和批注整理成一篇可以接着写的 Markdown。
 * 纯函数，数据由调用方读好传进来。
 */
import { dayKey, fmtDuration } from './readStats.ts'
import type { Comment } from './comments'

export interface BookNoteInput {
  title: string
  /** 累计阅读秒数 */
  secs?: number
  first?: number
  done?: number
  comments: Comment[]
  /** 书签的标签文字（章节标题等），已经是人话 */
  bookmarks: string[]
  /** 书架状态中文名 */
  status?: string
}

const flat = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim()

/** 批注按标签分组：有标签的按标签（一条多标签会出现在每个组里），没标签的放最后「未分类」 */
export function groupByTag(list: Comment[]): { tag: string; items: Comment[] }[] {
  const m = new Map<string, Comment[]>()
  const none: Comment[] = []
  for (const c of [...list].sort((a, b) => a.created - b.created)) {
    if (!c.tags?.length) none.push(c)
    else for (const t of new Set(c.tags)) m.set(t, [...(m.get(t) ?? []), c])
  }
  const out = [...m.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh'))
    .map(([tag, items]) => ({ tag, items }))
  if (none.length) out.push({ tag: '未分类', items: none })
  return out
}

export function bookNoteMarkdown(b: BookNoteInput): string {
  const L: string[] = [`# 《${b.title || '未命名'}》读书笔记`, '']
  const meta: string[] = []
  if (b.secs && b.secs > 0) meta.push(`读了 ${fmtDuration(b.secs)}`)
  if (b.first) meta.push(`${dayKey(b.first)} 开始`)
  if (b.done) meta.push(`${dayKey(b.done)} 读完`)
  if (b.status) meta.push(b.status)
  if (meta.length) L.push(`> ${meta.join(' · ')}`, '')
  L.push('## 我的想法', '', '（读完的整体感受、最想记住的一件事，写在这里）', '')
  const usable = b.comments.filter((c) => c.quote.trim())
  if (usable.length) {
    L.push('## 摘录与批注', '')
    for (const g of groupByTag(usable)) {
      L.push(`### ${g.tag}`, '')
      for (const c of g.items) {
        L.push(`> ${flat(c.quote)}`, '')
        if (c.note.trim()) L.push(c.note.trim(), '')
      }
    }
  }
  if (b.bookmarks.length) {
    L.push('## 书签', '')
    for (const t of b.bookmarks) L.push(`- ${flat(t)}`)
    L.push('')
  }
  return L.join('\n').trimEnd() + '\n'
}
