/**
 * 标签栏的纯逻辑：排序、拖动、切换、关闭后落到哪一篇，以及本地持久化。
 *
 * 从 App.tsx 里拆出来，是因为这些都**不依赖界面状态**：给定标签 / 固定 / MRU 就能算出结果，
 * 放在这里可以直接用 node 跑断言（test-tabs.mjs），不必起整个界面。
 */

/**
 * 本地记住的字符串数组（标签、固定、最近使用）。
 * 存不下就当没有 —— 这些是「体验」，不该影响能不能用。
 */
export function readList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    const arr = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function writeList(key: string, list: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    /* 存不下就算了 */
  }
}

/** 标签的展示顺序：固定的在前，其余按用户排的顺序；不在 tabs 里的固定项忽略 */
export function orderTabs(tabs: string[], pinned: string[]): string[] {
  return [
    ...pinned.filter((id) => tabs.includes(id)),
    ...tabs.filter((id) => !pinned.includes(id)),
  ]
}

/**
 * 拖动排序：把 ordered[from] 挪到 to 的位置。固定组仍排在最前，两组内部保持拖后的相对顺序。
 * 下标越界或没有移动时返回 null（调用方什么都不做）。
 */
export function reorderTabs(
  ordered: string[],
  pinned: string[],
  from: number,
  to: number,
): string[] | null {
  if (from < 0 || to < 0 || from >= ordered.length || to >= ordered.length || from === to) {
    return null
  }
  const list = [...ordered]
  const [moved] = list.splice(from, 1)
  list.splice(to, 0, moved)
  const head = list.filter((id) => pinned.includes(id))
  const tail = list.filter((id) => !pinned.includes(id))
  return [...head, ...tail]
}

/** 关掉当前标签后切到哪篇：先回最近用过的（MRU），没有就取剩下的最后一个 */
export function fallbackAfterClose(mru: string[], remaining: string[]): string | undefined {
  return mru.find((id) => remaining.includes(id)) ?? remaining[remaining.length - 1]
}

/** Ctrl+Tab 式循环切换：从当前标签往前 / 往后走 delta 格（首尾相接）；不足两个标签返回 undefined */
export function cycleTarget(ordered: string[], currentId: string, delta: number): string | undefined {
  if (ordered.length < 2) return undefined
  const i = Math.max(0, ordered.indexOf(currentId))
  return ordered[(i + delta + ordered.length) % ordered.length]
}

/** 回到上一个用过的文档：MRU 里第一条「不是当前、且文档还存在」的 */
export function previousDoc(
  mru: string[],
  existingIds: string[],
  currentId: string | undefined,
): string | undefined {
  return mru.find((id) => id !== currentId && existingIds.includes(id))
}
