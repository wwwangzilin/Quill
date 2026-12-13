import { useEffect, useRef, useState } from 'react'
import { toast, type ToastItem } from './toast'
import { useFlip } from './useFlip'

/** 退场动画的时长，和 44-motion-exit.css 里的 toast-out 一致 */
const LEAVE_MS = 220

type Shown = ToastItem & { leaving?: boolean }

const ICON: Record<ToastItem['kind'], string> = {
  success: '✓',
  error: '!',
  info: 'i',
}

export default function ToastHost() {
  const [live, setLive] = useState<ToastItem[]>([])
  /** 实际渲染的：在 live 的基础上，把刚被移除的留在原位播完退场再摘掉 */
  const [items, setItems] = useState<Shown[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const timers = useRef<Map<number, number>>(new Map())

  useEffect(() => toast.subscribe(setLive), [])
  useEffect(() => {
    const map = timers.current
    return () => map.forEach((t) => window.clearTimeout(t))
  }, [])

  useEffect(() => {
    setItems((prev) => {
      const liveById = new Map(live.map((t) => [t.id, t]))
      const out: Shown[] = []
      // 先按之前的顺序走一遍：还在的更新内容，没了的标 leaving 留在原位
      for (const p of prev) {
        const cur = liveById.get(p.id)
        if (cur) {
          out.push(cur)
          liveById.delete(p.id)
        } else {
          out.push({ ...p, leaving: true })
          if (!p.leaving && !timers.current.has(p.id)) {
            const id = p.id
            timers.current.set(
              id,
              window.setTimeout(() => {
                timers.current.delete(id)
                setItems((cur2) => cur2.filter((x) => x.id !== id))
              }, LEAVE_MS),
            )
          }
        }
      }
      // 再接上新来的
      for (const t of liveById.values()) out.push(t)
      return out
    })
  }, [live])

  // 成员 / 顺序一变（含退场结束被摘掉），剩下的提示滑过去补位
  useFlip(listRef, items.map((t) => t.id).join('|'), { duration: 220 })

  if (!items.length) return null

  return (
    <div className="toasts" ref={listRef}>
      {items.map((t) => (
        <div key={t.id} data-flip-id={String(t.id)} className={`toast ${t.kind}${t.leaving ? ' leaving' : ''}`}>
          <span className="t-icon">{ICON[t.kind]}</span>
          <span className="t-body">
            <span className="t-text">{t.text}</span>
            {t.detail && <span className="t-detail">{t.detail}</span>}
            {/* 带按钮的提示（「上次读到这儿」这类）—— 按了才动，也按了才消失 */}
            {t.actions && t.actions.length > 0 && (
              <span className="t-acts">
                {t.actions.map((a) => (
                  <button
                    key={a.label}
                    className={'btn mini' + (a.primary ? ' primary' : ' ghost')}
                    onClick={() => {
                      a.run()
                      toast.dismiss(t.id)
                    }}
                  >
                    {a.label}
                  </button>
                ))}
              </span>
            )}
          </span>
        </div>
      ))}
    </div>
  )
}
