// 网文发布格式：把文档变成可以直接贴进网站作者后台的纯文本。
//
// 后台编辑器不认 Markdown，要的是：没有标记符号、每段开头两个全角空格、段间空不空行随平台。
// 纯逻辑：输入 Tiptap JSON，输出一个字符串；对话框和复制 / 保存在界面层。
import type { JSONContent } from '@tiptap/react'
import { DEFAULT_OPTIONS, typesetDoc } from './typeset.ts'

export interface PublishOptions {
  /** 每段开头缩进：两个全角空格 / 不缩进 */
  indent: boolean
  /** 段与段之间空一行 */
  blankLine: boolean
  /** 第一行放上文档标题（当作章节名） */
  withTitle: boolean
  /** 先按排版整理的默认规则规范一遍标点（全角、省略号、破折号、引号） */
  normalize: boolean
}

export const DEFAULT_PUBLISH: PublishOptions = {
  indent: true,
  blankLine: false,
  withTitle: true,
  normalize: true,
}

const INDENT = '　　'
const SCENE_BREAK = '＊＊＊'

/** 行内内容变成文字；强制换行变 \n，图片等非文字的丢掉，加粗斜体这些标记本来就不在文字里 */
function inline(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  return (node.content ?? []).map(inline).join('')
}

type Line = { text: string; kind: 'para' | 'plain' }

function collect(node: JSONContent, out: Line[], prefix = ''): void {
  switch (node.type) {
    case 'paragraph': {
      const t = inline(node)
      for (const l of t.split('\n')) {
        const s = l.replace(/^[ \t　]+|[ \t　]+$/g, '')
        // 空段落不输出：网文里空行是平台自己排版出来的，不是正文
        if (s) out.push({ text: prefix + s, kind: 'para' })
      }
      return
    }
    case 'heading': {
      const s = inline(node).trim()
      if (s) out.push({ text: s, kind: 'plain' })
      return
    }
    case 'horizontalRule':
      out.push({ text: SCENE_BREAK, kind: 'plain' })
      return
    case 'mindmapBlock': {
      // 发布成纯文本：导图按缩进大纲输出，层级用全角空格缩进
      for (const l of String(node.attrs?.source ?? '').split('\n')) {
        const m = /^(\s*)[-*+]\s*(.*)$/.exec(l)
        const text = (m ? m[2] : l).trim()
        if (text) out.push({ text: '　'.repeat(Math.floor((m ? m[1].length : 0) / 2)) + '・' + text, kind: 'plain' })
      }
      return
    }
    case 'codeBlock': {
      for (const l of inline(node).split('\n')) if (l.trim()) out.push({ text: l, kind: 'plain' })
      return
    }
    case 'bulletList':
    case 'orderedList': {
      const ordered = node.type === 'orderedList'
      ;(node.content ?? []).forEach((item, i) => {
        collect(item, out, ordered ? `${i + 1}、` : '・')
      })
      return
    }
    case 'table': {
      for (const row of node.content ?? []) {
        const cells = (row.content ?? []).map((c) => inline(c).replace(/\s+/g, ' ').trim()).filter(Boolean)
        if (cells.length) out.push({ text: cells.join('　'), kind: 'plain' })
      }
      return
    }
    default:
      for (const c of node.content ?? []) collect(c, out, prefix)
  }
}

export function toPublishText(doc: JSONContent, title: string, o: PublishOptions = DEFAULT_PUBLISH): string {
  const src = o.normalize ? typesetDoc(doc, { ...DEFAULT_OPTIONS, blank: 'remove' }).doc : doc
  const lines: Line[] = []
  collect(src, lines)
  const body = lines.map((l) => (l.kind === 'para' && o.indent ? INDENT + l.text : l.text))
  const parts = o.withTitle && title.trim() ? [title.trim(), ...body] : body
  return parts.join(o.blankLine ? '\n\n' : '\n')
}

/** 去空白后的字数：和平台「字数」口径接近，发布前对一下有没有够字 */
export function publishChars(text: string): number {
  return text.replace(/\s/g, '').length
}

const KEY = 'quill:publish-opts'

export function loadPublishOptions(): PublishOptions {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PublishOptions>
    return {
      indent: j.indent ?? DEFAULT_PUBLISH.indent,
      blankLine: j.blankLine ?? DEFAULT_PUBLISH.blankLine,
      withTitle: j.withTitle ?? DEFAULT_PUBLISH.withTitle,
      normalize: j.normalize ?? DEFAULT_PUBLISH.normalize,
    }
  } catch {
    return DEFAULT_PUBLISH
  }
}

export function savePublishOptions(o: PublishOptions): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(o))
  } catch {
    /* 存不下就下次再选 */
  }
}
