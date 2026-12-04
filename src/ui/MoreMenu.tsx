import { useEffect, useRef, useState } from 'react'
import { Glyph } from './Icon'

export interface MenuItem {
  key: string
  /** 图标字符（跟标题栏其他按钮一个路子，不引图标库） */
  icon: string
  label: string
  /** 右侧小注：快捷键、开关状态之类 */
  hint?: string
  /** 开关类项目：亮起来表示开着 */
  on?: boolean
  disabled?: boolean
  /** 插一条分隔线 */
  divider?: boolean
  /** 折叠分组：点标题展开/收起，子项缩进显示 */
  children?: MenuItem[]
  onSelect?: () => void
}

interface Props {
  items: MenuItem[]
  title?: string
}

/**
 * 标题栏的「⋯ 更多」：把导出 / 历史 / 专注 / 打字机 / 主题这些
 * 不常用的按钮收进一个折叠菜单，标题栏只留写作相关的那几个，
 * 沉浸感干净不少。
 */
export default function MoreMenu({ items, title = '更多' }: Props) {
  const [open, setOpen] = useState(false)
  /** 展开着哪几个折叠分组（默认都收起，菜单才不会长到屏幕外） */
  const [expanded, setExpanded] = useState<string[]>([])
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div style={{ position: 'relative' }} ref={box}>
      <button
        className={'btn ghost icon' + (open ? ' on' : '')}
        onClick={() => setOpen((v) => !v)}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        ⋯
      </button>

      {open && (
        <div className="menu more" role="menu">
          {items.map((item) => {
            const isGroup = Boolean(item.children?.length)
            const isOpen = expanded.includes(item.key)
            return (
              <div key={item.key}>
                {item.divider && <div className="mi-sep" />}
                <button
                  className={'mi' + (item.on ? ' on' : '') + (isGroup ? ' group' : '')}
                  role="menuitem"
                  aria-expanded={isGroup ? isOpen : undefined}
                  disabled={item.disabled}
                  title={item.hint}
                  onClick={() => {
                    if (isGroup) {
                      setExpanded((list) =>
                        list.includes(item.key) ? list.filter((k) => k !== item.key) : [...list, item.key],
                      )
                      return
                    }
                    setOpen(false)
                    item.onSelect?.()
                  }}
                >
                  <span className="mi-icon"><Glyph g={item.icon} /></span>
                  <span className="mi-label">{item.label}</span>
                  {item.hint && <span className="mi-hint">{item.hint}</span>}
                  {isGroup && <span className="mi-caret">{isOpen ? '▾' : '▸'}</span>}
                </button>

                {isGroup &&
                  isOpen &&
                  item.children!.map((child) => (
                    <div key={child.key} className="mi-sub">
                      {child.divider && <div className="mi-sep" />}
                      <button
                        className={'mi' + (child.on ? ' on' : '')}
                        role="menuitem"
                        disabled={child.disabled}
                        title={child.hint}
                        onClick={() => {
                          setOpen(false)
                          child.onSelect?.()
                        }}
                      >
                        <span className="mi-icon"><Glyph g={child.icon} /></span>
                        <span className="mi-label">{child.label}</span>
                        {child.hint && <span className="mi-hint">{child.hint}</span>}
                      </button>
                    </div>
                  ))}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
