import { useEffect, useRef } from 'react'
import { Glyph } from './Icon'
import type { SlashItem, SlashView } from '../editor/slashItems'

export type { SlashItem }

interface Props {
  view: SlashView
  /** 在摊平列表里的下标 */
  index: number
  x: number
  y: number
  onPick: (item: SlashItem) => void
}

export default function SlashMenu({ view, index, x, y, onPick }: Props) {
  const onRef = useRef<HTMLButtonElement | null>(null)

  // 用方向键走到可视区之外时，让选中项自己滚进来
  useEffect(() => {
    onRef.current?.scrollIntoView({ block: 'nearest' })
  }, [index, view])

  if (!view.list.length) return null

  let flat = -1
  return (
    <div className="slash-menu" style={{ left: x, top: y }}>
      {view.sections.map((sec, si) => (
        <div key={sec.label ?? `s${si}`} className="slash-section">
          {sec.label && <div className="slash-head">{sec.label}</div>}
          {sec.items.map((item) => {
            flat += 1
            const on = flat === index
            return (
              <button
                key={item.id}
                ref={on ? onRef : undefined}
                className={'slash-item' + (on ? ' on' : '')}
                onMouseDown={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onPick(item)
                }}
              >
                <span className="glyph">
                  <Glyph g={item.glyph} />
                </span>
                <span className="label">{item.label}</span>
                <span className="hint">{item.hint}</span>
              </button>
            )
          })}
        </div>
      ))}
      <div className="slash-foot">
        {view.hidden > 0 && <div className="slash-more">还有 {view.hidden} 项，输入关键字查找</div>}
        ↑↓ 选择 · Enter / Tab 确认 · Esc 关闭
      </div>
    </div>
  )
}
