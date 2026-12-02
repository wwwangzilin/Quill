/**
 * 伏笔追踪：不新增数据结构 —— 带「伏笔」标签的批注就是伏笔，
 * 批注自带的 resolved 字段就是「已回收」。写长篇时埋了没收的，一眼能数出来。
 */
export const FORESHADOW_TAG = '伏笔'

interface C {
  tags?: string[]
  resolved: boolean
}

export const isForeshadow = (c: Pick<C, 'tags'>) => !!c.tags?.includes(FORESHADOW_TAG)

export function foreshadowStats(list: C[]): { open: number; done: number } {
  let open = 0
  let done = 0
  for (const c of list) {
    if (!isForeshadow(c)) continue
    if (c.resolved) done += 1
    else open += 1
  }
  return { open, done }
}

export type FsFilter = 'fs-open' | 'fs-done'
export const isFsFilter = (f: string): f is FsFilter => f === 'fs-open' || f === 'fs-done'

export function filterForeshadow<T extends C>(list: T[], f: FsFilter): T[] {
  return list.filter((c) => isForeshadow(c) && (f === 'fs-done' ? c.resolved : !c.resolved))
}
