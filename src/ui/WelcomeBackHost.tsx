import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Presence from './Presence'
import { welcomeBack, type WelcomeBackItem } from './welcomeBack'
import { posLabel } from '../core/lastPos'
import { formatWhen } from '../core/time'

/** 放着不管，这么久之后自己收起来 */
const AUTO_HIDE_MS = 15_000
/** 鼠标移开之后再留一会儿，别刚挪走就没了 */
const LEAVE_HIDE_MS = 4_000
/** 贴着编辑区右下角时，离边缘的距离 */
const EDGE = 18

/**
 * Word 那种「欢迎回来」小卡片：安静地停在编辑区右下角，
 * 点一下回到上次离开的地方；不点，写字、往下翻、过一会儿它自己就走了。
 * 挂在 App 里一份就够。
 */
export default function WelcomeBackHost() {
  const [item, setItem] = useState<WelcomeBackItem | null>(null)
  const [place, setPlace] = useState<{ right: number; bottom: number } | null>(null)
  const timer = useRef(0)

  useEffect(() => welcomeBack.subscribe(setItem), [])

  const arm = useCallback((ms: number) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => welcomeBack.dismiss(), ms)
  }, [])

  useEffect(() => {
    if (!item) return
    arm(AUTO_HIDE_MS)
    return () => window.clearTimeout(timer.current)
  }, [item, arm])

  // 贴着编辑区：窗口缩放 / 侧栏开合时跟着挪
  useEffect(() => {
    if (!item) return
    const measure = () => {
      const el = item.anchor?.()
      if (!el) return setPlace(null)
      const r = el.getBoundingClientRect()
      setPlace({
        right: Math.max(EDGE, window.innerWidth - r.right + EDGE),
        bottom: Math.max(EDGE, window.innerHeight - r.bottom + EDGE),
      })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [item])

  const resume = () => {
    if (!item) return
    item.resume()
    welcomeBack.dismiss()
  }

  return createPortal(
    <Presence show={Boolean(item)} variant="slide-right" exitMs={200}>
      {item && (
        <div
          className={'welcome-back' + (place ? '' : ' floating')}
          style={place ? { right: place.right, bottom: place.bottom } : undefined}
          role="status"
          onMouseEnter={() => window.clearTimeout(timer.current)}
          onMouseLeave={() => arm(LEAVE_HIDE_MS)}
        >
          <button type="button" className="wb-main" onClick={resume}>
            <span className="wb-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
                <path d="M6 3h12v18l-6-4.5L6 21z" />
              </svg>
            </span>
            <span className="wb-text">
              <b className="wb-title">欢迎回来！</b>
              <span className="wb-sub">从上次离开的地方继续阅读</span>
              <span className="wb-meta">
                {posLabel(item.pos)} · {formatWhen(item.pos.at)}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="wb-close"
            aria-label="关闭"
            title="关闭（从头看）"
            onClick={() => welcomeBack.dismiss()}
          >
            ×
          </button>
        </div>
      )}
    </Presence>,
    document.body,
  )
}
