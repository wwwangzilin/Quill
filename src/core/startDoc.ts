/**
 * 启动时该打开哪一篇：上次最后打开的那篇；它没了（删了 / 改名了）就顺延到再上一篇，
 * 一篇都找不到才退回列表第一篇（最近修改的）。
 *
 * 以前一律打开列表第一篇 —— 那是「最近**修改**的」。读书不会改文件，
 * 于是关掉软件前读的是一本小说，重启后打开的却是前几天写过的某篇笔记。
 */
export function pickStartDoc(list: { id: string }[], mru: string[]): string | undefined {
  const ids = new Set(list.map((d) => d.id))
  return mru.find((id) => ids.has(id)) ?? list[0]?.id
}

/** 读 App 持久化的「最近打开」顺序（头部是最近一次）。读不出来就当没有。 */
export function readMru(): string[] {
  try {
    const j = JSON.parse(localStorage.getItem('quill:mru') ?? '[]')
    return Array.isArray(j) ? j.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
