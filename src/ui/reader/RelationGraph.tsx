import { useEffect, useMemo, useRef, useState } from 'react'
import { aiAvailable, aiStatus, aiStream } from '../../core/ai'
import { collectNotes, recapRange } from '../../core/recap'
import {
  DEFAULT_REL_WINDOW,
  REL_WINDOWS,
  applyLabels,
  buildGraph,
  buildRelPrompt,
  clearLabels,
  layout,
  loadLabels,
  parseRelations,
  relKey,
  saveLabels,
  type Graph,
} from '../../core/relations'
import { Icon } from '../Icon'

interface Props {
  docId: string
  /** 当前章下标 */
  ci: number
  titles: string[]
  loadChapterText: (i: number) => Promise<string>
  /** 由外部（顶栏「⋯」菜单）控制开合；不给就自己管 */
  openState?: [boolean, React.Dispatch<React.SetStateAction<boolean>>]
  /** 不画顶栏上的按钮，只保留弹层 —— 入口收进了菜单 */
  bare?: boolean
}

const W = 640
const H = 440
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160)

/**
 * 阅读器工具条上的「人物关系图」。
 *
 * 防剧透：和前情提要一样，只用当前章**之前**的章节；人物、出场、同章共现来自章笔记
 * （和前情提要共用缓存，通常不用再花调用），只有「关系是什么」问模型一次。
 */
export default function RelationGraph({ docId, ci, titles, loadChapterText, openState, bare }: Props) {
  const own = useState(false)
  const [open, setOpen] = openState ?? own
  const [win, setWin] = useState<number>(DEFAULT_REL_WINDOW)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [err, setErr] = useState('')
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [graph, setGraph] = useState<Graph | null>(null)
  const [meta, setMeta] = useState<{ from: number; to: number; forCi: number } | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const runId = useRef(0)

  useEffect(() => {
    runId.current += 1
    setGraph(null)
    setMeta(null)
    setSel(null)
    setErr('')
    setBusy(false)
    setProgress('')
  }, [docId])

  useEffect(() => {
    if (!open) return
    let alive = true
    void aiStatus().then((s) => alive && setHasKey(Boolean(s?.hasKey)))
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation() // 别让阅读器顺手把整个阅读视图关了
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      alive = false
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const pos = useMemo(() => (graph ? layout(graph) : null), [graph])

  if (!aiAvailable() || titles.length < 2) return null

  const range = recapRange(ci, win)

  const run = async () => {
    if (!range || busy) return
    const id = ++runId.current
    const isStale = () => runId.current !== id
    setBusy(true)
    setErr('')
    setSel(null)
    try {
      const got = await collectNotes({
        docId,
        ci,
        win,
        titles,
        loadText: loadChapterText,
        complete: (req) => aiStream(req, () => {}),
        onProgress: (t) => !isStale() && setProgress(t),
        isStale,
        pool: 3,
      })
      if (!got || isStale()) return
      const base = buildGraph(got.items.map((x) => x.note))
      const m = { from: got.from, to: got.to, forCi: ci }
      if (base.nodes.length === 0) {
        setGraph(base)
        setMeta(m)
        return
      }
      const key = relKey(base, got.from, got.to)
      const cached = loadLabels(docId, key)
      if (cached) {
        setGraph(applyLabels(base, cached))
        setMeta(m)
        return
      }
      // 先把人物和共现画出来，关系标签随后补上
      setGraph(base)
      setMeta(m)
      setProgress('正在判断人物关系')
      const raw = await aiStream(buildRelPrompt(base, got.items.map((x) => x.note.s)), () => {})
      if (isStale()) return
      const labels = parseRelations(raw)
      saveLabels(docId, key, labels)
      setGraph(applyLabels(base, labels))
    } catch (e) {
      if (!isStale()) setErr(msg(e))
    } finally {
      if (!isStale()) {
        setBusy(false)
        setProgress('')
      }
    }
  }

  const selNode = graph?.nodes.find((n) => n.id === sel) ?? null
  const selEdges = graph && sel ? graph.edges.filter((e) => e.a === sel || e.b === sel) : []
  const nameOf = (id: string) => graph?.nodes.find((n) => n.id === id)?.name ?? id
  const maxCount = Math.max(1, ...(graph?.nodes.map((n) => n.count) ?? [1]))
  const maxW = Math.max(1, ...(graph?.edges.map((e) => e.weight) ?? [1]))
  const outdated = meta !== null && meta.forCi !== ci

  return (
    <>
      {!bare && (
        <button
          className="btn ghost icon"
          onClick={() => setOpen(true)}
          title="人物关系图（只用你读过的章节，不剧透）"
        >
          <Icon name="users" />
        </button>
      )}
      {open && (
        <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="modal rg" role="dialog" aria-label="人物关系图">
            <div className="rg-head">
              <h3>人物关系图</h3>
              <button className="btn ghost icon" onClick={() => setOpen(false)} title="关闭">
                ×
              </button>
            </div>
            {!range ? (
              <div className="goal-pop-tip">还在第一章，没有读过的内容可以分析。</div>
            ) : (
              <>
                <div className="recap-win" role="radiogroup" aria-label="回看章数">
                  <span>回看最近</span>
                  {REL_WINDOWS.map((w) => (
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
                  只用第 {range.from + 1}~{range.to + 1} 章（你已读过的）。这些章节的文字会发给你配置的 AI 服务；当前章和之后的内容不会发出去。
                </div>
                {hasKey === false && (
                  <div className="recap-err">还没配置 AI：请先在设置里填好接口地址、模型和 API Key。</div>
                )}
                <div className="recap-actions">
                  <button className="btn primary" onClick={() => void run()} disabled={busy || hasKey === false}>
                    {busy ? progress || '生成中…' : graph ? '重新生成' : '生成关系图'}
                  </button>
                  {!busy && graph && (
                    <button
                      className="btn ghost"
                      title="清掉这本书缓存的关系标签，下次重新让 AI 判断"
                      onClick={() => {
                        clearLabels(docId)
                        setGraph(null)
                        setMeta(null)
                      }}
                    >
                      清缓存
                    </button>
                  )}
                </div>
                {err && <div className="recap-err">生成失败：{err}</div>}
                {graph && outdated && meta && (
                  <div className="goal-pop-tip">这是读到第 {meta.to + 2} 章时生成的，已经翻页了，可以重新生成。</div>
                )}
                {graph && graph.nodes.length === 0 && (
                  <div className="goal-pop-tip">这几章里没有识别出明确的人物。</div>
                )}
                {graph && pos && graph.nodes.length > 0 && (
                  <>
                    <svg className="rg-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="人物关系图">
                      {graph.edges.map((e) => {
                        const a = pos.get(e.a)
                        const b = pos.get(e.b)
                        if (!a || !b) return null
                        const hot = sel !== null && (e.a === sel || e.b === sel)
                        const dim = sel !== null && !hot
                        return (
                          <g key={e.a + '|' + e.b} className={'rg-edge' + (hot ? ' hot' : '') + (dim ? ' dim' : '') + (e.label ? ' has' : '')}>
                            <line
                              x1={a.x * W}
                              y1={a.y * H}
                              x2={b.x * W}
                              y2={b.y * H}
                              strokeWidth={e.label ? 1.6 : 0.6 + (2 * e.weight) / maxW}
                            />
                            {e.label && (
                              <text x={((a.x + b.x) / 2) * W} y={((a.y + b.y) / 2) * H - 4} textAnchor="middle">
                                {e.label}
                              </text>
                            )}
                          </g>
                        )
                      })}
                      {graph.nodes.map((n) => {
                        const p = pos.get(n.id)
                        if (!p) return null
                        const r = 8 + (12 * n.count) / maxCount
                        return (
                          <g
                            key={n.id}
                            className={'rg-node' + (sel === n.id ? ' on' : '')}
                            transform={`translate(${p.x * W} ${p.y * H})`}
                            onClick={() => setSel(sel === n.id ? null : n.id)}
                          >
                            <circle r={r} />
                            <text y={r + 14} textAnchor="middle">
                              {n.name}
                            </text>
                          </g>
                        )
                      })}
                    </svg>
                    <div className="rg-info">
                      {selNode ? (
                        <>
                          <b>{selNode.name}</b>
                          <span>出场 {selNode.count} 章</span>
                          {selNode.aliases.length > 0 && <span>又称：{selNode.aliases.join('、')}</span>}
                          {selNode.desc && <span>{selNode.desc}</span>}
                          {selEdges
                            .filter((e) => e.label)
                            .map((e) => (
                              <span key={e.a + e.b}>
                                {e.label}：{nameOf(e.a === sel ? e.b : e.a)}
                              </span>
                            ))}
                        </>
                      ) : (
                        <span>点一个人看详情。圆越大出场越多；有字的线是 AI 判断的关系，细线只表示常在同一章出场。</span>
                      )}
                    </div>
                    <div className="goal-pop-tip">由 AI 根据章节概括生成，可能有疏漏，以原文为准。</div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
