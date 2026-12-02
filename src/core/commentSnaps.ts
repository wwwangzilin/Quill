/**
 * 批注快照：删批注前留一份，后悔了能找回来。
 *
 * 只在「删除」前存（新增 / 编辑不存，免得环被刷满）。按书存环形的几份，
 * 放浏览器存储里，不进 .quill-meta.json —— 它是本机的后悔药，不该随 git / WebDAV 到处跑。
 * 恢复是「把现在没有的补回来」，绝不覆盖现有的：删完之后新写的批注不能因为撤销而丢。
 */
import type { Comment } from './comments'

export const SNAP_MAX = 8

export interface Snap {
  at: number
  comments: Comment[]
}

const sameList = (a: Comment[], b: Comment[]) =>
  a.length === b.length && a.every((c, i) => c.id === b[i].id && c.note === b[i].note && c.color === b[i].color)

/** 新快照压到最前；内容和最新一份一样就不重复存；超过上限丢最旧的。空列表不存 */
export function pushSnap(snaps: Snap[], comments: Comment[], at: number): Snap[] {
  if (!comments.length) return snaps
  if (snaps[0] && sameList(snaps[0].comments, comments)) return snaps
  return [{ at, comments: comments.map((c) => ({ ...c })) }, ...snaps].slice(0, SNAP_MAX)
}

/** 把快照里「现在没有」的批注补回去（按 id），现有的一条不动；补回的排在后面 */
export function restoreMissing(current: Comment[], snap: Snap): { next: Comment[]; restored: number } {
  const have = new Set(current.map((c) => c.id))
  const back = snap.comments.filter((c) => !have.has(c.id))
  return { next: [...current, ...back].sort((a, b) => a.created - b.created), restored: back.length }
}

const KEY = (docId: string) => `quill:snaps:${docId}`

export function loadSnaps(docId: string): Snap[] {
  try {
    const j = JSON.parse(localStorage.getItem(KEY(docId)) ?? '[]')
    return Array.isArray(j)
      ? j.filter((s): s is Snap => !!s && typeof s.at === 'number' && Array.isArray(s.comments)).slice(0, SNAP_MAX)
      : []
  } catch {
    return []
  }
}

export function saveSnaps(docId: string, snaps: Snap[]): void {
  try {
    if (snaps.length) localStorage.setItem(KEY(docId), JSON.stringify(snaps))
    else localStorage.removeItem(KEY(docId))
  } catch {
    /* 存不下就少一道后悔药，不影响删除本身 */
  }
}
