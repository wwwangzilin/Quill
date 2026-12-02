import { useEffect, useState } from 'react'
import {
  conflictOf,
  defFromEvent,
  hasOverrides,
  hintOf,
  isRebound,
  resetBindings,
  setBinding,
  useShortcutVersion,
  type ShortcutId,
} from '../core/shortcuts'

interface Props {
  open: boolean
  onClose: () => void
}

/* 应用级快捷键的文案**从清单里取**（core/shortcuts.ts）——
   散着写「Ctrl + W」的结果就是：改了键位忘了改这里，面板上写着有、按了没反应。 */
function buildGroups(): { title: string; rows: [string, string, ShortcutId?][] }[] {
  const K = {
  save: hintOf('save'),
  newDoc: hintOf('newDoc'),
  daily: hintOf('daily'),
  shortcuts: hintOf('shortcuts'),
  sidebar: hintOf('sidebar'),
  palette: hintOf('palette'),
  searchAll: hintOf('searchAll'),
  closeTab: hintOf('closeTab'),
  nextTab: hintOf('nextTab'),
  prevTab: hintOf('prevTab'),
  prevDoc: hintOf('prevDoc'),
  reading: hintOf('reading'),
  zen: hintOf('zen'),
  }
  return [
  {
    title: '编辑',
    rows: [
      ['Ctrl + B', '加粗'],
      ['Ctrl + I', '斜体'],
      ['Ctrl + E', '行内代码'],
      ['Ctrl + Shift + X', '删除线'],
      ['Ctrl + Z / Ctrl + Shift + Z', '撤销 / 重做'],
      ['Ctrl + V', '粘贴截图 · 存入 assets/ 并插入为图片'],
    ],
  },
  {
    title: '大纲',
    rows: [
      ['- 空格', '转为无序列表'],
      ['1. 空格', '转为有序列表'],
      ['[] 空格', '转为待办项'],
      ['Tab / Shift + Tab', '缩进 / 退回一级'],
      ['点击行首三角', '折叠 / 展开'],
      ['/ 任意位置', '唤起块类型菜单'],
    ],
  },
  {
    title: '文档',
    rows: [
      [K.save, '立即保存；平时自动保存', 'save'],
      [K.newDoc, '新建文档', 'newDoc'],
      [K.daily, '打开今天的日记，不存在则按「日记」模板新建', 'daily'],
      ['选中文字 → ＋ 批注', '为选中文字添加批注 · 存于元数据，不写入正文'],
      [K.palette, '命令面板 / 全局搜索'],
      [K.searchAll, '全库搜索'],
      [K.shortcuts, '打开 / 关闭本面板', 'shortcuts'],
      [K.sidebar, '收起 / 展开侧栏', 'sidebar'],
      [hintOf('askAi'), '问这篇文档（AI 问答）', 'askAi'],
    ],
  },
  {
    title: '标签页',
    rows: [
      [K.nextTab, '下一个标签页', 'nextTab'],
      [K.prevTab, '上一个标签页', 'prevTab'],
      ['Ctrl + 1 … 9', '切换到第 N 个标签页'],
      [K.closeTab, '关闭当前标签页（会先确认能存下来）', 'closeTab'],
      [K.prevDoc, '回到上一个用过的文档', 'prevDoc'],
      ['← / →', '在标签之间移动焦点（不切换文档）'],
      ['Enter / Delete', '打开聚焦的标签 / 关闭它'],
      ['右键标签', '关闭其他、关闭右侧、固定'],
    ],
  },
  {
    title: '视图',
    rows: [
      ['顶部「写作 / 导图」', '切换大纲与思维导图'],
      ['顶部 ◉', '专注模式：只亮当前段落'],
      ['顶部 ⇅', '打字机模式：光标锁定视口'],
      ['顶部 ⏱', '版本历史：预览与回滚'],
      [K.reading, '阅读模式：收起周边界面，正文只读', 'reading'],
      [K.zen, '禅模式：全屏，仅保留正文'],
    ],
  },
  {
    title: '小说阅读',
    rows: [
      ['← → / 空格 / PageUp PageDown', '翻页（竖排时方向相反）'],
      ['[ ]  或  ↑ ↓', '上一章 / 下一章'],
      ['Ctrl+F', '全书搜索：按章列出所有命中，点一条跳过去'],
      ['F', '沉浸模式（全屏只留正文）'],
      ['Esc', '先收起搜索 / 书签 / 批注，再退出阅读'],
    ],
  },
  {
    title: '导入导出',
    rows: [
      ['⋯ 更多 → 导出 PDF', '走系统打印，打印机选「Microsoft Print to PDF」'],
      ['⋯ 更多 → 导出 HTML', '单文件、样式内联，便于直接分享'],
      ['⋯ 更多 → 导出 Word', '.docx，标题 / 列表 / 表格 / 引用 / 代码块都保留；图片以占位符代替'],
      ['⋯ 更多 → 导入文件夹', '导入整个 .md 文件夹（Obsidian / Notion 导出）'],
      ['⋯ 更多 → 导入文本文件', '.txt 自动识别编码（UTF-8 / GBK）并转为 Markdown'],
    ],
  },
  ]
}

export default function ShortcutsPanel({ open, onClose }: Props) {
  useShortcutVersion() // 改键后整个面板的提示跟着刷新
  /** 正在录入新键位的那一条 */
  const [capturing, setCapturing] = useState<ShortcutId | null>(null)
  const [warn, setWarn] = useState('')

  useEffect(() => {
    if (!capturing) return
    setWarn('')
    // 捕获阶段先拦下：录入时按的键不能同时触发那个快捷键本身的动作
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') return setCapturing(null)
      if (e.key === 'Backspace' || e.key === 'Delete') {
        setBinding(capturing, null)
        return setCapturing(null)
      }
      const combo = defFromEvent(e)
      if (!combo) {
        if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return // 还在按修饰键，等主键
        return setWarn('需要带 Ctrl / Alt，或使用 F1–F12，否则会吞掉打字')
      }
      const clash = conflictOf(combo, capturing)
      if (clash) return setWarn(`已被「${clash}」占用，换一个`)
      setBinding(capturing, combo)
      setCapturing(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [capturing])

  // 关面板时别留着录入状态，否则下次打开还在吞键
  useEffect(() => {
    if (!open) setCapturing(null)
  }, [open])

  if (!open) return null
  const groups = buildGroups()
  return (
    <div className="modal-mask" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>快捷键</span>
          <button className="btn ghost icon" onClick={onClose} title="关闭">
            ×
          </button>
        </div>
        <div className="modal-body">
          {groups.map((g) => (
            <div className="sc-group" key={g.title}>
              <div className="sc-title">{g.title}</div>
              {g.rows.map(([keys, text, id]) => (
                <div className="sc-row" key={id ?? keys}>
                  <span className="sc-keys">
                    {id && capturing === id ? (
                      <span className="kbd sc-capture">按下新的组合键…</span>
                    ) : (
                      keys.split(' / ').map((k, i) => (
                        <span key={k}>
                          {i > 0 && <span className="sc-sep">/</span>}
                          <span className={'kbd' + (id && isRebound(id) ? ' rebound' : '')}>{k}</span>
                        </span>
                      ))
                    )}
                  </span>
                  <span className="sc-text">{text}</span>
                  {id && (
                    <button
                      type="button"
                      className="btn ghost sc-rebind"
                      onClick={() => setCapturing(capturing === id ? null : id)}
                      title="点一下，再按新的组合键；Esc 取消，Delete 恢复这一条的默认"
                    >
                      {capturing === id ? '取消' : '改键'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
        {(warn || hasOverrides()) && (
          <div className="sc-foot">
            <span className="sc-warn">{warn}</span>
            {hasOverrides() && (
              <button type="button" className="btn ghost" onClick={() => resetBindings()}>
                恢复默认键位
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
