import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * 列表挪位动画（FLIP：First, Last, Invert, Play）。
 *
 * 列表增删 / 排序之后，元素会瞬间跳到新位置。给容器里要动的元素标上 `data-flip-id`，
 * 每次 `key` 变化（用它代表「顺序 / 成员变了」）就量一遍新位置，和上次的比，
 * 差多少就先反向平移回去、再放开让它滑到位 —— 邻居顺滑地补上空位，而不是跳。
 *
 * 实现上的几个取舍：
 *   · 用 WAAPI 的 `translate` 属性（独立的 translate），不碰元素自己的 transform，
 *     所以不和悬停放大、拖动倾斜之类已有的 transform 打架。
 *   · 量位置前先取消上一轮没播完的挪位动画，量到的才是真实的布局位置，不是动画中途的位置。
 *   · 窗口缩放会让位置整体变化，那一次不算「挪位」，只重新记录。
 *   · 新出现的元素没有旧位置，不动（它们有自己的入场动画）。
 */
export function useFlip(
  ref: RefObject<HTMLElement | null>,
  key: string,
  opts: { duration?: number } = {},
): void {
  const duration = opts.duration ?? 260
  const prev = useRef<Map<string, { x: number; y: number }>>(new Map())
  const stale = useRef(false)

  useEffect(() => {
    const mark = () => {
      stale.current = true
    }
    window.addEventListener('resize', mark)
    return () => window.removeEventListener('resize', mark)
  }, [])

  useLayoutEffect(() => {
    const root = ref.current
    if (!root) {
      prev.current = new Map()
      return
    }
    const els = [...root.querySelectorAll<HTMLElement>('[data-flip-id]')]
    // 先停掉没播完的挪位动画，再量真实的布局位置
    for (const el of els) {
      if (typeof el.getAnimations === 'function') {
        for (const a of el.getAnimations()) if (a.id === 'flip') a.cancel()
      }
    }
    const rootRect = root.getBoundingClientRect()
    const now = new Map<string, { x: number; y: number }>()
    for (const el of els) {
      const r = el.getBoundingClientRect()
      now.set(el.dataset.flipId!, {
        x: r.left - rootRect.left + root.scrollLeft,
        y: r.top - rootRect.top + root.scrollTop,
      })
    }
    const before = prev.current
    prev.current = now
    if (stale.current) {
      stale.current = false
      return
    }
    if (!before.size || !els.length || typeof els[0].animate !== 'function') return
    for (const el of els) {
      const id = el.dataset.flipId!
      const o = before.get(id)
      const n = now.get(id)
      if (!o || !n) continue
      const dx = o.x - n.x
      const dy = o.y - n.y
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue
      el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], {
        id: 'flip',
        duration,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      })
    }
    // key 代表「成员 / 顺序变了」；ref 是稳定的
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, duration])
}
