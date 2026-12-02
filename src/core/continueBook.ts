/**
 * 「继续阅读」：找到最近读过、还没读完的那一本。
 * 排除手动标成「读完」的、也排除已经不在书库里的。纯函数。
 */
import type { ReadStats } from './readStats.ts'
import type { Status } from './shelfStatus.ts'

export function lastReadingId(
  stats: Pick<ReadStats, 'books'>,
  existing: ReadonlySet<string>,
  manual: Record<string, Status> = {},
): string | null {
  let best: { id: string; last: number } | null = null
  for (const [id, b] of Object.entries(stats.books)) {
    if (!existing.has(id) || b.done || manual[id] === 'done') continue
    if (!best || b.last > best.last) best = { id, last: b.last }
  }
  return best?.id ?? null
}
