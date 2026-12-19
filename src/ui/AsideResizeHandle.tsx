import { useRef } from 'react'

export const ASIDE_W_DEFAULT = 320
export const ASIDE_W_MIN = 280
export const ASIDE_W_MAX = 640
/** 右栏展开时，正文至少要留出的宽度 —— 窄窗口里右栏再宽也不能把正文挤没 */
export const ASIDE_EDITOR_MIN = 400
const KEY_STEP = 16

/** 宽度夹在 [最小, 最大] 之间；窗口太窄时 App 那边另有 60vw 的上限兜底 */
export function clampAsideW(w: number): number {
  if (!Number.isFinite(w)) return ASIDE_W_DEFAULT
  return Math.min(ASIDE_W_MAX, Math.max(ASIDE_W_MIN, Math.round(w)))
}

/**
 * 当前窗口下右栏最宽能到多少：窗口宽 − 左栏 − 正文最小宽度，再夹进 [最小, 640]。
 * 和 App 里 `--aside-w` 的 CSS 上限是同一个算式，拖的时候才不会「拖了没反应」。
 */
export function asideMax(): number {
  if (typeof window === 'undefined') return ASIDE_W_MAX
  const sb =
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w')) || 264
  return Math.min(ASIDE_W_MAX, Math.max(ASIDE_W_MIN, window.innerWidth - sb - ASIDE_EDITOR_MIN))
}

interface Props {
  width: number
  /** 拖动过程中每一帧调用，只改本地 state */
  onResize: (w: number) => void
  /** 松手 / 键盘调整 / 双击复位时调用，用来落盘 */
  onCommit: (w: number) => void
  /** 开始 / 结束拖动，用来临时关掉收起动画 */
  onDragChange: (dragging: boolean) => void
}

/**
 * 右栏左边缘的拖动条。
 *
 * - 往左拖变宽，往右拖变窄；松手后宽度记进 localStorage
 * - 上限随窗口走：窄窗口里最宽只到「正文还剩 400px」为止
 * - 双击回到默认宽度
 * - 聚焦后 ←/→ 每次调 16px（键盘也能调）
 */
export default function AsideResizeHandle({ width, onResize, onCommit, onDragChange }: Props) {
  const drag = useRef<{ startX: number; startW: number; last: number } | null>(null)

  /** 屏幕上实际显示的宽度（存的值可能比当前窗口允许的更宽） */
  const shown = Math.min(width, asideMax())

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { startX: e.clientX, startW: shown, last: shown }
    onDragChange(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const next = Math.min(asideMax(), clampAsideW(d.startW + (d.startX - e.clientX)))
    if (next === d.last) return
    d.last = next
    onResize(next)
  }

  const finish = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    onDragChange(false)
    onCommit(d.last)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = Math.min(asideMax(), clampAsideW(shown + (e.key === 'ArrowLeft' ? KEY_STEP : -KEY_STEP)))
    onResize(next)
    onCommit(next)
  }

  const reset = () => {
    onResize(ASIDE_W_DEFAULT)
    onCommit(ASIDE_W_DEFAULT)
  }

  return (
    <div
      className="aside-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整右栏宽度"
      aria-valuemin={ASIDE_W_MIN}
      aria-valuemax={asideMax()}
      aria-valuenow={shown}
      tabIndex={0}
      title="拖动调整宽度 · 双击复原"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onDoubleClick={reset}
      onKeyDown={onKeyDown}
    />
  )
}
