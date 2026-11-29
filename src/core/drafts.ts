// 平行稿：同一篇文档的另一个写法（Markdown 全文快照）。
// 想试另一种开头 / 另一个结局，又舍不得丢现在这一版：另存一份，随时对比、采纳。
// 纯逻辑，不碰存储和界面；存取走 storage.drafts / setDrafts。
import { lineDiff } from './lineDiff.ts'

export interface Draft {
  id: string
  name: string
  created: number
  /** Markdown 全文（和磁盘上的 .md 同一个格式，所以能直接对比 / 采纳） */
  md: string
}

/** 单份平行稿的字数上限：元数据文件每次整体重写，太大会拖慢每一次保存批注 / 标签 */
export const MAX_DRAFT_CHARS = 1_000_000
/** 一篇文档最多留几份 */
export const MAX_DRAFTS = 20

export function newDraftId(): string {
  return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

/** 取一个没被占用的默认名：平行稿 1、平行稿 2 … */
export function defaultName(list: Draft[]): string {
  const used = new Set(list.map((d) => d.name))
  for (let i = 1; ; i++) {
    const n = `平行稿 ${i}`
    if (!used.has(n)) return n
  }
}

/** 名字去空白、限长；空的退回默认名 */
export function cleanName(raw: string, list: Draft[]): string {
  const n = raw.trim().replace(/\s+/g, ' ').slice(0, 40)
  return n || defaultName(list)
}

/** 能不能新增一份：返回 null 表示可以，否则是给人看的原因 */
export function whyNotAdd(md: string, list: Draft[]): string | null {
  if (list.length >= MAX_DRAFTS) return `最多留 ${MAX_DRAFTS} 份平行稿，先删掉不用的`
  if (md.length > MAX_DRAFT_CHARS) return '这一篇太长了，不适合做平行稿（上限 100 万字）'
  return null
}

/** 字数：去掉空白后的字符数（和 Markdown 标记无关的粗略口径，只用来比大小） */
export function countChars(md: string): number {
  return md.replace(/\s+/g, '').length
}

export interface DiffStat {
  /** 平行稿里多出来的行 */
  added: number
  /** 当前版本里有、平行稿里没有的行 */
  removed: number
  same: boolean
}

/** 当前版本 vs 平行稿，各有几行不一样（空行不算） */
export function diffStat(current: string, draft: string): DiffStat {
  if (current === draft) return { added: 0, removed: 0, same: true }
  let added = 0
  let removed = 0
  for (const r of lineDiff(current, draft)) {
    if (!r.text.trim()) continue
    if (r.kind === 'disk') added += 1
    else if (r.kind === 'mine') removed += 1
  }
  return { added, removed, same: added === 0 && removed === 0 }
}

/** 采纳前自动留底的名字：「采纳前 11-29 16:05」 */
export function backupName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `采纳前 ${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}`
}

/**
 * 采纳平行稿 `id`：先把当前版本留成一份「采纳前」（内容已经和某份平行稿一样就不重复留），
 * 返回新的平行稿列表和要写回去的 Markdown。找不到这份返回 null。
 * 被采纳的那份保留——采纳之后想回头看看，它还在。
 */
export function adopt(
  list: Draft[],
  id: string,
  currentMd: string,
  now = Date.now(),
): { list: Draft[]; md: string } | null {
  const target = list.find((d) => d.id === id)
  if (!target) return null
  const dup = list.some((d) => d.md === currentMd)
  if (dup || currentMd === target.md) return { list, md: target.md }
  const kept: Draft = { id: newDraftId(), name: backupName(new Date(now)), created: now, md: currentMd }
  // 超出上限时挤掉最老的一份「采纳前」，别让自动留底把手动建的稿挤走
  let next = [...list, kept]
  while (next.length > MAX_DRAFTS) {
    const i = next.findIndex((d) => d.name.startsWith('采纳前 ') && d.id !== kept.id)
    if (i < 0) break
    next = next.filter((_, k) => k !== i)
  }
  return { list: next, md: target.md }
}
