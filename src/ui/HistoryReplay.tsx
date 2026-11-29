import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { storage } from '../core/storage'
import { collapseContext, diffLines, diffStats, type DiffOp } from '../core/textDiff'
import { buildFrames, frameAtX, MAX_REPLAY_CHARS, sparkPoints, type Frame } from '../core/replay'
import { Icon } from './Icon'
import { toast } from './toast'

interface Props {
  /** 这一篇现在的文件名 */
  file: string
  onClose: () => void
  /** 恢复到某个版本之后 */
  onRestored: () => void
}

/** 一次向后端要这么多个版本的内容：够快，又能在中间更新进度 */
const CHUNK = 25
const SPEEDS = [1, 2, 4, 8] as const
/** 一帧停留多久（1× 时） */
const BASE_MS = 900
/** 没变的内容超过这么多行就折叠，只留改动附近 */
const COLLAPSE_OVER = 80
const SPARK_W = 560
const SPARK_H = 56

const when = (sec: number) =>
  new Date(sec * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/**
 * 写作回放：把这一篇的每一次保存串成一段「是怎么一步步写出来的」。
 * 每次保存本来就是一次 git 提交，这里只是把它们按时间摆出来：
 * 新写的段落标绿、删掉的标红划线、改了几个字的行只标变的那几个字。
 */
export default function HistoryReplay({ file, onClose, onRestored }: Props) {
  const [frames, setFrames] = useState<Frame[]>([])
  const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(2)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  /* ---------- 取历史 ---------- */
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (!storage.fileHistory || !storage.filesAt) {
          setError('写作回放需要桌面版（要读 git 历史）。')
          return
        }
        const versions = await storage.fileHistory(file)
        if (!alive) return
        if (!versions.length) {
          setLoading(false)
          return
        }
        const texts: (string | null)[] = []
        for (let i = 0; i < versions.length; i += CHUNK) {
          const part = versions.slice(i, i + CHUNK)
          setProgress(`正在读取历史版本 ${Math.min(i + CHUNK, versions.length)} / ${versions.length}`)
          const got = await storage.filesAt(part.map((v) => ({ hash: v.hash, path: v.files[0] ?? file })))
          if (!alive) return
          texts.push(...got)
          if (got.some((t) => t != null && t.length > MAX_REPLAY_CHARS)) {
            setError('这一篇太大了，逐版本回放会很卡，暂不支持。')
            return
          }
        }
        const list = buildFrames(
          versions.map((v) => ({ hash: v.hash, short: v.short, time: v.time, message: v.message, path: v.files[0] ?? file })),
          texts,
        )
        setFrames(list)
        setIdx(0)
      } catch (e) {
        if (alive) setError(String(e).slice(0, 160))
      } finally {
        if (alive) {
          setLoading(false)
          setProgress('')
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [file])

  /* ---------- 播放 ---------- */
  useEffect(() => {
    if (!playing) return
    if (idx >= frames.length - 1) {
      setPlaying(false)
      return
    }
    const id = window.setTimeout(() => setIdx((i) => Math.min(frames.length - 1, i + 1)), BASE_MS / speed)
    return () => window.clearTimeout(id)
  }, [playing, idx, speed, frames.length])

  /* ---------- 键盘 ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === ' ') {
        // 焦点在按钮 / 滑块上时，空格本来就有它自己的意思（点按钮），别抢
        const tag = (e.target as HTMLElement | null)?.tagName
        if (tag === 'BUTTON' || tag === 'INPUT') return
        e.preventDefault()
        setPlaying((p) => !p)
      } else if (e.key === 'ArrowRight') setIdx((i) => Math.min(frames.length - 1, i + 1))
      else if (e.key === 'ArrowLeft') setIdx((i) => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, frames.length])

  const cur = frames[idx]
  const prev = idx > 0 ? frames[idx - 1] : null

  /* 这一帧相对上一帧的差异；第一帧没有「上一版」，整篇当普通文本显示 */
  const ops: DiffOp[] = useMemo(() => {
    if (!cur) return []
    const all = prev ? diffLines(prev.text, cur.text) : diffLines(cur.text, cur.text)
    return all.length > COLLAPSE_OVER ? collapseContext(all, 3) : all
  }, [cur, prev])
  const stats = useMemo(() => (cur && prev ? diffStats(diffLines(prev.text, cur.text)) : { added: cur?.chars ?? 0, removed: 0 }), [cur, prev])

  // 换帧后把第一处改动滚到视野里
  useEffect(() => {
    const el = bodyRef.current?.querySelector<HTMLElement>('[data-changed]')
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [idx, frames])

  const spark = useMemo(() => sparkPoints(frames.map((f) => f.chars), SPARK_W, SPARK_H), [frames])

  const doRestore = useCallback(async () => {
    if (!cur) return
    setBusy(true)
    try {
      await storage.restore(cur.hash, cur.path)
      toast.success('已恢复', `${cur.path} → ${cur.short}`)
      onRestored()
      onClose()
    } catch (e) {
      toast.error('恢复失败', String(e).slice(0, 120))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }, [cur, onClose, onRestored])

  const render = (o: DiffOp, i: number) => {
    switch (o.t) {
      case 'eq':
        return <div key={i} className="rp-line">{o.s || ' '}</div>
      case 'add':
        return <div key={i} className="rp-line rp-add" data-changed>{o.s || ' '}</div>
      case 'del':
        return <div key={i} className="rp-line rp-del" data-changed>{o.s || ' '}</div>
      case 'mod':
        return (
          <div key={i} className="rp-line" data-changed>
            {o.pre}
            {o.del && <del className="rp-del-inline">{o.del}</del>}
            {o.add && <ins className="rp-add-inline">{o.add}</ins>}
            {o.post}
          </div>
        )
      case 'skip':
        return <div key={i} className="rp-skip">⋯ 这里有 {o.n} 行没有变化 ⋯</div>
    }
  }

  return (
    <div className="rp-overlay" role="dialog" aria-label="写作回放">
      <div className="rp-panel">
        <div className="rp-head">
          <div style={{ minWidth: 0 }}>
            <div className="drawer-title">写作回放</div>
            <div className="drawer-sub" title={file}>{file}</div>
          </div>
          <button className="btn ghost icon" onClick={onClose} title="关闭（Esc）">
            <Icon name="close" />
          </button>
        </div>

        {loading && <div className="empty-hint">{progress || '读取历史…'}</div>}
        {!loading && error && <div className="empty-hint" style={{ color: 'var(--accent-3)' }}>{error}</div>}
        {!loading && !error && frames.length < 2 && (
          <div className="empty-hint">
            这一篇还没有足够的历史可以回放。
            <br />
            每次保存都会自动留一个版本，多写几次再来看。
          </div>
        )}

        {!loading && !error && frames.length >= 2 && cur && (
          <>
            <div className="rp-body" ref={bodyRef}>
              {ops.map(render)}
            </div>

            <div className="rp-info">
              <span>
                第 {idx + 1} / {frames.length} 个版本 · {when(cur.time)}
              </span>
              <span className="rp-stats">
                {stats.added > 0 && <b className="rp-plus">+{stats.added} 字</b>}
                {stats.removed > 0 && <b className="rp-minus">−{stats.removed} 字</b>}
                {stats.added === 0 && stats.removed === 0 && <span>无文字变化</span>}
              </span>
              <span className="rp-msg" title={cur.message}>{cur.message}</span>
            </div>

            <svg
              className="rp-spark"
              viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
              preserveAspectRatio="none"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setIdx(frameAtX(((e.clientX - r.left) / r.width) * SPARK_W, frames.length, SPARK_W))
              }}
              role="img"
              aria-label="字数随版本变化的曲线，点击可跳到对应版本"
            >
              <polyline className="rp-spark-line" points={spark.map((p) => `${p.x},${p.y}`).join(' ')} />
              {spark[idx] && (
                <>
                  <line className="rp-spark-cursor" x1={spark[idx].x} x2={spark[idx].x} y1={0} y2={SPARK_H} />
                  <line className="rp-spark-dot" x1={spark[idx].x} x2={spark[idx].x} y1={spark[idx].y} y2={spark[idx].y} />
                </>
              )}
            </svg>

            <div className="rp-ctl">
              <button className="btn ghost icon" onClick={() => setIdx((i) => Math.max(0, i - 1))} title="上一版（←）" disabled={idx === 0}>
                <Icon name="chevleft" />
              </button>
              <button
                className="btn"
                onClick={() => {
                  if (!playing && idx >= frames.length - 1) setIdx(0)
                  setPlaying((p) => !p)
                }}
                title="播放 / 暂停（空格）"
              >
                <Icon name={playing ? 'pause' : 'play'} /> {playing ? '暂停' : '播放'}
              </button>
              <button className="btn ghost icon" onClick={() => setIdx((i) => Math.min(frames.length - 1, i + 1))} title="下一版（→）" disabled={idx >= frames.length - 1}>
                <Icon name="chevright" />
              </button>
              <input
                className="rp-range"
                type="range"
                min={0}
                max={frames.length - 1}
                value={idx}
                onChange={(e) => setIdx(Number(e.target.value))}
                aria-label="版本进度"
              />
              <span className="rp-speed" role="radiogroup" aria-label="播放速度">
                {SPEEDS.map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={speed === s} className={speed === s ? 'on' : ''} onClick={() => setSpeed(s)}>
                    {s}×
                  </button>
                ))}
              </span>
              {confirming ? (
                <span className="rp-restore">
                  <button className="btn" disabled={busy} onClick={() => void doRestore()}>
                    {busy ? '恢复中…' : '确定恢复'}
                  </button>
                  <button className="btn ghost" onClick={() => setConfirming(false)}>取消</button>
                </span>
              ) : (
                <button className="btn ghost" onClick={() => { setPlaying(false); setConfirming(true) }} title="把这一篇恢复成当前看到的版本（会再记一笔回滚提交，不丢现在的内容）">
                  恢复到此版本
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
