/**
 * 按章拆分导出：长文切成「一章一个文件」，方便往投稿平台逐章粘贴。
 * 纯函数，返回文件名 + Markdown 正文；打 zip 由调用方做。
 */
import type { JSONContent } from '@tiptap/core'
import { extractChapters } from './chapters.ts'
import { docToMarkdown } from './markdown.ts'
import { safeName } from './zip.ts'

export interface ChapterFile {
  name: string
  markdown: string
}

/**
 * 在哪一级标题切：有二级标题就按二级（一级通常是全书名），否则按出现的最高一级。
 * 第一个切点之前的内容（简介、前言）单独成「前言」，不能丢。
 */
export function chapterFiles(doc: JSONContent, docTitle: string): ChapterFile[] {
  const top = doc.content ?? []
  const all = extractChapters(doc)
  if (!all.length) return []
  const level = all.some((c) => c.level === 2) ? 2 : Math.min(...all.map((c) => c.level))
  const marks = all.filter((c) => c.level === level)
  // 同一个顶层块里可能有多行「第N章」（纯文本小说），只按块切：同块的只取第一个
  const starts: { title: string; start: number }[] = []
  for (const m of marks) if (!starts.length || starts[starts.length - 1].start !== m.start) starts.push({ title: m.title, start: m.start })
  const pieces: { title: string; blocks: JSONContent[] }[] = []
  if (starts[0].start > 0) {
    const pre = top.slice(0, starts[0].start)
    if (pre.some((b) => (b.content?.length ?? 0) > 0)) pieces.push({ title: docTitle || '前言', blocks: pre })
  }
  starts.forEach((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].start : top.length
    pieces.push({ title: s.title, blocks: top.slice(s.start, end) })
  })
  const width = Math.max(3, String(pieces.length).length)
  return pieces.map((p, i) => ({
    name: `${String(i + 1).padStart(width, '0')}-${safeName(p.title, 30)}.md`,
    markdown: docToMarkdown({ type: 'doc', content: p.blocks }),
  }))
}
