import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSONContent } from '@tiptap/core'
import EditorPane, { type EditorPaneProps } from '../editor/EditorPane'
import { parseDocument } from '../core/md-parse'
import { docToMarkdown } from '../core/markdown'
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
  from: number
  to: number
  digest: number
  baseline: string
  md?: string
  loaded: boolean
}

const bytesOf = (s: string) => new TextEncoder().encode(s).length

/** 上次写到第几章：和普通文档记滚动位置一样，下次打开直接回到那里 */
const chapKey = (file: string) => `quill:lf-chap:${file}`
function readChap(file: string): number {
  try {
    const n = Number(localStorage.getItem(chapKey(file)))
    return Number.isInteger(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}
function writeChap(file: string, n: number) {
  try {
    if (n > 0) localStorage.setItem(chapKey(file), String(n))
    else localStorage.removeItem(chapKey(file))
  } catch {
    /* 存不了就算了 */
  }
}
/** 窗口外（当前章前后各 2 章以外）干净的章节把正文放掉，长篇不会越翻越占内存 */
const KEEP_AROUND = 2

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
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState<LongformSaving>('idle')
  const chapsRef = useRef<Chap[]>([])
  const saveTimer = useRef<number | null>(null)
  const savingRef = useRef(false)
  const savePromiseRef = useRef<Promise<boolean> | null>(null)
  const aliveRef = useRef(true)
  chapsRef.current = chaps

  const setSaveState = useCallback(
    (next: LongformSaving) => {
      setSaving(next)
      onSavingChange?.(next)
    },
    [onSavingChange],
  )

  const flushDirty = useCallback(async (): Promise<boolean> => {
    if (savingRef.current) {
      const pending = savePromiseRef.current
      if (!pending) return false
      const ok = await pending
      return ok ? flushDirty() : false
    }
    const dirty = chapsRef.current.filter((c) => c.md !== undefined && c.md !== c.baseline)
    if (!dirty.length) return true
    savingRef.current = true
    setSaveState('saving')
    const task = (async () => {
      try {
        for (const item of dirty) {
          const cur = chapsRef.current[item.index]
          if (!cur || cur.md === undefined || cur.md === cur.baseline) continue
          const text = cur.md.endsWith('\n') ? cur.md : `${cur.md}\n`
          await storage.writeSlice!(file, cur.from, cur.to, text, cur.digest)
          const grown = bytesOf(text) - (cur.to - cur.from)
          const next = chapsRef.current.map((c) => {
            if (c.index === cur.index) {
              return {
                ...c,
                to: c.from + bytesOf(text),
                digest: fnv1a32(text),
                baseline: text,
                md: c.md === cur.md ? text : c.md,
              }
            }
            return c.index > cur.index ? { ...c, from: c.from + grown, to: c.to + grown } : c
          })
          chapsRef.current = next
          setChaps(next)
        }
        setSaveState('saved')
        return true
      } catch (err) {
        toast.error('长文本保存失败', String(err).slice(0, 160))
        setSaveState('idle')
        return false
      }
    })()
    savePromiseRef.current = task
    try {
      return await task
    } finally {
      savingRef.current = false
      savePromiseRef.current = null
    }
  }, [file, setSaveState])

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

  const loadChapter = useCallback(
    async (index: number, base: Chap[] = chapsRef.current) => {
      const chap = base[index]
      if (!chap || chap.loaded) return chap
      if (!storage.readSlice) throw new Error('这个版本不支持按章节读取')
      const raw = await storage.readSlice(file, chap.from, chap.to)
      if (!aliveRef.current) return undefined
      const next = [...chapsRef.current]
      const latest = next[index] ?? chap
      next[index] = {
        ...latest,
        md: raw,
        baseline: raw,
        digest: fnv1a32(raw),
        loaded: true,
      }
      chapsRef.current = next
      setChaps(next)
      return next[index]
    },
    [file],
  )

  useEffect(() => {
    aliveRef.current = true
    let cancelled = false
    setReady(false)
    setCurrent(0)
    setChaps([])
    chapsRef.current = []
    void (async () => {
      if (!storage.outline || !storage.readSlice || !storage.writeSlice) {
        toast.error('这个版本不支持长文本模式')
        return
      }
      try {
        const outline = await storage.outline(file)
        if (cancelled) return
        const list: Chap[] = outline.marks.map((m, index) => ({
          index,
          title: m.title || `片段 ${index + 1}`,
          from: m.from,
          to: m.to,
          digest: 0,
          baseline: '',
          loaded: false,
        }))
        chapsRef.current = list
        setChaps(list)
        const start = Math.min(readChap(file), Math.max(0, list.length - 1))
        await loadChapter(start, list)
        if (cancelled) return
        setCurrent(start)
        setReady(true)
      } catch (err) {
        if (!cancelled) toast.error('长文本打开失败', String(err).slice(0, 160))
      }
    })()
    return () => {
      cancelled = true
      aliveRef.current = false
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
      void flushDirty()
    }
  }, [file, flushDirty, loadChapter])

  const onChapterMd = useCallback(
    (index: number, md: string) => {
      const list = chapsRef.current
      if (!list[index] || list[index].md === md) return
      const next = [...list]
      next[index] = { ...next[index], md }
      chapsRef.current = next
      setChaps(next)
      scheduleSave()
    },
    [scheduleSave],
  )

  const jumpTo = useCallback(
    async (index: number) => {
      if (index < 0 || index >= chapsRef.current.length || index === current) return
      const target = chapsRef.current[index]
      try {
        if (target.loaded) {
          // 目标章已经在内存里（翻页时会提前读好相邻章）：立刻切过去，存盘放后台，不让人等
          setCurrent(index)
          setSidebarOpen(false)
          void flushDirty()
          return
        }
        // 没读过的章要按字节偏移去取，得先等前面的保存落定，偏移才是对的
        if (!(await flushDirty())) return
        await loadChapter(index)
        setCurrent(index)
        setSidebarOpen(false)
      } catch (err) {
        toast.error('章节载入失败', String(err).slice(0, 120))
      }
    },
    [current, flushDirty, loadChapter],
  )

  // 记住读到哪章；并把相邻章提前读好、窗口外的放掉
  useEffect(() => {
    if (!ready) return
    writeChap(file, current)
    const t = window.setTimeout(() => {
      if (!aliveRef.current) return
      const list = chapsRef.current
      const dirty = list.some((c) => c.md !== undefined && c.md !== c.baseline)
      if (dirty || savingRef.current) return // 保存没落定时偏移可能还要平移，等下一次
      void (async () => {
        for (const i of [current + 1, current - 1]) {
          if (i < 0 || i >= list.length || list[i].loaded) continue
          try {
            await loadChapter(i)
          } catch {
            return
          }
        }
        const kept = chapsRef.current.map((c) =>
          c.loaded && Math.abs(c.index - current) > KEEP_AROUND && c.md === c.baseline
            ? { ...c, loaded: false, md: undefined, baseline: '' }
            : c,
        )
        if (kept.some((c, i) => c !== chapsRef.current[i])) {
          chapsRef.current = kept
          setChaps(kept)
        }
      })()
    }, 350)
    return () => window.clearTimeout(t)
  }, [ready, current, file, loadChapter, chaps.length])

  const chapter = chaps[current]
  /*
   * 正文只在「换章 / 这章刚读进来」时解析一次。打字时 chapter.md 每次都变，
   * 但编辑器自己持有最新内容，没必要每个键都把整章 Markdown 重新解析一遍。
   */
  const chapterLoaded = chapter?.md !== undefined
  const chapterDoc = useMemo<Doc | null>(() => {
    const md = chapsRef.current[current]?.md
    if (md === undefined) return null
    return {
      id: `${file}::longform:${current}`,
      title,
      createdAt: docMeta?.createdAt ?? Date.now(),
      updatedAt: docMeta?.updatedAt ?? Date.now(),
      starred: docMeta?.starred ?? false,
      tags,
      content: parseDocument(md).doc,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterLoaded, current, docMeta?.createdAt, docMeta?.starred, file, tags, title])

  const onChapterChange = useCallback(
    (content: JSONContent) => {
      if (!chapter) return
      onChapterMd(chapter.index, docToMarkdown(content))
    },
    [chapter, onChapterMd],
  )

  const openReader = useCallback(async () => {
    if (!onOpenReader || !(await flushDirty())) return
    onOpenReader(chapsRef.current.map(({ title: chapterTitle, from, to }) => ({
      title: chapterTitle,
      from,
      to,
    })))
  }, [flushDirty, onOpenReader])

  const exit = useCallback(async () => {
    if (!onExit || !(await flushDirty())) return
    onExit()
  }, [flushDirty, onExit])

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
    <div className="lf">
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
          onReady={editorTools.onReady}
          onDropText={editorTools.onDropText}
          onDropPaths={editorTools.onDropPaths}
          onComment={editorTools.onComment}
          titleEditable={false}
          chapterLabel={chapter.title}
          chapterControls={chapterControls}
        />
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
