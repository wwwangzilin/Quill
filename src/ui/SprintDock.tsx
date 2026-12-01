import { useCallback, useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { countChars } from '../app/docUtils'
import { notifyNow } from '../app/useReadingReminder'
import {
  SPRINT_CHOICES,
  addToHistory,
  bestFor,
  feed,
  finish,
  formatClock,
  isDone,
  isRecord,
  loadActive,
  loadHistory,
  remainingMs,
  saveActive,
  saveHistory,
  startSprint,
  todayTotals,
  type Sprint,
  type SprintResult,
} from '../core/sprint'

interface Props {
  editor: Editor | null
  doc: { id: string; title: string } | null
  /** 「写作冲刺」菜单项打开的设置 / 进度面板 */
  panelOpen: boolean
  onPanelClose: () => void
}

/**
 * 写作冲刺：右下角一个计时条，时间到弹系统通知并给出这一轮写了多少字。
 * 状态存在本机，刷新 / 重开后能接着走；离开期间到点的，回来会直接给结果。
 */
export default function SprintDock({ editor, doc, panelOpen, onPanelClose }: Props) {
  const [sprint, setSprint] = useState<Sprint | null>(() => loadActive())
  const [history, setHistory] = useState<SprintResult[]>(() => loadHistory())
  const [now, setNow] = useState(() => Date.now())
  const [result, setResult] = useState<{ r: SprintResult; record: boolean } | null>(null)
  const sprintRef = useRef(sprint)
  sprintRef.current = sprint
  const historyRef = useRef(history)
  historyRef.current = history
  /** 当前编辑的是不是冲刺开始时那一篇；换了篇就先不记，回来后重新定基线 */
  const rebase = useRef(false)

  const update = useCallback((s: Sprint | null) => {
    sprintRef.current = s
    setSprint(s)
    saveActive(s)
  }, [])

  const conclude = useCallback(
    (early: boolean) => {
      const s = sprintRef.current
      if (!s) return
      const r = finish(s, Date.now(), early)
      const next = addToHistory(historyRef.current, r)
      const record = isRecord(next, next[next.length - 1])
      setHistory(next)
      saveHistory(next)
      update(null)
      setResult({ r, record })
      if (!early) {
        void notifyNow('写作冲刺结束', `${r.actual} 分钟，写了 ${r.typed} 字${record ? '，新纪录！' : ''}`)
      }
    },
    [update],
  )

  // 计时：每秒刷新显示 + 检查是否到点（到点按「结束时刻」判断，不靠累加）
  useEffect(() => {
    if (!sprint) return
    const t = window.setInterval(() => {
      setNow(Date.now())
      const s = sprintRef.current
      if (s && isDone(s)) conclude(false)
    }, 1000)
    return () => window.clearInterval(t)
  }, [sprint?.startedAt, conclude]) // eslint-disable-line react-hooks/exhaustive-deps

  // 重开应用时发现已经过了结束时刻：直接结算
  useEffect(() => {
    const s = sprintRef.current
    if (s && isDone(s)) conclude(false)
  }, [conclude])

  // 跟字数：编辑器每次更新（节流）累计新增
  useEffect(() => {
    if (!editor || !sprint) return
    let timer: number | undefined
    const sample = () => {
      const s = sprintRef.current
      if (!s || editor.isDestroyed || !doc) return
      if (doc.id !== s.docId) {
        rebase.current = true
        return
      }
      const chars = countChars(editor.getJSON())
      if (rebase.current) {
        rebase.current = false
        update({ ...s, last: chars })
        return
      }
      const next = feed(s, chars)
      if (next !== s) update(next)
    }
    const onUpdate = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(sample, 1200)
    }
    editor.on('update', onUpdate)
    sample()
    return () => {
      editor.off('update', onUpdate)
      window.clearTimeout(timer)
    }
  }, [editor, doc?.id, sprint?.startedAt]) // eslint-disable-line react-hooks/exhaustive-deps

  const begin = (minutes: number) => {
    if (!editor || editor.isDestroyed || !doc) return
    rebase.current = false
    setNow(Date.now())
    update(startSprint(doc.id, doc.title, minutes, countChars(editor.getJSON())))
    onPanelClose()
  }

  const today = todayTotals(history)

  return (
    <>
      {sprint && (
        <div className="sp-pill" role="timer" aria-label="写作冲刺">
          <span className="sp-clock">{formatClock(remainingMs(sprint, now))}</span>
          <span className="sp-typed">+{sprint.typed} 字</span>
          <button className="sp-stop" onClick={() => conclude(true)} title="提前结束并结算">
            结束
          </button>
        </div>
      )}

      {panelOpen && (
        <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onPanelClose()}>
          <div className="modal sp" role="dialog" aria-label="写作冲刺">
            <h3>写作冲刺</h3>
            {sprint ? (
              <>
                <p className="rk-hint">
                  正在冲刺《{sprint.docTitle}》，剩 {formatClock(remainingMs(sprint, now))}，已写 {sprint.typed} 字。
                </p>
                <div className="modal-actions">
                  <button className="btn ghost" onClick={onPanelClose}>
                    继续写
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      conclude(true)
                      onPanelClose()
                    }}
                  >
                    提前结束
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="rk-hint">选个时长，开始后只管写。字数按「累计新增」算，中途删了重写也不吃亏。</p>
                <div className="sp-choices">
                  {SPRINT_CHOICES.map((m) => {
                    const best = bestFor(history, m)
                    return (
                      <button key={m} className="btn sp-choice" disabled={!doc || !editor} onClick={() => begin(m)}>
                        <b>{m} 分钟</b>
                        <span>{best ? `最佳 ${best.typed} 字` : '还没有记录'}</span>
                      </button>
                    )
                  })}
                </div>
                {today.count > 0 && (
                  <p className="rk-hint">
                    今天已冲刺 {today.count} 次，共写 {today.typed} 字。
                  </p>
                )}
                <div className="modal-actions">
                  <button className="btn ghost" onClick={onPanelClose}>
                    关闭
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {result && (
        <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && setResult(null)}>
          <div className="modal sp" role="dialog" aria-label="冲刺结果">
            <h3>{result.r.early ? '冲刺结束' : '时间到'}</h3>
            <div className="sp-big">{result.r.typed} 字</div>
            <p className="rk-hint">
              {result.r.actual} 分钟，平均每分钟 {result.r.perMin} 字
              {result.record && ' · 这是 ' + result.r.planned + ' 分钟冲刺里的新纪录！'}
            </p>
            <div className="modal-actions">
              <button className="btn primary" onClick={() => setResult(null)}>
                好
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
