import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor, JSONContent } from '@tiptap/core'
import { Fragment, Node as PMNode } from '@tiptap/pm/model'
import EditorPane, { type EditorPaneProps } from '../editor/EditorPane'
import { parseDocument } from '../core/md-parse'
import { docToMarkdown } from '../core/markdown'
import { chapterKey, chapterPlugin } from '../editor/chapterMarks'
import { fnv1a32 } from '../core/chapterOrigin'
import { storage } from '../core/storage'
import { toast } from '../ui/toast'
import type { Doc, DocMeta } from '../core/types'
import type { RawChapter } from '../core/rawChapters'

type LongformSaving = 'idle' | 'saving' | 'saved'

type EditorTools = Pick<
  EditorPaneProps,
  | 'focusMode'
  | 'typewriter'
  | 'allDocs'
  | 'onOpenDoc'
  | 'aiEnabled'
  | 'aiDelay'
  | 'onReady'
  | 'onDropText'
  | 'onDropPaths'
  | 'onComment'
>

interface Props {
  file: string
  title: string
  docMeta?: DocMeta
  tags: string[]
  onTags: (tags: string[]) => void
  editorTools: EditorTools
  onRegisterFlush?: (flushChapter: (() => Promise<boolean>) | null) => void
  /** 仅普通文档手动进入长文本模式时允许返回整篇编辑器 */
  onExit?: () => void
  onOpenReader?: (marks: RawChapter[]) => void
  onSavingChange?: (state: LongformSaving) => void
}

interface Chap {
  index: number
  title: string
  /** 切片起点：标题行 + 正文是完整一章 */
  from: number
  to: number
  /** 老接口的「正文起点」，给阅读器用（Markdown 标题章里在标题行之后） */
  body: number
}

/** 编辑器里当前装着的一段连续文本 [from, to)，由相邻几章接成 */
interface Win {
  from: number
  to: number
  /** 磁盘上这一段的原文，保存时拿它做校验 */
  raw: string
}

const enc = new TextEncoder()
const dec = new TextDecoder()
const bytesOf = (s: string) => enc.encode(s).length
const sliceBytes = (s: string, from: number, to?: number) => dec.decode(enc.encode(s).slice(from, to))

/**
 * 上次读到哪儿：第几章 + 离这章开头多少像素。和普通文档记滚动位置一样，
 * 下次打开直接回到那里。
 */
const posKey = (file: string) => `quill:lf-chap:${file}`
interface ReadPos {
  i: number
  y: number
}
function readPos(file: string): ReadPos {
  try {
    const raw = localStorage.getItem(posKey(file))
    if (!raw) return { i: 0, y: 0 }
    if (raw.startsWith('{')) {
      const o = JSON.parse(raw) as Partial<ReadPos>
      return { i: Math.max(0, Math.floor(Number(o.i) || 0)), y: Math.max(0, Number(o.y) || 0) }
    }
    return { i: Math.max(0, Math.floor(Number(raw) || 0)), y: 0 } // 旧格式：只记了章号
  } catch {
    return { i: 0, y: 0 }
  }
}
function writePos(file: string, pos: ReadPos) {
  try {
    if (pos.i > 0 || pos.y > 40) localStorage.setItem(posKey(file), JSON.stringify(pos))
    else localStorage.removeItem(posKey(file))
  } catch {
    /* 存不了就算了 */
  }
}

/** 离底 / 离顶不到这么多像素就再往里接一章 */
const NEAR_BOTTOM = 1800
const NEAR_TOP = 700
/** 窗口里在当前章前后各留这么多章，再远的裁掉 */
const KEEP = 3

export default function LongformEditor({
  file,
  title,
  docMeta,
  tags,
  onTags,
  editorTools,
  onExit,
  onOpenReader,
  onSavingChange,
  onRegisterFlush,
}: Props) {
  const [chaps, setChaps] = useState<Chap[]>([])
  const [current, setCurrent] = useState(0)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  /**
   * 章节导航（☰ 目录 / 上一章 / 下一章）原本只长在正文最顶上那行信息栏里，
   * 它是跟着正文一起滚的 —— 读到章节中间就滚出视野，目录再也打不开。
   * 所以信息栏滚出去之后，在右上角补一条常驻的悬浮导航（见下面 lf-float-nav）。
   */
  const rootRef = useRef<HTMLDivElement>(null)
  const [metaVisible, setMetaVisible] = useState(true)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState<LongformSaving>('idle')
  const [resetKey, setResetKey] = useState(0)

  const chapsRef = useRef<Chap[]>([])
  const winRef = useRef<Win>({ from: 0, to: 0, raw: '' })
  const currentRef = useRef(0)
  const editorRef = useRef<Editor | null>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const snapshotRef = useRef<JSONContent | null>(null)
  const dirtyRef = useRef(false)
  const verRef = useRef(0)
  const pendingYRef = useRef<number | null>(null)
  const saveTimer = useRef<number | null>(null)
  const posTimer = useRef<number | null>(null)
  const rafRef = useRef(0)
  const aliveRef = useRef(true)
  const queueRef = useRef<Promise<unknown>>(Promise.resolve())
  const tickRef = useRef<() => void>(() => {})
  /** 用户正在往上翻：只有这时才往上接前一章，免得跳章后眼前的内容自己动 */
  const upRef = useRef(false)
  const lastTopRef = useRef(0)
  /** 换窗口 / 程序挪滚动条之后这段时间里的 scroll 事件不是用户在翻，别当成「往上翻」 */
  const quietUntil = useRef(0)
  chapsRef.current = chaps

  /** 读盘、写盘、接章、裁章都排队做，偏移才不会互相踩 */
  const exclusive = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const run = queueRef.current.then(fn, fn)
    queueRef.current = run.catch(() => undefined)
    return run
  }, [])

  const setSaveState = useCallback(
    (next: LongformSaving) => {
      setSaving(next)
      onSavingChange?.(next)
    },
    [onSavingChange],
  )

  const toChaps = useCallback(
    (marks: RawChapter[]): Chap[] =>
      marks.map((m, index) => ({
        index,
        title: m.title || `片段 ${index + 1}`,
        from: m.headFrom ?? m.from,
        to: m.to,
        body: m.from,
      })),
    [],
  )

  /** 窗口对应哪几章：头尾都正好落在章界上，章数也对得上才算「对齐」 */
  const windowSpan = useCallback((): { a: number; b: number } | null => {
    const ed = editorRef.current
    if (!ed || ed.isDestroyed) return null
    const starts = chapterKey.getState(ed.state)
    if (!starts) return null
    const w = winRef.current
    const list = chapsRef.current
    const a = list.findIndex((c) => c.from === w.from)
    const b = list.findIndex((c) => c.to === w.to)
    if (a < 0 || b < a || starts.length !== b - a + 1) return null
    return { a, b }
  }, [])

  /** 窗口第一章在目录里的序号（头对得上就行，尾巴对不上也不影响显示当前章） */
  const firstIndex = useCallback((): number => {
    const w = winRef.current
    return chapsRef.current.findIndex((c) => c.from === w.from)
  }, [])

  const refreshOutline = useCallback(async () => {
    if (!storage.outline) return
    try {
      const o = await storage.outline(file)
      if (!aliveRef.current) return
      const list = toChaps(o.marks)
      chapsRef.current = list
      setChaps(list)
    } catch {
      /* 刷新失败就沿用旧目录，下次保存再试 */
    }
  }, [file, toChaps])

  /** 把窗口里的内容写回原文。必须在 exclusive 里调用 */
  const saveInner = useCallback(async (): Promise<boolean> => {
    if (!dirtyRef.current) return true
    const ed = editorRef.current
    const json = ed && !ed.isDestroyed ? ed.getJSON() : snapshotRef.current
    if (!json) return true
    const ver = verRef.current
    setSaveState('saving')
    try {
      const md = docToMarkdown(json)
      const text = md.endsWith('\n') ? md : `${md}\n`
      const w = winRef.current
      await storage.writeSlice!(file, w.from, w.to, text, fnv1a32(w.raw))
      winRef.current = { from: w.from, to: w.from + bytesOf(text), raw: text }
      dirtyRef.current = verRef.current !== ver
      if (!dirtyRef.current) snapshotRef.current = null
      await refreshOutline()
      setSaveState('saved')
      return true
    } catch (err) {
      toast.error('长文本保存失败', String(err).slice(0, 160))
      setSaveState('idle')
      return false
    }
  }, [file, refreshOutline, setSaveState])

  const flushDirty = useCallback(() => exclusive(saveInner), [exclusive, saveInner])

  useEffect(() => {
    onRegisterFlush?.(flushDirty)
    return () => onRegisterFlush?.(null)
  }, [flushDirty, onRegisterFlush])

  const scheduleSave = useCallback(() => {
    setSaveState('saving')
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      void flushDirty()
    }, 1400)
  }, [flushDirty, setSaveState])

  /** 把窗口整个换成第 i 章（远距离跳转、首次打开）。必须在 exclusive 里调用 */
  const resetInner = useCallback(
    async (i: number, y = 0): Promise<boolean> => {
      if (!(await saveInner())) return false
      const c = chapsRef.current[i]
      if (!c || !storage.readSlice) return false
      const raw = await storage.readSlice(file, c.from, c.to)
      if (!aliveRef.current) return false
      winRef.current = { from: c.from, to: c.to, raw }
      pendingYRef.current = y
      quietUntil.current = Date.now() + 500
      upRef.current = false
      currentRef.current = i
      setCurrent(i)
      setResetKey((k) => k + 1)
      return true
    },
    [file, saveInner],
  )

  useEffect(() => {
    aliveRef.current = true
    let cancelled = false
    setReady(false)
    setCurrent(0)
    setChaps([])
    chapsRef.current = []
    dirtyRef.current = false
    void (async () => {
      if (!storage.outline || !storage.readSlice || !storage.writeSlice) {
        toast.error('这个版本不支持长文本模式')
        return
      }
      try {
        const o = await storage.outline(file)
        if (cancelled) return
        const list = toChaps(o.marks)
        chapsRef.current = list
        setChaps(list)
        const pos = readPos(file)
        const start = Math.min(pos.i, Math.max(0, list.length - 1))
        const ok = await exclusive(() => resetInner(start, pos.y))
        if (!cancelled && ok) setReady(true)
      } catch (err) {
        if (!cancelled) toast.error('长文本打开失败', String(err).slice(0, 160))
      }
    })()
    return () => {
      cancelled = true
      aliveRef.current = false
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
      if (posTimer.current) window.clearTimeout(posTimer.current)
      cancelAnimationFrame(rafRef.current)
      void flushDirty()
    }
  }, [file, exclusive, flushDirty, resetInner, toChaps])

  /* ------------------------- 窗口里的位置换算 ------------------------- */

  const startsOf = (ed: Editor): number[] => chapterKey.getState(ed.state) ?? [0]

  /** 某章章头相对滚动容器内容顶部的像素 */
  const chapterTop = (ed: Editor, sc: HTMLElement, k: number): number => {
    const starts = startsOf(ed)
    const pos = Math.min((starts[k] ?? 0) + 1, ed.state.doc.content.size)
    const c = ed.view.coordsAtPos(pos)
    return c.top - sc.getBoundingClientRect().top + sc.scrollTop
  }

  /** 视口顶部落在窗口里第几章 */
  const localIndex = (ed: Editor, sc: HTMLElement): number => {
    const r = sc.getBoundingClientRect()
    const hit = ed.view.posAtCoords({ left: r.left + r.width / 2, top: r.top + 72 })
    const pos = hit?.pos ?? 0
    const starts = startsOf(ed)
    let k = 0
    for (let i = 0; i < starts.length; i += 1) if (starts[i] <= pos) k = i
    return k
  }

  /* ------------------------- 往前后接章 / 裁章 ------------------------- */

  const spliceDoc = (ed: Editor, raw: string, where: 'start' | 'end', sc: HTMLElement) => {
    const parsed = parseDocument(raw).doc
    const frag: Fragment = PMNode.fromJSON(ed.state.schema, parsed).content
    const starts = startsOf(ed)
    const h0 = sc.scrollHeight
    const t0 = sc.scrollTop
    const tr = ed.state.tr
    let nextStarts: number[]
    if (where === 'end') {
      const at = ed.state.doc.content.size
      tr.insert(at, frag)
      nextStarts = [...starts, at]
    } else {
      tr.insert(0, frag)
      nextStarts = [0, ...starts.map((p) => p + frag.size)]
    }
    tr.setMeta(chapterKey, nextStarts)
    tr.setMeta('addToHistory', false)
    tr.setMeta('preventUpdate', true)
    ed.view.dispatch(tr)
    // 往上接：内容多出来的高度要从 scrollTop 里补回去，眼前的字才不会动
    if (where === 'start') {
      sc.scrollTop = t0 + (sc.scrollHeight - h0)
      lastTopRef.current = sc.scrollTop
      quietUntil.current = Date.now() + 120
    }
    if (dirtyRef.current) snapshotRef.current = ed.getJSON()
  }

  const extend = useCallback(
    (dir: 'down' | 'up') =>
      exclusive(async () => {
        const ed = editorRef.current
        const sc = scrollerRef.current
        if (!ed || ed.isDestroyed || !sc || !storage.readSlice) return
        const w = winRef.current
        const list = chapsRef.current
        const idx = dir === 'down' ? list.findIndex((c) => c.from === w.to) : list.findIndex((c) => c.to === w.from)
        if (idx < 0) return
        const c = list[idx]
        try {
          const raw = await storage.readSlice(file, c.from, c.to)
          if (!aliveRef.current || ed.isDestroyed || winRef.current !== w) return
          spliceDoc(ed, raw, dir === 'down' ? 'end' : 'start', sc)
          winRef.current =
            dir === 'down' ? { from: w.from, to: c.to, raw: w.raw + raw } : { from: c.from, to: w.to, raw: raw + w.raw }
        } catch (err) {
          toast.error('章节载入失败', String(err).slice(0, 120))
          return
        }
        requestAnimationFrame(() => tickRef.current())
      }),
    [exclusive, file],
  )

  const trim = useCallback(
    () =>
      exclusive(async () => {
        const ed = editorRef.current
        const sc = scrollerRef.current
        if (!ed || ed.isDestroyed || !sc || dirtyRef.current) return
        let span = windowSpan()
        if (!span) return
        const list = chapsRef.current
        let w = winRef.current
        let cur = localIndex(ed, sc)
        const total = span.b - span.a + 1
        // 前面离得太远的
        if (cur > KEEP) {
          const k = cur - KEEP
          const starts = startsOf(ed)
          const cut = starts[k]
          const h0 = sc.scrollHeight
          const t0 = sc.scrollTop
          const tr = ed.state.tr.delete(0, cut)
          tr.setMeta(chapterKey, starts.slice(k).map((p) => p - cut))
          tr.setMeta('addToHistory', false)
          tr.setMeta('preventUpdate', true)
          ed.view.dispatch(tr)
          sc.scrollTop = t0 - (h0 - sc.scrollHeight)
          const nextFrom = list[span.a + k].from
          w = { from: nextFrom, to: w.to, raw: sliceBytes(w.raw, nextFrom - w.from) }
          winRef.current = w
          span = { a: span.a + k, b: span.b }
          cur -= k
        }
        // 后面离得太远的
        const left = span.b - span.a + 1
        if (left - 1 - cur > KEEP) {
          const m = cur + KEEP + 1
          const starts = startsOf(ed)
          const tr = ed.state.tr.delete(starts[m], ed.state.doc.content.size)
          tr.setMeta(chapterKey, starts.slice(0, m))
          tr.setMeta('addToHistory', false)
          tr.setMeta('preventUpdate', true)
          ed.view.dispatch(tr)
          const nextTo = list[span.a + m].from
          winRef.current = { from: w.from, to: nextTo, raw: sliceBytes(w.raw, 0, nextTo - w.from) }
        }
        void total
      }),
    [exclusive, windowSpan],
  )

  /* ---------------------------- 滚动驱动 ---------------------------- */

  const persistPos = useCallback(() => {
    if (posTimer.current) window.clearTimeout(posTimer.current)
    posTimer.current = window.setTimeout(() => {
      const ed = editorRef.current
      const sc = scrollerRef.current
      if (!ed || ed.isDestroyed || !sc) return
      const a = firstIndex()
      if (a < 0) return
      const k = localIndex(ed, sc)
      writePos(file, { i: a + k, y: Math.max(0, Math.round(sc.scrollTop - chapterTop(ed, sc, k))) })
    }, 600)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, firstIndex])

  const tick = useCallback(() => {
    const ed = editorRef.current
    const sc = scrollerRef.current
    if (!ed || ed.isDestroyed || !sc || !aliveRef.current) return
    const a = firstIndex()
    if (a >= 0) {
      const idx = a + localIndex(ed, sc)
      if (idx !== currentRef.current) {
        currentRef.current = idx
        setCurrent(idx)
      }
      persistPos()
    }
    const rest = sc.scrollHeight - sc.scrollTop - sc.clientHeight
    if (rest < NEAR_BOTTOM) void extend('down')
    if (sc.scrollTop < NEAR_TOP && upRef.current) void extend('up')
    void trim()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extend, trim, firstIndex, persistPos])
  tickRef.current = tick

  const onScroll = useCallback(() => {
    const sc = scrollerRef.current
    if (sc) {
      upRef.current = Date.now() >= quietUntil.current && sc.scrollTop < lastTopRef.current
      lastTopRef.current = sc.scrollTop
    }
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => tickRef.current())
  }, [])

  // 已经顶在最上面时滚轮往上滚不会再产生 scroll 事件，单独接一下
  const onWheel = useCallback((e: WheelEvent) => {
    if (e.deltaY >= 0) return
    upRef.current = true
    tickRef.current()
  }, [])

  const { onReady: toolsOnReady } = editorTools
  const onReady = useCallback(
    (ed: Editor | null) => {
      scrollerRef.current?.removeEventListener('scroll', onScroll)
      scrollerRef.current?.removeEventListener('wheel', onWheel)
      editorRef.current = ed
      scrollerRef.current = null
      if (ed && !ed.isDestroyed) {
        if (!chapterKey.getState(ed.state)) ed.registerPlugin(chapterPlugin())
        const sc = ed.view.dom.closest('.editor-scroll') as HTMLElement | null
        if (sc) {
          scrollerRef.current = sc
          sc.addEventListener('scroll', onScroll, { passive: true })
          sc.addEventListener('wheel', onWheel, { passive: true })
        }
      }
      toolsOnReady?.(ed)
    },
    [onScroll, onWheel, toolsOnReady],
  )

  // 窗口换了（首次 / 跳章）：把滚动位置放到该在的地方，再看看要不要往下接
  useEffect(() => {
    if (!ready && resetKey === 0) return
    const id = window.setTimeout(() => {
      const ed = editorRef.current
      const sc = scrollerRef.current
      if (ed && !ed.isDestroyed && sc && pendingYRef.current !== null) {
        const y = pendingYRef.current
        pendingYRef.current = null
        if (y > 0) sc.scrollTop = chapterTop(ed, sc, 0) + y
      }
      tickRef.current()
    }, 60)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, ready])

  /* ---------------------------- 翻章 / 跳章 ---------------------------- */

  const scrollToChapter = useCallback((k: number) => {
    const ed = editorRef.current
    const sc = scrollerRef.current
    if (!ed || ed.isDestroyed || !sc) return
    quietUntil.current = Date.now() + 300
    sc.scrollTop = chapterTop(ed, sc, k) - 28
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const jumpTo = useCallback(
    async (index: number) => {
      const list = chapsRef.current
      if (index < 0 || index >= list.length) return
      setSidebarOpen(false)
      let span = windowSpan()
      if (span && index === span.b + 1) {
        await extend('down')
        span = windowSpan()
      }
      if (span && index >= span.a && index <= span.b) {
        scrollToChapter(index - span.a)
        return
      }
      try {
        await exclusive(() => resetInner(index, 0))
      } catch (err) {
        toast.error('章节载入失败', String(err).slice(0, 120))
      }
    },
    [exclusive, extend, resetInner, scrollToChapter, windowSpan],
  )

  /* 内容只在换窗口时解析一次；打字时编辑器自己持有最新内容 */
  const chapterDoc = useMemo<Doc | null>(() => {
    if (!ready) return null
    return {
      id: `${file}::lf${resetKey % 2}`,
      title,
      createdAt: docMeta?.createdAt ?? Date.now(),
      updatedAt: docMeta?.updatedAt ?? Date.now(),
      starred: docMeta?.starred ?? false,
      tags,
      content: parseDocument(winRef.current.raw).doc,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, resetKey, docMeta?.createdAt, docMeta?.starred, file, tags, title])

  const onChapterChange = useCallback(
    (content: JSONContent) => {
      snapshotRef.current = content
      dirtyRef.current = true
      verRef.current += 1
      scheduleSave()
    },
    [scheduleSave],
  )

  const openReader = useCallback(async () => {
    if (!onOpenReader || !(await flushDirty())) return
    onOpenReader(
      chapsRef.current.map(({ title: chapterTitle, body, from, to }) => ({
        title: chapterTitle,
        from: body,
        to,
        headFrom: from,
      })),
    )
  }, [flushDirty, onOpenReader])

  const exit = useCallback(async () => {
    if (!onExit || !(await flushDirty())) return
    onExit()
  }, [flushDirty, onExit])

  const hasChapterDoc = chapterDoc !== null
  useEffect(() => {
    const root = rootRef.current
    const meta = root?.querySelector('.doc-meta')
    const scroller = root?.querySelector('.editor-scroll')
    if (!meta || !scroller) {
      setMetaVisible(true)
      return
    }
    const io = new IntersectionObserver(([e]) => setMetaVisible(e.isIntersecting), {
      root: scroller,
      threshold: 0,
    })
    io.observe(meta)
    return () => io.disconnect()
  }, [ready, hasChapterDoc])

  const chapterControls = (
    <div className="lf-inline-nav">
      <button
        className="btn ghost icon"
        title="章节目录"
        aria-label="章节目录"
        onClick={() => setSidebarOpen((v) => !v)}
      >
        ☰
      </button>
      <button
        className="btn ghost icon"
        title="上一章"
        aria-label="上一章"
        disabled={current <= 0}
        onClick={() => void jumpTo(current - 1)}
      >
        ‹
      </button>
      <span>{chaps.length ? `${current + 1} / ${chaps.length}` : '载入中'}</span>
      <button
        className="btn ghost icon"
        title="下一章"
        aria-label="下一章"
        disabled={current >= chaps.length - 1}
        onClick={() => void jumpTo(current + 1)}
      >
        ›
      </button>
      {onOpenReader && (
        <button className="btn ghost" disabled={saving === 'saving'} onClick={() => void openReader()}>
          阅读
        </button>
      )}
      {onExit && (
        <button className="btn ghost" disabled={saving === 'saving'} onClick={() => void exit()}>
          返回
        </button>
      )}
    </div>
  )

  return (
    <div className="lf" ref={rootRef}>
      {!ready || !chapterDoc ? (
        <div className="lf-loading" />
      ) : (
        <EditorPane
          doc={chapterDoc}
          saving={saving}
          focusMode={editorTools.focusMode}
          typewriter={editorTools.typewriter}
          tags={tags}
          jumpPath={null}
          onTitle={() => {}}
          onChange={onChapterChange}
          onTags={onTags}
          onJumpDone={() => {}}
          allDocs={editorTools.allDocs}
          onOpenDoc={editorTools.onOpenDoc}
          aiEnabled={editorTools.aiEnabled}
          aiDelay={editorTools.aiDelay}
          onReady={onReady}
          onDropText={editorTools.onDropText}
          onDropPaths={editorTools.onDropPaths}
          onComment={editorTools.onComment}
          titleEditable={false}
          rememberPos={false}
          chapterControls={chapterControls}
        />
      )}
      {ready && chapterDoc && !metaVisible && (
        <div className="lf-float-nav" role="toolbar" aria-label="章节导航">
          <button
            className="btn ghost icon"
            title="章节目录"
            aria-label="章节目录"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen((v) => !v)}
          >
            ☰
          </button>
          <button
            className="btn ghost icon"
            title="上一章"
            aria-label="上一章"
            disabled={current <= 0}
            onClick={() => void jumpTo(current - 1)}
          >
            ‹
          </button>
          <span>{chaps.length ? `${current + 1} / ${chaps.length}` : '载入中'}</span>
          <button
            className="btn ghost icon"
            title="下一章"
            aria-label="下一章"
            disabled={current >= chaps.length - 1}
            onClick={() => void jumpTo(current + 1)}
          >
            ›
          </button>
        </div>
      )}
      {sidebarOpen && (
        <>
          <div className="lf-backdrop" onClick={() => setSidebarOpen(false)} />
          <aside className="lf-sidebar">
            <header>
              章节 <span>{chaps.length}</span>
              <button className="btn ghost icon" onClick={() => setSidebarOpen(false)} aria-label="关闭章节目录">
                ✕
              </button>
            </header>
            <ol>
              {chaps.map((c) => (
                <li
                  key={c.index}
                  className={c.index === current ? 'on' : ''}
                  onClick={() => void jumpTo(c.index)}
                >
                  <span className="lf-side-no">{String(c.index + 1).padStart(2, '0')}</span>
                  <span className="lf-side-title">{c.title}</span>
                  <span className="lf-side-chars">{Math.round((c.to - c.from) / 3)}</span>
                </li>
              ))}
            </ol>
          </aside>
        </>
      )}
    </div>
  )
}
