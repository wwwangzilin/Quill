import { Plugin, PluginKey } from '@tiptap/pm/state'

/**
 * 长文本窗口里「每一章从文档的哪个位置开始」。
 *
 * 一个编辑器里同时放着相邻的几章（滚动时往前后接），要知道光标 / 视口落在
 * 哪一章、翻页要滚到哪、该把哪一段裁掉，就得有这张表。位置会随编辑一路映射，
 * 用户在章里随便改、删、粘贴，表都不会错位。
 *
 * 只由 LongformEditor 在运行时 registerPlugin 进去，普通文档不装。
 */
export const chapterKey = new PluginKey<number[]>('quill-chapters')

export function chapterPlugin(): Plugin<number[]> {
  return new Plugin<number[]>({
    key: chapterKey,
    state: {
      init: () => [0],
      apply(tr, value) {
        const set = tr.getMeta(chapterKey) as number[] | undefined
        if (set) return set
        // assoc=1：恰好在章头位置插入内容时，章头跟着往后走
        return tr.docChanged ? value.map((p) => tr.mapping.map(p, 1)) : value
      },
    },
  })
}
