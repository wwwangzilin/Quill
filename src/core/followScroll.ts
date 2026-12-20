/**
 * 「跟随滚动」：打字机模式里让光标始终停在视口固定位置的那段滚动。
 *
 * 为什么不用 `scrollBy({ behavior: 'smooth' })`：
 * 原生平滑滚动由系统 / WebView 的「动画效果」开关决定 —— 系统关了动画，
 * 它就变成一步跳到位；开着，每敲一个字都会新起一段动画，快速输入时
 * 多段动画互相叠加，画面发飘、过冲。同一份设置在不同机器上手感完全不同。
 *
 * 这里自己用 requestAnimationFrame 做指数缓动，并且：
 *   · 只维护一个目标位置，新的跟随请求是「改目标」而不是「再起一段动画」，不会叠加；
 *   · 是否播放动画只看应用自己的动效策略（motionAllowed），与系统开关无关；
 *   · 用户自己滚轮 / 触摸 / 按下时立刻让路，不跟人抢滚动条。
 */
import { motionAllowed } from './motion.ts'

export interface FollowScrollEnv {
  raf: (cb: (t: number) => void) => number
  caf: (id: number) => void
  allowMotion: () => boolean
}

export interface FollowScroller {
  /** 把视口再往下滚 delta 像素（负数为往上），以当前位置为基准 */
  by(delta: number): void
  /** 停掉正在进行的动画并解除监听 */
  dispose(): void
}

/** 缓动时间常数（毫秒）：越小越跟手。约 90ms ≈ 一次回车后 ~0.3s 稳定 */
const TAU_MS = 90
/** 单帧时间上限：切标签页回来时避免一帧吃掉全部位移 */
const MAX_DT = 50
/** 离目标不足这个距离就直接吸附，避免无限逼近 */
const SNAP_PX = 0.5

const DEFAULT_ENV: FollowScrollEnv = {
  raf: (cb) => requestAnimationFrame(cb),
  caf: (id) => cancelAnimationFrame(id),
  allowMotion: motionAllowed,
}

export function createFollowScroller(
  el: HTMLElement,
  env: Partial<FollowScrollEnv> = {},
): FollowScroller {
  const { raf, caf, allowMotion } = { ...DEFAULT_ENV, ...env }
  let target = 0
  let frame = 0
  let last = 0

  const clamp = (v: number) => Math.max(0, Math.min(v, el.scrollHeight - el.clientHeight))

  const stop = () => {
    if (frame) caf(frame)
    frame = 0
  }

  const tick = (t: number) => {
    const dt = last ? Math.min(t - last, MAX_DT) : 16
    last = t
    const cur = el.scrollTop
    // 内容在动画途中变短（比如删了很多行）会让目标越界，每帧都夹一下
    target = clamp(target)
    const gap = target - cur
    if (Math.abs(gap) < SNAP_PX) {
      el.scrollTop = target
      frame = 0
      last = 0
      return
    }
    el.scrollTop = cur + gap * (1 - Math.exp(-dt / TAU_MS))
    frame = raf(tick)
  }

  // 用户自己动手滚的时候，立刻放弃剩余的位移
  const yield_ = () => stop()
  el.addEventListener('wheel', yield_, { passive: true })
  el.addEventListener('touchstart', yield_, { passive: true })
  el.addEventListener('pointerdown', yield_, { passive: true })

  return {
    by(delta) {
      // 以「当前实际位置」为基准：动画途中光标坐标已经反映了当前位置，
      // 所以 delta 恰好是剩余距离，新目标 ≈ 旧目标，不会越滚越远
      target = clamp(el.scrollTop + delta)
      if (!allowMotion()) {
        stop()
        last = 0
        el.scrollTop = target
        return
      }
      if (!frame) {
        last = 0
        frame = raf(tick)
      }
    },
    dispose() {
      stop()
      last = 0
      el.removeEventListener('wheel', yield_)
      el.removeEventListener('touchstart', yield_)
      el.removeEventListener('pointerdown', yield_)
    },
  }
}
