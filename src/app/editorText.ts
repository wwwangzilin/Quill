import type { Editor } from '@tiptap/react'

/**
 * 把编辑器里每个文本块变成一段文字，并记下它在文档里的起点。
 * 行内的非文字节点（换行、图片…）用占位符顶住，所以段内下标和文档位置一一对应，
 * 体检 / 分析拿到的下标可以直接换算成跳转位置。
 */
export function collectParagraphs(ed: Editor): { texts: string[]; starts: number[] } {
  const texts: string[] = []
  const starts: number[] = []
  ed.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    texts.push(node.textBetween(0, node.content.size, undefined, '￼'))
    starts.push(pos + 1)
    return false
  })
  return { texts, starts }
}
