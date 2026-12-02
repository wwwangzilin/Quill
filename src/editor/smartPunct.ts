import { Extension, InputRule } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import { isSmartPunctOn } from '../core/smartPunct'
import { isZh, pickEllipsis, pickQuote } from '../core/zhPunct'

/**
 * 输入时的智能标点（设置里手动开，默认关）：
 *   "  →  成对的 “ ”（看光标前有没有没配上的开引号）；'  →  ‘ ’ / 撇号 ’
 *   ... / 。。。  →  ……（前面是中文语境才转；英文句子里的 ... 不动）
 *   汉字后面的 --  →  ——
 *
 * 用 TipTap 的输入规则做，所以和 Markdown 的 - / 1. / --- 那批规则共存，
 * 并且刚转换完按一下退格，会退回你实际打的那个字符（和系统自带的智能引号一样）。
 * 中文输入法正在组词时不会触发（输入规则本来就只管真正落进文档的字符）。
 */

/** 光标所在文本块里、pos 之前的文字 */
function textBefore(state: EditorState, pos: number): string {
  const $p = state.doc.resolve(pos)
  return state.doc.textBetween($p.start(), pos, undefined, '\ufffc')
}

/** 代码块 / 行内代码 / 公式里的标点是字面意思，一个字都别改 */
function inCode(state: EditorState, pos: number): boolean {
  const $p = state.doc.resolve(pos)
  const name = $p.parent.type.name
  if ($p.parent.type.spec.code || name === 'mathBlock' || name === 'frontmatter') return true
  const code = state.schema.marks.code
  if (code) {
    const marks = state.storedMarks ?? $p.marks()
    if (marks.some((m) => m.type === code)) return true
  }
  return false
}

export const SmartPunct = Extension.create({
  name: 'smartPunct',

  addInputRules() {
    const allowed = (state: EditorState, pos: number) => isSmartPunctOn() && !inCode(state, pos)

    return [
      // 双引号：配对而不是看前一个字符（他说：“你好，”他笑了 —— 逗号后面既可能开也可能闭）
      new InputRule({
        find: /"$/,
        handler: ({ state, range }) => {
          if (!allowed(state, range.from)) return null
          state.tr.insertText(pickQuote(textBefore(state, range.from), 'double'), range.from, range.to)
        },
      }),
      // 单引号 / 撇号
      new InputRule({
        find: /'$/,
        handler: ({ state, range }) => {
          if (!allowed(state, range.from)) return null
          state.tr.insertText(pickQuote(textBefore(state, range.from), 'single'), range.from, range.to)
        },
      }),
      // ...  →  ……（前面是汉字 / 中文标点 / 段首才转）
      new InputRule({
        find: /\.\.\.$/,
        handler: ({ state, range }) => {
          if (!allowed(state, range.from)) return null
          const before = textBefore(state, range.from)
          const e = pickEllipsis(before.slice(-1))
          if (!e) return null
          state.tr.insertText(e, range.from, range.to)
        },
      }),
      // 中文输入法里按三下句号键打出来的 。。。
      new InputRule({
        find: /。。。$/,
        handler: ({ state, range }) => {
          if (!allowed(state, range.from)) return null
          state.tr.insertText('……', range.from, range.to)
        },
      }),
      // 汉字后面的 --  →  ——（行首的 --- 是 Markdown 分割线，这里要求前面有非空白非连字符的字）
      new InputRule({
        find: /([^\s-])--$/,
        handler: ({ state, range, match }) => {
          if (!allowed(state, range.from)) return null
          const prev = match[1]
          if (!isZh(prev)) return null
          state.tr.insertText(`${prev}——`, range.from, range.to)
        },
      }),
    ]
  },
})
