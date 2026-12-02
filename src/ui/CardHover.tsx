import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { buildMatcher, cardAt, type Card } from '../core/cards'

interface Tip {
  card: Card
  x: number
  y: number
}

/**
 * 悬停提示：鼠标停在编辑器里的人名 / 地名上，旁边浮出那张设定卡。
 * 不改编辑器内容、不加装饰，只在鼠标移动时查一下「指着的这个位置在哪个名字上」。
 */
export default function CardHover({ editor, cards }: { editor: Editor | null; cards: Card[] }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!editor || editor.isDestroyed || !cards.length) {
      setTip(null)
      return
    }
    const matcher = buildMatcher(cards)
    const dom = editor.view.dom as HTMLElement
    let lastKey = ''
    const onMove = (e: MouseEvent) => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        if (editor.isDestroyed) return
        const hit = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
        if (!hit) {
          lastKey = ''
          setTip(null)
          return
        }
        const $p = editor.state.doc.resolve(hit.pos)
        const block = $p.parent
        if (!block.isTextblock) {
          setTip(null)
          return
        }
        const text = block.textBetween(0, block.content.size, undefined, '￼')
        const card = cardAt(matcher, text, $p.parentOffset)
        const key = card ? card.id + ':' + $p.start() + ':' + $p.parentOffset : ''
        if (key === lastKey) return
        lastKey = key
        setTip(card ? { card, x: e.clientX, y: e.clientY } : null)
      }, 180)
    }
    const onLeave = () => {
      window.clearTimeout(timer.current)
      lastKey = ''
      setTip(null)
    }
    dom.addEventListener('mousemove', onMove)
    dom.addEventListener('mouseleave', onLeave)
    dom.addEventListener('keydown', onLeave)
    return () => {
      window.clearTimeout(timer.current)
      dom.removeEventListener('mousemove', onMove)
      dom.removeEventListener('mouseleave', onLeave)
      dom.removeEventListener('keydown', onLeave)
    }
  }, [editor, cards])

  if (!tip) return null
  const w = 260
  const left = Math.min(tip.x + 12, window.innerWidth - w - 12)
  const below = tip.y + 150 < window.innerHeight
  return (
    <div className="cd-tip" style={{ left, top: below ? tip.y + 18 : undefined, bottom: below ? undefined : window.innerHeight - tip.y + 12, width: w }} role="tooltip">
      <div className="cd-tip-h">
        <b>{tip.card.name}</b>
        <span>{tip.card.kind}</span>
      </div>
      {tip.card.aliases.length > 0 && <div className="cd-tip-a">又称 {tip.card.aliases.join('、')}</div>}
      <div className="cd-tip-n">{tip.card.note || '（还没写设定）'}</div>
    </div>
  )
}
