import { useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * 退场动画。
 *
 * 界面里的弹窗、抽屉、面板都是「条件为真就挂上、为假就摘掉」，入场有动画，**退场是瞬间消失**。
 * 用 `<Presence show={…}>` 包一层：`show` 变假时不立刻摘，先挂上 `data-leaving`
 * 播一段退场动画（样式在 44-motion-exit.css），播完再卸载。
 *
 * 几个要点：
 *   · 外层是 `display: contents` 的壳，不参与布局，子元素的定位 / flex 行为不受影响。
 *   · 退场期间渲染的是**最后一次 show 为真时的 children**，所以条件里依赖的数据
 *     （比如 `doc` 已经变成 null）不会让内容在退场的那 180ms 里突然变空。
 *   · 退场中的内容 pointer-events 关掉，不会再被点到；再次 show 立刻中断退场、原地回来。
 *   · 想让系统的「减少动效」生效时，全局的 respect-motion 规则会把动画压成一帧，
 *     壳仍会等 exitMs 才卸载，肉眼看就是瞬间关闭。
 */
export type PresenceVariant = 'pop' | 'slide-right' | 'slide-left' | 'slide-up' | 'fade'

interface Props {
  show: boolean
  children: ReactNode
  /** 退场动画时长，要和 CSS 里的一致（默认 180ms） */
  exitMs?: number
  variant?: PresenceVariant
}

export default function Presence({ show, children, exitMs = 180, variant = 'pop' }: Props) {
  const [mounted, setMounted] = useState(show)
  const [leaving, setLeaving] = useState(false)
  const last = useRef<ReactNode>(children)
  if (show) last.current = children

  useEffect(() => {
    if (show) {
      setMounted(true)
      setLeaving(false)
      return
    }
    // 从来没显示过（或已经卸载）：什么都不用做
    if (!mounted) return
    setLeaving(true)
    const t = window.setTimeout(() => {
      setMounted(false)
      setLeaving(false)
    }, exitMs)
    return () => window.clearTimeout(t)
    // mounted 故意不进依赖：它在退场结束时才变，进依赖会把定时器重置掉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, exitMs])

  if (!show && !mounted) return null
  return (
    <div className="presence" data-leaving={!show || leaving ? '' : undefined} data-variant={variant}>
      {show ? children : last.current}
    </div>
  )
}
