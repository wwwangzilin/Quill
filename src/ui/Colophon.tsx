import { useState } from 'react'
import { pickColophon } from '../core/colophons'

/**
 * 空状态里的题跋：竖排的一句古诗 + 落款（落款下面盖一枚朱砂小印，印是样式里的伪元素）。
 * 只有水墨主题会显示（styles/45-theme-ink.css），其余主题里它是 display:none，不占位置也不被读屏念。
 * 每次挂载随机挑一句；挂载期间不变（用 useState 的惰性初始值，重渲染不会换）。
 */
export default function Colophon() {
  const [c] = useState(() => pickColophon())
  return (
    <div className="welcome-colophon" aria-hidden="true">
      <span className="c-text">{c.text}</span>
      <span className="c-by">{c.by}</span>
    </div>
  )
}
