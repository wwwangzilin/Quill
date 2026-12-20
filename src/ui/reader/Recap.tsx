import { useEffect, useRef, useState } from 'react'
import { aiAvailable, aiStatus, aiStream } from '../../core/ai'
import { readPos } from '../../core/lastPos'
import {
  AWAY_DAYS,
  DEFAULT_WINDOW,
  RECAP_WINDOWS,
  awayDays,
  clearNotes,
  generateRecap,
  recapRange,
  type Recap as RecapResult,
} from '../../core/recap'
import { Icon } from '../Icon'

interface Props {
  docId: string
  /** 当前章下标 */
  ci: number
  titles: string[]
  /** 取第 i 章的纯文字（和页面显示同一条管线） */
  loadChapterText: (i: number) => Promise<string>
  /** 由外部（顶栏「⋯」菜单）控制开合；不给就自己管 */
  openState?: [boolean, React.Dispatch<React.SetStateAction<boolean>>]
  /** 不画顶栏上的按钮，只保留弹层 —— 入口收进了菜单 */
  bare?: boolean
}

/** 同时在途的「章笔记」请求数：快一点，又不至于撞上接口限速 */
const POOL = 3

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160)

/**
 * 阅读器工具条上的「前情提要」。
 *
 * 防剧透：只取当前章**之前**的章节（recapRange），当前章及之后的文字不会发给 AI。
 * 章笔记按「章名 + 正文摘要」缓存在本机，往后读时前面的不用重新生成。
 */
export default function Recap({ docId, ci, titles, loadChapterText, openState, bare }: Props) {
  const own = useState(false)
  const [open, setOpen] = openState ?? own
  const [win, setWin] = useState<number>(DEFAULT_WINDOW)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [err, setErr] = useState('')
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [res, setRes] = useState<{ r: RecapResult; forCi: number; from: number; to: number } | null>(null)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const runId = useRef(0)

  /* 隔了几天没读：按钮上亮个小点，提醒「可以看看前情」。挂载时读一次，之后阅读会刷新位置 */
  const [away] = useState(() => awayDays(readPos(docId)?.at, Date.now()))

  // 换书：清掉上一本的结果，并让在途的生成作废
  useEffect(() => {
    runId.current += 1
    setRes(null)
    setErr('')
    setBusy(false)
    setProgress('')
  }, [docId])

  useEffect(() => {
    if (!open) return
    let alive = true
    void aiStatus().then((s) => alive && setHasKey(Boolean(s?.hasKey)))
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => {
      alive = false
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])

  if (!aiAvailable() || titles.length < 2) return null

  const range = recapRange(ci, win)

  const run = async () => {
    if (!range || busy) return
    const id = ++runId.current
    const isStale = () => runId.current !== id
    setBusy(true)
    setErr('')
    setRes(null)
    try {
      const out = await generateRecap({
        docId,
        ci,
        win,
        titles,
        loadText: loadChapterText,
        complete: (req) => aiStream(req, () => {}),
        onProgress: (t) => !isStale() && setProgress(t),
        isStale,
        pool: POOL,
      })
      if (out && !isStale()) setRes({ r: out.recap, forCi: ci, from: out.from, to: out.to })
    } catch (e) {
      if (!isStale()) setErr(msg(e))
    } finally {
      if (!isStale()) {
        setBusy(false)
        setProgress('')
      }
    }
  }

  const outdated = res !== null && res.forCi !== ci

  return (
    <span className="recap-wrap" ref={wrapRef}>
      {!bare && (
        <button
          className={'btn ghost icon' + (away >= AWAY_DAYS ? ' recap-away' : '')}
          onClick={() => setOpen((v) => !v)}
          title={away >= AWAY_DAYS ? `隔了 ${away} 天没读 · 看看前情提要` : '前情提要（只用你读过的章节，不剧透）'}
          aria-expanded={open}
        >
          <Icon name="sparkles" />
        </button>
      )}
      {open && (
        <div className="recap-pop" onMouseDown={(e) => e.stopPropagation()}>
          <div className="goal-pop-title">前情提要</div>
          {!range ? (
            <div className="goal-pop-tip">还在第一章，没有前情可回顾。</div>
          ) : (
            <>
              <div className="recap-win" role="radiogroup" aria-label="回看章数">
                <span>回看最近</span>
                {RECAP_WINDOWS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    role="radio"
                    aria-checked={win === w}
                    className={win === w ? 'on' : ''}
                    disabled={busy}
                    onClick={() => setWin(w)}
                  >
                    {w}
                  </button>
                ))}
                <span>章</span>
              </div>
              <div className="goal-pop-tip">
                只用第 {range.from + 1}~{range.to + 1} 章（你已读过的）生成，这些章节的文字会发给你配置的 AI 服务；当前章和之后的内容不会发出去。
              </div>
              {hasKey === false && (
                <div className="recap-err">还没配置 AI：请先在设置里填好接口地址、模型和 API Key。</div>
              )}
              <div className="recap-actions">
                <button className="btn primary" onClick={() => void run()} disabled={busy || hasKey === false}>
                  {busy ? progress || '生成中…' : res ? '重新生成' : '生成前情提要'}
                </button>
                {!busy && (
                  <button
                    className="btn ghost"
                    title="清掉这本书缓存的章节笔记（改了章节规则、或想让 AI 重新读一遍时用）"
                    onClick={() => {
                      clearNotes(docId)
                      setRes(null)
                    }}
                  >
                    清缓存
                  </button>
                )}
              </div>
              {err && <div className="recap-err">生成失败：{err}</div>}
              {res && (
                <div className="recap-body">
                  {outdated && (
                    <div className="goal-pop-tip">这是读到第 {res.to + 2} 章时生成的，已经翻页了，可以重新生成。</div>
                  )}
                  <p className="recap-text">{res.r.recap}</p>
                  {res.r.characters.length > 0 && (
                    <>
                      <div className="recap-sub">人物现状</div>
                      <ul className="recap-chars">
                        {res.r.characters.map((c) => (
                          <li key={c.n}>
                            <b>{c.n}</b>
                            {c.d && <span>{c.d}</span>}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  <div className="goal-pop-tip">由 AI 根据章节概括生成，可能有疏漏，以原文为准。</div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </span>
  )
}
