/**
 * 把导图的大纲树导出成别的软件认得的文本格式：
 *   · OPML 2.0 —— 大纲类、思维导图类软件通用的交换格式（XMind / MindNode / OmniOutliner 等都能导入）
 *   · Markdown 大纲 —— 嵌套无序列表，贴回 Quill 或任何 Markdown 编辑器都是原样的层级
 *
 * 只吃 OutlineNode 这棵树，不碰布局，所以和导图当前选的是哪种排版无关。
 */
import type { OutlineNode } from './mindmap.ts'

/** XML 1.0 不允许的控制字符（除了 \t \n \r），混进去整份文件会被解析器拒收 */
// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g

/** 节点文字压成一行：换行在 OPML 属性和 Markdown 列表里都会把结构撕坏 */
function oneLine(s: string): string {
  return s.replace(XML_BAD, '').replace(/\s*[\r\n]+\s*/g, ' ').trim()
}

export function xmlEscape(s: string): string {
  return oneLine(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function toOpml(root: OutlineNode): string {
  const lines: string[] = []
  const walk = (n: OutlineNode, depth: number) => {
    const pad = '    '.repeat(depth)
    const text = `text="${xmlEscape(n.text)}"`
    if (!n.children.length) {
      lines.push(`${pad}<outline ${text}/>`)
      return
    }
    lines.push(`${pad}<outline ${text}>`)
    n.children.forEach((c) => walk(c, depth + 1))
    lines.push(`${pad}</outline>`)
  }
  walk(root, 2)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${xmlEscape(root.text)}</title>`,
    '  </head>',
    '  <body>',
    ...lines,
    '  </body>',
    '</opml>',
    '',
  ].join('\n')
}

export function toMarkdownOutline(root: OutlineNode): string {
  const lines: string[] = [`# ${oneLine(root.text) || '未命名'}`, '']
  const walk = (n: OutlineNode, depth: number) => {
    lines.push(`${'  '.repeat(depth)}- ${oneLine(n.text)}`)
    n.children.forEach((c) => walk(c, depth + 1))
  }
  root.children.forEach((c) => walk(c, 0))
  lines.push('')
  return lines.join('\n')
}
