import type { Editor } from '@tiptap/core'

/**
 * `/` 菜单的数据与逻辑（纯函数，不碰 React / DOM，方便单测）。
 *
 * 菜单越做越长之后的整理思路：
 *   · 分组：文本 / 列表 / 块 / 插入，一眼能扫完；
 *   · 收起少用项：4~6 级标题、正文、分割线、高亮、视频平时不占位置，输入关键字才出现；
 *   · 最近使用：用过的排到最上面（最多 3 个），常用的永远一键可达；
 *   · 检索按相关度排序，而不是简单 includes 过滤后保持原顺序。
 */

export type SlashGroup = 'basic' | 'list' | 'block' | 'insert'

export interface SlashItem {
  id: string
  label: string
  hint: string
  glyph: string
  aliases: string[]
  group: SlashGroup
  /** 平时收起，只有输入关键字时才出现 */
  rare?: boolean
  /** 媒体项：不走编辑器命令，而是弹文件选择器 */
  media?: 'image' | 'video'
  run: (editor: Editor) => void
}

export const GROUP_LABEL: Record<SlashGroup, string> = {
  basic: '文本',
  list: '列表',
  block: '块',
  insert: '插入',
}
const GROUP_ORDER: SlashGroup[] = ['basic', 'list', 'block', 'insert']

const heading = (level: 1 | 2 | 3 | 4 | 5 | 6, label: string, hint: string, rare = false): SlashItem => ({
  id: `h${level}`,
  label,
  hint,
  glyph: `H${level}`,
  aliases: [`h${level}`, ...(level === 1 ? ['title'] : []), '标题', label.slice(0, 2)],
  group: 'basic',
  rare,
  run: (e) => e.chain().focus().setHeading({ level }).run(),
})

/** `/` 能唤起的块类型 —— 同一分组内的顺序即菜单顺序 */
export const SLASH_ITEMS: SlashItem[] = [
  {
    id: 'text',
    label: '正文',
    hint: '普通段落，不套任何格式',
    glyph: '¶',
    aliases: ['text', 'p', 'paragraph', '正文', '段落'],
    group: 'basic',
    rare: true,
    run: (e) => e.chain().focus().setParagraph().run(),
  },
  heading(1, '一级标题', '# 章节大标题'),
  heading(2, '二级标题', '## 小节标题'),
  heading(3, '三级标题', '### 更小的分段'),
  heading(4, '四级标题', '#### 第四层', true),
  heading(5, '五级标题', '##### 第五层', true),
  heading(6, '六级标题', '###### 第六层', true),
  {
    id: 'highlight',
    label: '高亮',
    hint: '==标记== 这段文字',
    glyph: '▨',
    aliases: ['mark', 'highlight', '高亮', '标记'],
    group: 'basic',
    rare: true,
    run: (e) => e.chain().focus().toggleHighlight().run(),
  },
  {
    id: 'bullet',
    label: '无序列表',
    hint: '- 大纲的基本单位',
    glyph: '•',
    aliases: ['ul', 'bullet', 'list', '列表', '大纲'],
    group: 'list',
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    id: 'ordered',
    label: '有序列表',
    hint: '1. 带编号的步骤',
    glyph: '1.',
    aliases: ['ol', 'ordered', 'number', 'list', '列表', '编号', '有序'],
    group: 'list',
    run: (e) => e.chain().focus().toggleOrderedList().run(),
  },
  {
    id: 'task',
    label: '待办',
    hint: '- [ ] 可勾选的任务',
    glyph: '☑',
    aliases: ['todo', 'task', 'check', '待办', '任务'],
    group: 'list',
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
  {
    id: 'quote',
    label: '引用',
    hint: '> 摘录别人的话',
    glyph: '❝',
    aliases: ['quote', 'blockquote', '引用'],
    group: 'block',
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
  {
    id: 'code',
    label: '代码块',
    hint: '围栏代码块，可标语言做高亮',
    glyph: '{ }',
    aliases: ['code', 'pre', '代码'],
    group: 'block',
    run: (e) => e.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: 'table',
    label: '表格',
    hint: 'GFM 表格，3 行 3 列起步',
    glyph: '▦',
    aliases: ['table', 'grid', '表格', '行列'],
    group: 'block',
    run: (e) =>
      e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: 'hr',
    label: '分割线',
    hint: '--- 横向隔断',
    glyph: '—',
    aliases: ['hr', 'rule', 'divider', '分割', '分隔'],
    group: 'block',
    rare: true,
    run: (e) => e.chain().focus().setHorizontalRule().run(),
  },
  {
    id: 'mindmap',
    label: '导图',
    hint: '插一张可直接编辑的思维导图（```mindmap）',
    glyph: '◎',
    aliases: ['mindmap', 'map', 'mm', '导图', '思维导图', '脑图'],
    group: 'insert',
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent([{ type: 'mindmapBlock' }, { type: 'paragraph' }])
        .run(),
  },
  {
    id: 'image',
    label: '图片',
    hint: '从本机选一张图，也可以直接粘贴',
    glyph: '▣',
    aliases: ['image', 'img', 'photo', 'picture', '图片', '照片', '插图'],
    group: 'insert',
    media: 'image',
    run: () => {},
  },
  {
    id: 'video',
    label: '视频',
    hint: '插入本地视频，也可以直接拖进来',
    glyph: '▷',
    aliases: ['video', 'movie', 'mp4', '视频', '影片'],
    group: 'insert',
    rare: true,
    media: 'video',
    run: () => {},
  },
]

/* ------------------------------ 触发检测 ------------------------------ */

/** 查询词最长多少个字；再长基本就是在正常写字了，菜单该收起来 */
export const SLASH_MAX_QUERY = 16

/**
 * 光标前的文字里有没有一个「正在打的 /命令」。
 *
 * 只认行首或空白之后的 `/`，并且 `/` 与光标之间没有空白 ——
 * 打网址（http://）、路径、「和/或」都不会误弹，打完一个词再敲空格菜单也就自然收起。
 * 返回的 length 是 `/查询词` 的总长度，删除它就能还原现场。
 */
export function detectSlash(before: string): { query: string; length: number } | null {
  const m = new RegExp(`(?:^|\\s)/([^\\s/]{0,${SLASH_MAX_QUERY}})$`).exec(before)
  if (!m) return null
  return { query: m[1], length: m[1].length + 1 }
}

/* ------------------------------ 检索与分组 ------------------------------ */

function score(item: SlashItem, q: string): number {
  const label = item.label.toLowerCase()
  const aliases = item.aliases.map((a) => a.toLowerCase())
  if (label === q || aliases.includes(q)) return 100
  if (label.startsWith(q) || aliases.some((a) => a.startsWith(q))) return 80
  if (label.includes(q) || aliases.some((a) => a.includes(q))) return 50
  return 0
}

export interface SlashSection {
  /** null = 不画标题（检索结果是一份按相关度排好的平铺列表） */
  label: string | null
  items: SlashItem[]
}

export interface SlashView {
  sections: SlashSection[]
  /** 按菜单显示顺序摊平的列表；↑↓ / Enter 都以它为准 */
  list: SlashItem[]
  /** 平时收起、没出现在这一屏里的项数（只在没输入关键字时 > 0） */
  hidden: number
}

export const MAX_RECENT = 3

export function buildSlash(
  query: string,
  recentIds: string[] = [],
  items: SlashItem[] = SLASH_ITEMS,
): SlashView {
  const q = query.trim().toLowerCase()

  if (q) {
    const list = items
      .map((item, idx) => ({ item, idx, s: score(item, q) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.idx - b.idx)
      .map((x) => x.item)
    return { sections: list.length ? [{ label: null, items: list }] : [], list, hidden: 0 }
  }

  const byId = new Map(items.map((i) => [i.id, i]))
  const recent: SlashItem[] = []
  for (const id of recentIds) {
    const it = byId.get(id)
    if (it && !recent.includes(it)) recent.push(it)
    if (recent.length >= MAX_RECENT) break
  }

  const sections: SlashSection[] = []
  if (recent.length) sections.push({ label: '最近使用', items: recent })
  for (const g of GROUP_ORDER) {
    const inGroup = items.filter((i) => i.group === g && !i.rare && !recent.includes(i))
    if (inGroup.length) sections.push({ label: GROUP_LABEL[g], items: inGroup })
  }
  const shown = new Set(sections.flatMap((s) => s.items))
  return {
    sections,
    list: sections.flatMap((s) => s.items),
    hidden: items.filter((i) => !shown.has(i)).length,
  }
}

/* ------------------------------ 最近使用 ------------------------------ */

const RECENT_KEY = 'quill-slash-recent'

export function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** 记一次使用：排到最前、去重、只留最近几个 */
export function nextRecent(prev: string[], id: string): string[] {
  return [id, ...prev.filter((x) => x !== id)].slice(0, MAX_RECENT)
}

export function pushRecent(id: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(nextRecent(readRecent(), id)))
  } catch {
    /* 记不住只是少个「最近使用」，不影响这次插入 */
  }
}
