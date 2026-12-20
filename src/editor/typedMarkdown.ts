import { Extension, InputRule, markInputRule } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import { FOOTNOTE_FIND, LINK_FIND, MARK_RULES, MATH_FIND } from '../core/inlineRules.ts'

/**
 * 打字时的行内 Markdown 转换，补上 Tiptap 默认规则的两处缺口：
 *   1. 粗体 / 斜体 / 删除线 / 高亮 不再要求标记前面有空格 —— 中文里紧跟汉字也能转；
 *   2. `$公式$`、`[^脚注]`、`[文字](链接)` 以前只在重新打开文档时才会生效，现在打完就转。
 *
 * 只追加规则、不替换 StarterKit 的：前面是空白的老场景两边结果一样，谁先匹配谁转。
 * 具体的正则与取舍写在 core/inlineRules.ts。
 */

/** 光标处是否在行内代码 / 代码块里 —— 那里的符号是字面意思 */
function inCode(state: EditorState, pos: number): boolean {
  const $p = state.doc.resolve(pos)
  if ($p.parent.type.spec.code) return true
  const code = state.schema.marks.code
  if (!code) return false
  const marks = state.storedMarks ?? $p.marks()
  return marks.some((m) => m.type === code)
}

export const TypedMarkdown = Extension.create({
  name: 'typedMarkdown',
  // 排在 StarterKit 之前：同一处两边都能转时，用这一份
  priority: 1000,

  addInputRules() {
    const { schema } = this.editor
    const rules: InputRule[] = []

    for (const r of MARK_RULES) {
      const type = schema.marks[r.mark]
      if (type) rules.push(markInputRule({ find: r.find, type }))
    }

    const mathType = schema.nodes.mathInline
    if (mathType) {
      rules.push(
        new InputRule({
          find: MATH_FIND,
          handler: ({ state, range, match }) => {
            if (inCode(state, range.from)) return null
            state.tr.replaceWith(range.from, range.to, mathType.create({ latex: match[1] }))
          },
        }),
      )
    }

    const fnType = schema.nodes.footnoteRef
    if (fnType) {
      rules.push(
        new InputRule({
          find: FOOTNOTE_FIND,
          handler: ({ state, range, match }) => {
            if (inCode(state, range.from)) return null
            // 段首的 [^1] 多半是在写脚注定义（[^1]: 内容），别抢着转成引用
            if (state.doc.resolve(range.from).parentOffset === 0) return null
            state.tr.replaceWith(range.from, range.to, fnType.create({ label: match[1] }))
          },
        }),
      )
    }

    const linkType = schema.marks.link
    if (linkType) {
      rules.push(
        new InputRule({
          find: LINK_FIND,
          handler: ({ state, range, match }) => {
            if (inCode(state, range.from)) return null
            const href = match[2].trim()
            if (!href) return null
            const text = state.schema.text(match[1], [linkType.create({ href })])
            state.tr.replaceWith(range.from, range.to, text).removeStoredMark(linkType)
          },
        }),
      )
    }

    return rules
  },
})
