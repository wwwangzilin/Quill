import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { collectParagraphs } from '../app/editorText'
import { jumpToNth } from '../app/docUtils'
import { analyze, bucketLens, type Analysis } from '../core/analyze'

interface Props {
  editor: Editor | null
  onClose: () => void
}

interface Snap extends Analysis {
  /** 最长段在文档里的起点，点「去看看」用 */
  longestAt: number | null
}

function scan(ed: Editor): Snap {
  const { texts, starts } = collectParagraphs(ed)
  const a = analyze(texts)
  return { ...a, longestAt: a.longestPara ? starts[a.longestPara.index] : null }
}

const BAR_H = 56

/**
 * 文章分析：这篇写出来是什么样子——对话占多少、段落长短有没有节奏、句子是不是太长、
 * 有哪些说法反复出现。数字只是参照，不是对错：写景的段落本来就长，打斗的段落本来就短。
 */
export default function AnalyzePanel({ editor, onClose }: Props) {
  const [snap, setSnap] = useState<Snap | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const refresh = useCallback(() => {
    if (editor && !editor.isDestroyed) setSnap(scan(editor))
  }, [editor])

  useEffect(() => {
    refresh()
    if (!editor) return
    const onUpdate = () => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(refresh, 900)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      window.clearTimeout(timer.current)
    }
  }, [editor, refresh])

  const bars = useMemo(() => (snap ? bucketLens(snap.paraLens, 80) : []), [snap])
  const maxBar = Math.max(1, ...bars)
  const sb = snap?.sentenceBuckets
  const sTotal = Math.max(1, (sb?.short ?? 0) + (sb?.mid ?? 0) + (sb?.long ?? 0))

  const jumpLongest = () => {
    if (!editor || editor.isDestroyed || !snap || snap.longestAt === null) return
    editor.chain().focus().setTextSelection(snap.longestAt).scrollIntoView().run()
  }

  return (
    <aside className="drawer">
      <div className="drawer-head">
        <div style={{ minWidth: 0 }}>
          <div className="drawer-title">文章分析</div>
          <div className="drawer-sub">本机计算，随写随更新</div>
        </div>
        <button className="btn ghost icon" onClick={onClose} title="关闭">
          ×
        </button>
      </div>

      <div className="drawer-list an">
        {!snap || snap.paras === 0 ? (
          <div className="empty-hint">写点什么再来看吧。</div>
        ) : (
          <>
            <div className="an-grid">
              <Stat label="字数" value={snap.chars} />
              <Stat label="段落" value={snap.paras} />
              <Stat label="平均段长" value={snap.avgPara} unit="字" />
              <Stat label="对话占比" value={snap.dialoguePct} unit="%" />
              <Stat label="句子" value={snap.sentences} />
              <Stat label="平均句长" value={snap.avgSentence} unit="字" />
            </div>

            <div className="an-h">句子长短</div>
            <div className="an-split" title={`短 ${sb?.short} / 中 ${sb?.mid} / 长 ${sb?.long}`}>
              <span className="s1" style={{ flex: sb?.short ?? 0 }} />
              <span className="s2" style={{ flex: sb?.mid ?? 0 }} />
              <span className="s3" style={{ flex: sb?.long ?? 0 }} />
            </div>
            <div className="an-legend">
              <span>短（≤10 字）{Math.round(((sb?.short ?? 0) * 100) / sTotal)}%</span>
              <span>中 {Math.round(((sb?.mid ?? 0) * 100) / sTotal)}%</span>
              <span>长（&gt;30 字）{Math.round(((sb?.long ?? 0) * 100) / sTotal)}%</span>
            </div>

            <div className="an-h">段落节奏</div>
            <svg className="an-bars" viewBox={`0 0 ${bars.length * 4} ${BAR_H}`} preserveAspectRatio="none" role="img" aria-label="每段的字数">
              {bars.map((v, i) => {
                const h = Math.max(1, (v / maxBar) * BAR_H)
                return <rect key={i} x={i * 4 + 0.5} y={BAR_H - h} width={3} height={h} />
              })}
            </svg>
            <div className="an-legend">
              <span>从头到尾，每根柱是一段（或一组段）的字数</span>
            </div>
            {snap.longestPara && (
              <button className="btn ghost an-jump" onClick={jumpLongest}>
                最长的一段有 {snap.longestPara.len} 字，去看看
              </button>
            )}

            <div className="an-h">反复出现的说法</div>
            {snap.phrases.length === 0 ? (
              <div className="rk-hint">没有明显反复出现的说法。</div>
            ) : (
              <div className="an-phrases">
                {snap.phrases.map((p) => (
                  <button
                    key={p.text}
                    className="lint-chip"
                    title="点一下跳到第一处"
                    onClick={() => editor && !editor.isDestroyed && jumpToNth(editor, p.text, 0)}
                  >
                    {p.text} ×{p.count}
                  </button>
                ))}
              </div>
            )}
            <div className="rk-hint">只是机械地数「出现了几次」，难免混进一些不算说法的片段；真正的口头禅一眼就能认出来。</div>
          </>
        )}
      </div>
    </aside>
  )
}

function Stat({ label, value, unit }: { label: string; value: number; unit?: string }) {
  return (
    <div className="an-stat">
      <div className="an-v">
        {value}
        {unit && <small>{unit}</small>}
      </div>
      <div className="an-l">{label}</div>
    </div>
  )
}
