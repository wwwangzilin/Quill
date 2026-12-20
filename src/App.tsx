import BrandMark from './ui/BrandMark'
import Colophon from './ui/Colophon'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { JSONContent } from '@tiptap/core'
import EditorPane from './editor/EditorPane'
import Sidebar from './ui/Sidebar'
import HistoryDrawer from './ui/HistoryDrawer'
import DraftsDrawer from './ui/DraftsDrawer'
import LintPanel from './ui/LintPanel'
import EditorBackdrop from './ui/EditorBackdrop'
import { storage } from './core/storage'
import CardsPanel from './ui/CardsPanel'
import CardHover from './ui/CardHover'
import type { Card } from './core/cards'
import SprintDock from './ui/SprintDock'
import { loadActive as sprintActive } from './core/sprint'
import ToastHost from './ui/ToastHost'
import WelcomeBackHost from './ui/WelcomeBackHost'
import { toast } from './ui/toast'
import { pickStartDoc } from './core/startDoc'
import {
  closeSelf,
  isTauri,
  markWindowReady,
  openDocWindow,
  reportWindowDoc,
  windowRole,
} from './core/windows'
import { useSetting } from './core/settings'
import ShortcutsPanel from './ui/ShortcutsPanel'
import StatsPanel from './ui/StatsPanel'
import GlobalReview from './ui/GlobalReview'
import AnnotCenter from './ui/AnnotCenter'
import TrashPanel from './ui/TrashPanel'
import SettingsView from './ui/SettingsView'
import AsideResizeHandle, {
  ASIDE_EDITOR_MIN,
  ASIDE_W_DEFAULT,
  ASIDE_W_MIN,
  clampAsideW,
} from './ui/AsideResizeHandle'
import DocLibrary from './ui/DocLibrary'
import CommandPalette from './ui/CommandPalette'
import SearchPanel from './ui/SearchPanel'
import TabBar from './ui/TabBar'
import SplitPane from './ui/SplitPane'
import AiChatPanel from './ui/AiChatPanel'
import QuickCapture from './ui/QuickCapture'
import CommentsPanel from './ui/CommentsPanel'
import { applyTheme, nextTheme, readTheme, type Theme } from './core/theme'
import { applyAutoHide } from './core/chrome'
import { goalProgress } from './core/stats'
import { applyProse, readProse, saveProse, type ProseStyle } from './core/fonts'
import type { ViewMode } from './core/types'
import type { HeavyOutline } from './app/types'
import { useChromeBars } from './app/useChromeBars'
import { useZenMode } from './app/useZenMode'
import { useDesktopPrefs } from './app/useDesktopPrefs'
import { useUpdateCheck } from './app/useUpdateCheck'
import { useComments } from './app/useComments'
import { useExportImport } from './app/useExportImport'
import { useOpenWith } from './app/useOpenWith'
import { useReadingReminder } from './app/useReadingReminder'
import { useEditorBridge } from './app/useEditorBridge'
import { useDocSession } from './app/useDocSession'
import ConflictDialog from './ui/ConflictDialog'
import { parseDocument } from './core/md-parse'
import { useAppShortcuts } from './app/useAppShortcuts'
import { buildMoreItems, buildPaletteCommands } from './app/menus'
import { lastReadingId } from './core/continueBook'
import { renumber } from './core/renumber'
import { loadStats } from './core/readStats'
import { loadStatuses } from './core/shelfStatus'
import { lazyView } from './ui/lazyView'
import Presence from './ui/Presence'
import {
  cycleTarget,
  fallbackAfterClose,
  orderTabs,
  previousDoc,
  readList,
  reorderTabs as reorderedTabs,
  writeList,
} from './core/tabs'
import TitleBar from './app/TitleBar'
import StatusBar from './app/StatusBar'

// 重视图按需加载：第一次打开才下载，启动更快
const MindMap = lazyView(() => import('./ui/MindMap'))
const AnalyzePanel = lazyView(() => import('./ui/AnalyzePanel'))
const PublishDialog = lazyView(() => import('./ui/PublishDialog'))
const TypesetDialog = lazyView(() => import('./ui/TypesetDialog'))
const PrintDialog = lazyView(() => import('./ui/PrintDialog'))
const ReaderView = lazyView(() => import('./ui/ReaderView'))
const LongformEditor = lazyView(() => import('./ui/LongformEditor'))

export default function App() {
  const [view, setView] = useState<ViewMode>('write')
  /*
   * 左栏：**默认开着**，和上、下两个栏一起走「鼠标一动就展开、写作时自动收起」。
   * （早先默认收起、靠 ☰ 或贴左边缘唤出，主人后来把规则统一成上面那条。）
   * ☰ 仍然能手动收掉它 —— 那是「我这一会儿不想看见它」，和打字让位是两回事。
   */
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [theme, setTheme] = useState<Theme>(() => readTheme())
  /** 换个主题：标题栏按钮和命令面板共用；按主题清单的顺序往下循环 */
  const cycleTheme = useCallback(() => setTheme((t) => nextTheme(t)), [])
  const [mapSnap, setMapSnap] = useState<{ content: JSONContent; title: string } | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [lintOpen, setLintOpen] = useState(false)
  const [typesetOpen, setTypesetOpen] = useState(false)
  const [analyzeOpen, setAnalyzeOpen] = useState(false)
  const [cardsOpen, setCardsOpen] = useState(false)
  const [cards, setCards] = useState<Card[]>([])
  const [publishOpen, setPublishOpen] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  const [sprintOpen, setSprintOpen] = useState(false)
  const [focusMode, setFocusMode] = useSetting('focus-mode', false)
  const [typewriter, setTypewriter] = useSetting('typewriter', false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [globalReviewOpen, setGlobalReviewOpen] = useState(false)
  const [annotOpen, setAnnotOpen] = useState(false)
  const [trashOpen, setTrashOpen] = useState(false)
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [jumpPath, setJumpPath] = useState<number[] | null>(null)
  /**
   * 右侧栏：外观这类「边看边调」的设置放这儿，调的时候不用离开正文。
   *
   * **只在点 🎛 时打开**，默认不占地方 ——
   * 它常驻的话会把正文挤窄 320px，写作时很亏；
   * 早前那套「鼠标贴右边缘自动展开」因为误触和抢滚动条，已经去掉了。
   * 🎛 按钮和栏里自带的 ✕ 是开关，管的就是 asideOpen；没有别的触发方式。
   * 设置**只有这一个入口**：早前那个占满主区域的全屏设置页已经去掉。
   */
  const [asideOpen, setAsideOpen] = useState(false)
  /** 右栏宽度：拖左边缘调，松手后记住；拖的过程只改本地 state，不每帧写 localStorage */
  const [savedAsideW, saveAsideW] = useSetting('aside-w', ASIDE_W_DEFAULT)
  const [asideW, setAsideW] = useState(() => clampAsideW(savedAsideW))
  const [asideResizing, setAsideResizing] = useState(false)
  /**
   * 阅读长文本时只保留章节目录，正文由 ReaderView 按章读取。
   * 编辑态另由 LongformEditor 复用普通 EditorPane，只载入当前章。
   */
  const [heavyOutline, setHeavyOutline] = useState<HeavyOutline | null>(null)
  /**
   * 长文本模式仍用普通 EditorPane；只把当前章载入编辑器，避免全文建模。
   */
  const [longform, setLongform] = useState<{
    id: string
    title: string
    allowExit: boolean
  } | null>(null)
  const [longformSaving, setLongformSaving] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [readerReturnToLongform, setReaderReturnToLongform] = useState<{
    id: string
    title: string
  } | null>(null)
  const longformFlushRef = useRef<(() => Promise<boolean>) | null>(null)
  /**
   * 标签页：只是「打开过哪几篇」的序列。
   * 每篇的内容状态仍然只在 useDocSession 里 —— 标签不复制一份数据。
   */
  /**
   * 多窗口：这是不是「在新窗口中打开」开出来的完整编辑窗口。
   * 它的标签 / 固定 / MRU 只活在这个窗口的内存里 —— 这三份在 localStorage 里是整个应用共用的一份，
   * 新窗口再去读写，会把主窗口的标签栏冲掉。
   */
  const role = useMemo(() => windowRole(), [])
  const secondary = role.kind === 'doc'
  const startDocId = role.kind === 'doc' ? role.doc : undefined
  const [tabs, setTabs] = useState<string[]>(() => {
    if (startDocId) return [startDocId]
    try {
      const raw = localStorage.getItem('quill:tabs')
      const arr = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  })
  /** 分屏右栏对照哪一篇（null = 不分屏） */
  const [splitId, setSplitId] = useState<string | null>(null)
  /** 固定住的标签：排在前面，重启后还在 */
  const [pinned, setPinned] = useState<string[]>(() => (secondary ? [] : readList('quill:pins')))
  /**
   * 最近使用顺序（MRU）。**和标签排列是两回事**：标签按你的排法，MRU 按你实际打开的先后。
   * 关掉当前标签时先回最近用过的那篇，而不是标签栏里相邻的那篇。
   */
  const [mru, setMru] = useState<string[]>(() => (startDocId ? [startDocId] : readList('quill:mru')))
  /** 小说阅读视图：左边章节目录，右边正文按栏排（跟编辑模式完全分开，只读） */
  const [readerOpen, setReaderOpen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  /** 正文外观：字体 / 字号 / 行距，改了立刻写进 CSS 变量 */
  const [prose, setProse] = useState<ProseStyle>(() => readProse())
  /** AI 续写：默认关。这东西每敲几个字就得花钱，不能默认替主人做决定 */
  const [aiEnabled, setAiEnabled] = useSetting('ai-enabled', false)
  const [aiDelay, setAiDelay] = useSetting('ai-delay', 800)
  /** 「问这篇文档」面板 */
  const [chatOpen, setChatOpen] = useState(false)
  /** 每日写作目标（0 = 不设目标） */
  const [dailyGoal, setDailyGoal] = useSetting('daily-goal', 500)
  /** 阅读模式：只读、收起干扰，用来回头通读 */
  const [reading, setReading] = useState(false)

  /** 进长文本模式：只记文件与标题，正文交给 LongformEditor 按章现取 */
  const openLongform = useCallback((file: string, title: string, allowExit = false) => {
    setView('write')
    setReading(false)
    setLongform({ id: file, title, allowExit })
    setLongformSaving('idle')
  }, [setView])
  const registerLongformFlush = useCallback((flushChapter: (() => Promise<boolean>) | null) => {
    longformFlushRef.current = flushChapter
  }, [])
  const prepareForDocSwitch = useCallback(async () => {
    const flushChapter = longformFlushRef.current
    if (flushChapter && !(await flushChapter())) return false
    setLongform(null)
    setReaderOpen(false)
    setHeavyOutline(null)
    setReaderReturnToLongform(null)
    return true
  }, [])

  const {
    docs,
    doc,
    saving,
    ready,
    vaultMode,
    vaultLabel,
    allTags,
    stats,
    sessionKey,
    docRef,
    liveRef,
    flush,
    canLeave,
    openDoc,
    openInEditor,
    createNew,
    editChapterFromReader,
    dailyNote,
    makeBookNote,
    removeDoc,
    toggleStar,
    setTagsFor,
    pinToDesktop,
    refreshDocs,
    quickCapture,
    onTitle,
    onChange,
    insertToEnd,
    conflict,
    keepMine,
    takeDisk,
    adoptRename,
    saveAsNew,
    laterConflict,
    clearConflict,
    reopenConflict,
    forcePersist,
  } = useDocSession({
    setView,
    heavyOutline,
    setHeavyOutline,
    setReaderOpen,
    prepareForDocSwitch,
    openLongform,
    startDocId,
  })

  /** 标签的展示顺序：固定的在前，其余按用户排的顺序 */
  const orderedTabs = useMemo(() => orderTabs(tabs, pinned), [tabs, pinned])
  const removeDocSafely = useCallback(
    async (id: string) => {
      if (
        (longform?.id === id || heavyOutline?.id === id || readerReturnToLongform?.id === id) &&
        !(await prepareForDocSwitch())
      ) return
      await removeDoc(id)
    },
    [longform?.id, heavyOutline?.id, readerReturnToLongform?.id, prepareForDocSwitch, removeDoc],
  )

  /** 打开一篇并把它挂进标签栏（已经在标签里就只是切过去） */
  const openInTab = useCallback(
    (id: string) => {
      void (async () => {
        setTabs((prev) => (prev.includes(id) ? prev : [...prev, id]))
        if (longform?.id === id) return
        const flushChapter = longformFlushRef.current
        if (flushChapter && !(await flushChapter())) return
        setLongform(null)
        setReaderOpen(false)
        setHeavyOutline(null)
        setReaderReturnToLongform(null)
        setTabs((prev) => (prev.includes(id) ? prev : [...prev, id]))
        void openDoc(id)
      })()
    },
    [longform?.id, openDoc],
  )

  /**
   * 关一批标签。**所有**关闭入口（× / 中键 / Ctrl+W / 右键菜单 / 关闭其他）都走这里。
   *
   * 关到当前这篇时先问一句「存得下去吗」：存不下就整批取消，内容和标签都留着。
   * 关完切到哪篇？按 MRU 挑最近用过的（而不是标签栏里相邻的）。
   */
  const closeMany = useCallback(
    async (ids: string[]) => {
      const drop = ids.filter((id) => tabs.includes(id))
      if (!drop.length) return
      const active = longform?.id ?? heavyOutline?.id ?? docRef.current?.id
      if (active && drop.includes(active)) {
        if (longform?.id === active) {
          const flushChapter = longformFlushRef.current
          if (flushChapter && !(await flushChapter())) return
        } else if (heavyOutline?.id === active) {
          setReaderOpen(false)
        } else if (!(await canLeave())) {
          return
        }
        setLongform(null)
        setHeavyOutline(null)
        setReaderReturnToLongform(null)
      }
      const remaining = orderedTabs.filter((id) => !drop.includes(id))
      setTabs(remaining)
      setSplitId((cur) => (cur && drop.includes(cur) ? null : cur))
      if (active && drop.includes(active)) {
        const fallback = fallbackAfterClose(mru, remaining)
        if (fallback) await openDoc(fallback)
      }
    },
    [tabs, orderedTabs, canLeave, mru, openDoc, longform?.id, heavyOutline?.id],
  )

  const closeTab = useCallback((id: string) => void closeMany([id]), [closeMany])
  /** 关闭其他：固定的标签不关（固定的意义就是别被批量带走） */
  const closeOthers = useCallback(
    (id: string) => void closeMany(orderedTabs.filter((x) => x !== id && !pinned.includes(x))),
    [closeMany, orderedTabs, pinned],
  )
  const closeRight = useCallback(
    (id: string) => {
      const i = orderedTabs.indexOf(id)
      if (i >= 0) void closeMany(orderedTabs.slice(i + 1).filter((x) => !pinned.includes(x)))
    },
    [closeMany, orderedTabs, pinned],
  )

  const togglePin = useCallback((id: string) => {
    setPinned((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }, [])

  /** 拖动排序：固定组仍排在最前，两组内部保持拖后的相对顺序 */
  const reorderTabs = useCallback(
    (from: number, to: number) => {
      const next = reorderedTabs(orderedTabs, pinned, from, to)
      if (next) setTabs(next)
    },
    [orderedTabs, pinned],
  )

  const cycleTab = useCallback(
    (delta: number) => {
      const cur = longform?.id ?? heavyOutline?.id ?? docRef.current?.id ?? ''
      const target = cycleTarget(orderedTabs, cur, delta)
      if (target) openInTab(target)
    },
    [orderedTabs, openInTab, longform?.id, heavyOutline?.id],
  )

  const selectTab = useCallback(
    (index: number) => {
      const id = orderedTabs[index]
      if (id) openInTab(id)
    },
    [orderedTabs, openInTab],
  )

  /** 回到上一个用过的文档（MRU 里第一条不是当前、且还存在的） */
  const prevDoc = useCallback(() => {
    const cur = longform?.id ?? heavyOutline?.id ?? docRef.current?.id
    const target = previousDoc(mru, docs.map((d) => d.id), cur)
    if (target) openInTab(target)
  }, [mru, docs, openInTab, longform?.id, heavyOutline?.id])

  // 底部状态栏要用：今日写了多少、离目标还差多少
  const progress = useMemo(() => goalProgress(stats, dailyGoal), [stats, dailyGoal])

  const { zen, toggleZen } = useZenMode()
  const { autoHide, setAutoHide, barsHidden, barsPinned, canAutoHide } = useChromeBars({
    view,
    reading,
    zen,
    hasDoc: Boolean(doc || longform),
  })
  /* 文档库是全屏页，打开时右栏让位 */
  const asideShown = asideOpen && !libraryOpen
  const sidebarShown = sidebarOpen && !barsHidden

  const { editorRef, liveEditor, handleEditorReady, jumpToHit } = useEditorBridge({
    docRef,
    openDoc,
  })

  /**
   * 冲突处理：两边都留。
   *
   * 为什么不真做一个合并编辑器：长文档里三路合并的界面成本远高于一次
   * 「先都留下、再慢慢删」，而这条路的**内容零丢失**，收拾起来心里有底。
   */
  const resolveMerge = useCallback(async () => {
    const ed = editorRef?.current
    if (!ed || ed.isDestroyed || !conflict?.disk) return
    const blocks = parseDocument(conflict.disk).doc.content ?? []
    ed.chain()
      .focus('end')
      .insertContent([
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '———— 以下是磁盘上被外部改过的版本 ————' }],
        },
        ...blocks,
      ])
      .run()
    const ok = await forcePersist()
    if (!ok) return
    clearConflict()
    toast.success('两份都已保留', '磁盘版本接在文末 · 已按你的版本保存')
  }, [conflict, clearConflict, forcePersist])

  const {
    comments,
    commentsOpen,
    setCommentsOpen,
    setCommentDraft,
    commentDraft,
    setCommentFocus,
    commentFocus,
    saveComment,
    removeComment,
    jumpToComment,
  } = useComments({
    editorRef,
    // 超大小说没有 doc，批注归它自己的 id；不然阅读页里加的批注无处可存
    docId: heavyOutline?.id ?? longform?.id ?? doc?.id,
    readerOnly: Boolean(heavyOutline),
    sessionKey,
  })

  // 右侧抽屉（历史 / 批注 / 平行稿 / 体检 / 分析）共用同一块位置：新打开一个，其它的就收起，免得叠在一起
  const drawerPrev = useRef({ history: false, comments: false, drafts: false, lint: false, analyze: false, cards: false })
  useEffect(() => {
    const now = { history: historyOpen, comments: commentsOpen, drafts: draftsOpen, lint: lintOpen, analyze: analyzeOpen, cards: cardsOpen }
    const prev = drawerPrev.current
    const opened = (Object.keys(now) as (keyof typeof now)[]).find((k) => now[k] && !prev[k])
    drawerPrev.current = now
    if (!opened) return
    if (opened !== 'history') setHistoryOpen(false)
    if (opened !== 'comments') setCommentsOpen(false)
    if (opened !== 'drafts') setDraftsOpen(false)
    if (opened !== 'lint') setLintOpen(false)
    if (opened !== 'analyze') setAnalyzeOpen(false)
    if (opened !== 'cards') setCardsOpen(false)
  }, [historyOpen, commentsOpen, draftsOpen, lintOpen, analyzeOpen, cardsOpen])
  // 设定卡：存储就绪（第一次有文档）后读一次，供悬停提示和体检用；面板里改了会通过 onChange 回来
  const hasDocForCards = Boolean(doc)
  useEffect(() => {
    if (!hasDocForCards) return
    let alive = true
    void (storage.cards?.() ?? Promise.resolve([] as Card[])).then((l) => alive && setCards(l)).catch(() => {})
    return () => {
      alive = false
    }
  }, [hasDocForCards])
  const {
    copyRichText,
    exportMd,
    exportDocx,
    exportChapters,
    exportJson,
    exportHtml,
    exportPdf,
    runImport,
    importFolder,
    importFiles,
    importPaths,
  } = useExportImport({ docRef, liveRef, editorRef, refreshDocs, onPrint: () => setPrintOpen(true) })
  // 双击 .md / .txt / .epub 或再开一次 Quill 时，把文件导入并打开
  useOpenWith({ importPaths, openDoc, enabled: !secondary })
  // 每日阅读提醒（到点、今天还没读够 → 系统通知）
  useReadingReminder(!secondary)
  const { desk, autostart, applyDesk, applyAutostart } = useDesktopPrefs()
  useUpdateCheck(!secondary)

  // 标签栏 / 固定 / MRU 都记在本地：下次打开还是那几篇、那几篇是固定的
  useEffect(() => {
    if (!secondary) writeList('quill:tabs', tabs)
  }, [tabs, secondary])
  useEffect(() => {
    if (!secondary) writeList('quill:pins', pinned)
  }, [pinned, secondary])
  useEffect(() => {
    if (!secondary) writeList('quill:mru', mru)
  }, [mru, secondary])

  // 当前这篇进 MRU 头部（关标签时的回退顺序就靠它）
  useEffect(() => {
    const id = longform?.id ?? doc?.id
    if (!id) return
    setMru((prev) => [id, ...prev.filter((x) => x !== id)].slice(0, 30))
  }, [doc?.id, longform?.id])

  // 文档列表变了：把已经不存在的标签剔掉（删掉的、改名的）
  useEffect(() => {
    if (!docs.length) return
    setTabs((prev) => prev.filter((id) => docs.some((d) => d.id === id)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs.length])

  // 当前打开的是哪篇，标签栏里就得有它（启动自动打开、侧栏点开都走这儿）
  useEffect(() => {
    const id = longform?.id ?? doc?.id
    if (!id) return
    setTabs((prev) => (prev.includes(id) ? prev : [...prev, id]))
  }, [doc?.id, longform?.id])

  // 主题落盘与应用都走 core/theme，和便签、磁贴用的是同一套
  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    applyProse(prose)
    saveProse(prose)
  }, [prose])

  /**
   * 阅读模式 = 编辑器转只读。
   * 直接操作编辑器实例，不惊动 EditorPane；sessionKey 变化时编辑器会重建并重新报到，
   * 所以依赖里带上它，切文档后重新套用一次。
   */
  useEffect(() => {
    const ed = editorRef.current
    if (!ed || ed.isDestroyed) return
    ed.setEditable(!reading)
    if (reading) ed.commands.blur()
  }, [reading, sessionKey])

  // 桌面版：全局快捷键唤起时，Rust 侧会发这个事件
  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
    if (secondary) return // 这个事件是广播的；只让主窗口弹，不然每个窗口各弹一个
    let unlisten: (() => void) | undefined
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event')
        unlisten = await listen('quill:quick-capture', () => setQuickOpen(true))
      } catch {
        /* 浏览器模式没有 Tauri API */
      }
    })()
    return () => unlisten?.()
  }, [secondary])

  /*
   * 设置面板只有这一份。
   *
   * 全屏「设置」页和右侧栏用的是**同一个组件、同一组 props** ——
   * 复制一份的话，以后加个设置项就会漏掉一边（本项目在这上面栽过两次，
   * 阅读视图和批注各一次，两次都是主人自己看出来的）。
   */
  const settingsProps = {
    theme,
    onTheme: setTheme,
    autoHide,
    onAutoHide: (v: boolean) => {
      setAutoHide(v)
      applyAutoHide(v)
    },
    prose,
    onProse: setProse,
    aiEnabled,
    onAiEnabled: setAiEnabled,
    aiDelay,
    onAiDelay: setAiDelay,
    goal: dailyGoal,
    onGoal: setDailyGoal,
    desk,
    onDesk: applyDesk,
    autostart,
    onAutostart: applyAutostart,
  }

  /** 收起右栏（右栏里自带的 ✕ 用它）—— 只管手动开关，不往本地记 */
  const closeAside = useCallback(() => {
    setAsideOpen(false)
  }, [])

  /** 阅读模式：只读通读，写完回头看的时候用（F9 切换） */
  const toggleReading = useCallback(() => setReading((v) => !v), [])
  const flushActiveEditor = useCallback(async () => {
    const flushChapter = longformFlushRef.current
    return flushChapter ? flushChapter() : flush()
  }, [flush])

  /* ---------------- 多窗口 ---------------- */

  const activeDocId = longform?.id ?? heavyOutline?.id ?? doc?.id ?? null

  // 告诉 Rust 本窗口开着哪一篇：别处再点这一篇时直接聚焦过来，不重复开
  useEffect(() => {
    void reportWindowDoc(activeDocId)
  }, [activeDocId])

  // 新窗口：渲染出来了就报到（10 秒不报到会被看门狗关掉，免得留下关不掉的白窗）
  useEffect(() => {
    if (secondary) void markWindowReady()
  }, [secondary])

  // 新窗口点 ×：Rust 先拦住并发来这个事件，存完再关。自动保存有 ~1.4 秒防抖，直接关会吞字。
  const flushActiveRef = useRef(flushActiveEditor)
  flushActiveRef.current = flushActiveEditor
  useEffect(() => {
    if (!secondary || !isTauri()) return
    let alive = true
    let off: (() => void) | undefined
    let busy = false
    let lastFail = 0
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event')
        const un = await listen('quill:close-requested', async () => {
          // 上一次没存下来、用户又点了一次关闭：这是明确要关，不再拦
          if (Date.now() - lastFail < 8000) {
            await closeSelf()
            return
          }
          if (busy) return
          busy = true
          let ok = false
          try {
            ok = await flushActiveRef.current()
          } catch {
            ok = false
          }
          busy = false
          if (ok) {
            await closeSelf()
          } else {
            lastFail = Date.now()
            toast.error('这一篇还没能存下来', '窗口先留着；8 秒内再点一次关闭会直接关掉（没存的改动会丢）')
          }
        })
        if (alive) off = un
        else un()
      } catch {
        /* 浏览器模式没有 Tauri API */
      }
    })()
    return () => {
      alive = false
      off?.()
    }
  }, [secondary])

  /**
   * 把一篇文档放到新窗口里（侧栏右键 / 标签右键 / 把标签拖出窗口）。
   * 这篇已经在别的窗口当前打开 → 只聚焦那个窗口。
   * 新开了窗口的话，这个窗口里的这个标签就「搬走」（像浏览器的把标签拖成新窗口）。
   */
  const openInNewWindow = useCallback(
    async (id: string, pos?: { x: number; y: number }) => {
      const active = longform?.id ?? heavyOutline?.id ?? docRef.current?.id
      // 新窗口是从磁盘读的：当前窗口里还没落盘的字必须先存下去
      if (id === active && !(await flushActiveEditor())) {
        toast.error('没能在新窗口打开', '这一篇还没存下来，先处理保存问题')
        return
      }
      let res: 'opened' | 'focused'
      try {
        res = await openDocWindow(id, pos)
      } catch (e) {
        toast.error('新窗口打开失败', String(e))
        return
      }
      if (res !== 'opened' || !orderedTabs.includes(id)) return
      const remaining = orderedTabs.filter((x) => x !== id)
      if (remaining.length === 0) {
        // 这是本窗口唯一的标签：换一篇别的顶上，别让同一篇在两个窗口里同时开着
        const other = pickStartDoc(
          docs.filter((d) => d.id !== id),
          mru.filter((m) => m !== id),
        )
        if (!other) return
        setTabs([other])
        setSplitId((cur) => (cur === id ? null : cur))
        openInTab(other)
        return
      }
      closeTab(id)
    },
    [longform?.id, heavyOutline?.id, flushActiveEditor, orderedTabs, docs, mru, openInTab, closeTab],
  )

  useAppShortcuts({
    flush: flushActiveEditor,
    createNew,
    dailyNote,
    toggleReading,
    closeTab: () => {
      const cur = longform?.id ?? heavyOutline?.id ?? docRef.current?.id
      if (cur) closeTab(cur)
    },
    nextTab: () => cycleTab(1),
    prevTab: () => cycleTab(-1),
    selectTab,
    prevDoc,
    setChatOpen,
    setShortcutsOpen,
    setSidebarOpen,
  })

  /**
   * 自动合并：把合并结果塞回编辑器，再按「我的版本」落盘。
   *
   * 只在两边改的是不同段落时出现（conflicts === 0）—— 真正撞车的那几段
   * 还是交给用户选，避免把冲突标记悄悄写进 .md。
   */
  const autoMergeConflict = useCallback(async () => {
    const merged = conflict?.merge?.merged
    const ed = editorRef.current
    if (!merged || !ed || ed.isDestroyed) return
    ed.commands.setContent(parseDocument(merged).doc)
    // setContent 不一定触发 update，显式喂一次，保证 liveRef / 字数统计都跟上
    onChange(ed)
    const ok = await forcePersist()
    if (ok) {
      clearConflict()
      toast.success('已自动合并', '两边改的是不同段落，合成了一份并保存')
    }
  }, [conflict, onChange, forcePersist, clearConflict])

  const switchView = useCallback((next: ViewMode) => {
    if (longform && next === 'mindmap') {
      toast.info('长文本暂不支持整篇导图', '章节写作和普通编辑器保持一致')
      return
    }
    if (next === 'mindmap') {
      setMapSnap({
        content: liveRef.current?.content ??
          docRef.current?.content ?? { type: 'doc', content: [] },
        title: liveRef.current?.title ?? docRef.current?.title ?? '未命名',
      })
    }
    setView(next)
  }, [longform, setView])

  const toggleFocus = useCallback(() => {
    const next = !focusMode
    setFocusMode(next)
    toast.info(next ? '专注模式已开：只亮当前段落' : '专注模式已关')
  }, [focusMode, setFocusMode])

  const toggleTypewriter = useCallback(() => {
    const next = !typewriter
    setTypewriter(next)
    toast.info(next ? '打字机模式已开：光标锁定视口' : '打字机模式已关')
  }, [typewriter, setTypewriter])

  /** 命令面板「继续阅读」：打开最近读过、还没读完的那一本 */
  const continueReading = useCallback(() => {
    const id = lastReadingId(loadStats(), new Set(docs.map((d) => d.id)), loadStatuses())
    if (!id) return void toast.info('还没有在读的书', '读过的书会出现在这里')
    void openDoc(id)
  }, [docs, openDoc])

  /** 把标题里的「第N章」按顺序重新编号：先给预览，点了「整理」才动，且可以一步撤销 */
  const renumberChapters = useCallback(() => {
    const ed = editorRef.current
    if (!ed || ed.isDestroyed) return void toast.info('请先打开一篇文档')
    const heads: { pos: number; text: string }[] = []
    ed.state.doc.descendants((node, pos) => {
      // 只处理纯文字标题：带行内节点时文字下标和文档位置对不上，宁可跳过
      if (node.type.name === 'heading' && node.textContent.length === node.content.size) {
        heads.push({ pos: pos + 1, text: node.textContent })
      }
      return true
    })
    const fixes = renumber(heads.map((h) => h.text))
    if (!fixes.length) return void toast.info('章节编号已经是顺的', '没有需要整理的')
    const eg = fixes[0]
    toast.ask(`要整理 ${fixes.length} 处章节编号吗？`, `例如：编号「${eg.from}」改成「${eg.to}」（只改数字，改完可以 Ctrl+Z 撤销）`, [
      {
        label: '整理',
        primary: true,
        run: () => {
          if (ed.isDestroyed) return
          const tr = ed.state.tr
          // 从后往前改，前面的位置才不会被挤歪
          for (const f of [...fixes].reverse()) {
            const h = heads[f.index]
            tr.insertText(f.to, h.pos + f.start, h.pos + f.end)
          }
          ed.view.dispatch(tr)
          toast.success(`已整理 ${fixes.length} 处章节编号`)
        },
      },
      { label: '算了', run: () => {} },
    ])
  }, [editorRef])

  const menuCtx = {
    hasDoc: Boolean(doc),
    hasLongform: Boolean(longform),
    vaultMode,
    view,
    reading,
    zen,
    commentCount: comments.length,
    commentsOpen,
    historyOpen,
    draftsOpen,
    lintOpen,
    typesetOpen,
    analyzeOpen,
    cardsOpen,
    setCardsOpen,
    sprintOn: sprintOpen || sprintActive() !== null,
    focusMode,
    typewriter,
    theme,
    createNew,
    dailyNote,
    makeBookNote,
    continueReading,
    renumberChapters,
    switchView,
    pinToDesktop,
    exportMd,
    exportHtml,
    exportDocx,
    exportChapters,
    exportPdf,
    exportJson,
    importFolder,
    importFiles,
    copyRichText,
    toggleReading,
    toggleZen,
    enterLongform: () => {
      if (!docRef.current) return
      void (async () => {
        if (!(await flush())) return
        const cur = docRef.current
        if (cur) openLongform(cur.id, cur.title, true)
      })()
    },
    toggleFocus,
    toggleTypewriter,
    cycleTheme,
    setReaderOpen,
    setCommentsOpen,
    setHistoryOpen,
    setDraftsOpen,
    setLintOpen,
    setTypesetOpen,
    setAnalyzeOpen,
    setPublishOpen,
    setSprintOpen,
    setLibraryOpen,
    setChatOpen,
    setShortcutsOpen,
    setStatsOpen,
    setSidebarOpen,
    setTrashOpen,
    setGlobalReviewOpen,
    setAnnotOpen,
  }
  const moreItems = buildMoreItems(menuCtx)
  const wholeDocOnlyCommands = new Set([
    'ask',
    'map',
    'export-md',
    'export-html',
    'export-pdf',
    'export-chapters',
    'export-json',
    'book-note',
    'reader',
    'richcopy',
    'sticky',
  ])
  const paletteCommands = buildPaletteCommands(menuCtx).filter(
    (command) => !longform || !wholeDocOnlyCommands.has(command.id),
  )

  /* ---------------- 渲染 ---------------- */

  return (
    <div
      className={
        'app' +
        (reading ? ' reading' : '') +
        (zen ? ' zen' : '') +
        /* 阅读视图盖上来的时候，底下这一层要跟着往后缩 —— 见 style.css 的 .reader-on */
        (readerOpen && doc ? ' reader-on' : '') +
        (barsHidden && canAutoHide ? ' bars-hidden' : '') +
        (barsPinned ? ' bars-pinned' : '')
      }
    >
      {/* 整个窗口的背景：侧栏 / 顶栏 / 底栏本来就是半透明 + 模糊，垫在它们下面才没有色差 */}
      <EditorBackdrop theme={theme} />
      <ToastHost />
      <WelcomeBackHost />
      {zen && <div className="zen-hint">F11 退出禅模式</div>}
      {reading && (
        <button className="reading-badge" onClick={toggleReading} title="退出阅读模式 · F9">
          阅读模式 · 点这里退出
        </button>
      )}
      <Presence show={shortcutsOpen}>
        <ShortcutsPanel open onClose={() => setShortcutsOpen(false)} />
      </Presence>
      <Presence show={statsOpen}>
        <StatsPanel open onClose={() => setStatsOpen(false)} />
      </Presence>
      <Presence show={annotOpen}>
        <AnnotCenter
          open
          docs={docs}
          onClose={() => setAnnotOpen(false)}
          onOpenDoc={(id) => void openDoc(id)}
        />
      </Presence>
      <Presence show={globalReviewOpen}>
        <GlobalReview
          open
          docs={docs}
          onClose={() => setGlobalReviewOpen(false)}
          onOpenDoc={(id) => void openDoc(id)}
        />
      </Presence>
      <Presence show={trashOpen}>
        <TrashPanel
          open
          onClose={() => setTrashOpen(false)}
          onChanged={() => void refreshDocs()}
        />
      </Presence>
      <Presence show={quickOpen}>
        <QuickCapture
          open
          onClose={() => setQuickOpen(false)}
          onSubmit={(text) => void quickCapture(text)}
        />
      </Presence>
      <CommandPalette
        docs={docs}
        commands={paletteCommands}
        recent={mru}
        onPickDoc={(id) => openInTab(id)}
        onPickHit={(hit, q) => jumpToHit(hit, q)}
      />
      <SearchPanel onPick={jumpToHit} />
      {/*
        阅读视图只有这一个入口。普通文档给 doc，超大文档给 outline ——
        两条数据来源、**同一个组件**，所以界面完全一致。
        （上一版给超大文档另写了个 LightReader，界面跟这儿对不上。）
      */}
      <Presence show={chatOpen && Boolean(doc)}>
        <AiChatPanel
          open
          vaultMode={vaultMode}
          onOpenSource={(file, needle) =>
            /* 打开那篇，再用编辑器自己扫一遍这个短语落位 —— 不靠行号换算 */
            jumpToHit({ file, title: '', nth: 0, line: 0, snippet: '' }, needle)
          }
          title={doc?.title ?? ''}
          content={doc?.content ?? null}
          onClose={() => setChatOpen(false)}
          onInsert={insertToEnd}
        />
      </Presence>
      <TitleBar
        asideShown={asideShown}
        onToggleAside={() => setAsideOpen((v) => !v)}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        vaultMode={vaultMode}
        vaultLabel={vaultLabel}
        view={view}
        onSwitchView={switchView}
        hasDoc={Boolean(doc)}
        onPin={pinToDesktop}
        moreItems={moreItems}
      />

      <div className="body">
        <Sidebar
          docs={docs}
          activeId={longform?.id ?? heavyOutline?.id ?? doc?.id ?? null}
          hidden={!sidebarShown}
          tags={allTags}
          activeTag={activeTag}
          stats={stats}
          goal={dailyGoal}
          onSelect={(id) => openInTab(id)}
          onCreate={(templateId) => void createNew(templateId)}
          onDelete={(id) => void removeDocSafely(id)}
          onStar={(id) => void toggleStar(id)}
          onTagFilter={setActiveTag}
          onOpenTrash={() => setTrashOpen(true)}
          onOpenLibrary={() => setLibraryOpen(true)}
          onOpenInNewWindow={(id) => void openInNewWindow(id)}
        />

        <div className="main">
          {!libraryOpen && (
            <TabBar
              tabs={orderedTabs}
              docs={docs}
              pinned={pinned}
              activeId={longform?.id ?? heavyOutline?.id ?? doc?.id ?? null}
              splitId={splitId}
              onSelect={openInTab}
              onClose={closeTab}
              onCloseOthers={closeOthers}
              onCloseRight={closeRight}
              onTogglePin={togglePin}
              onReorder={reorderTabs}
              onOpenInWindow={(id) => void openInNewWindow(id)}
              onTearOff={(id, x, y) => void openInNewWindow(id, { x, y })}
              onToggleSplit={() =>
                setSplitId((cur) =>
                  cur ? null : (longform?.id ?? heavyOutline?.id ?? docRef.current?.id ?? null),
                )
              }
            />
          )}
          {/* 长文本 / 阅读视图：只盖住正文区，侧栏、标题栏、状态栏、设置、命令面板都照常能用 */}
          <div className="novel-layer" hidden={libraryOpen}>
          {longform && (
            <LongformEditor
              key={longform.id}
              file={longform.id}
              title={longform.title}
              docMeta={docs.find((d) => d.id === longform.id)}
              tags={docs.find((d) => d.id === longform.id)?.tags ?? []}
              onTags={(next) => void setTagsFor(longform.id, next)}
              onSavingChange={setLongformSaving}
              onRegisterFlush={registerLongformFlush}
              editorTools={{
                focusMode,
                typewriter,
                allDocs: docs.map((d) => d.title),
                onOpenDoc: (targetTitle) => {
                  const target = docs.find((d) => d.title === targetTitle)
                  if (target) openInTab(target.id)
                  else toast.info('未找到该文档', targetTitle)
                },
                aiEnabled,
                aiDelay,
                onReady: handleEditorReady,
                onDropText: (fs) => void runImport(fs),
                onDropPaths: (ps) => void importPaths(ps),
                onComment: (text) => {
                  setCommentFocus(null)
                  setCommentDraft(text)
                  setCommentsOpen(true)
                },
              }}
              onExit={
                longform.allowExit
                  ? () => {
                      const id = longform.id
                      setLongform(null)
                      void openDoc(id)
                    }
                  : undefined
              }
              onOpenReader={(marks) => {
                const l = longform
                setReaderReturnToLongform({ id: l.id, title: l.title })
                setLongform(null)
                setHeavyOutline({ id: l.id, title: l.title, marks })
                setReaderOpen(true)
              }}
            />
          )}

          {readerOpen && (doc || heavyOutline) && (
            <ReaderView
              docId={heavyOutline?.id ?? doc!.id}
              title={heavyOutline?.title ?? doc!.title}
              doc={heavyOutline ? undefined : doc!.content}
              outline={heavyOutline?.marks}
              comments={comments}
              onSaveComment={saveComment}
              onRemoveComment={removeComment}
              onEditChapter={editChapterFromReader}
              onSwitchToEditor={
                heavyOutline
                  ? () => {
                      const h = heavyOutline
                      setReaderOpen(false)
                      setHeavyOutline(null)
                      setReaderReturnToLongform(null)
                    openLongform(h.id, h.title)
                    }
                  : undefined
              }
              onClose={() => {
                setReaderOpen(false)
                setHeavyOutline(null)
                const resume = readerReturnToLongform
                setReaderReturnToLongform(null)
                if (resume) openLongform(resume.id, resume.title)
              }}
            />
          )}
          </div>
          <div className={'main-split' + (splitId ? ' with-split' : '')}>
          {libraryOpen ? (
            <DocLibrary
              docs={docs}
              currentId={longform?.id ?? heavyOutline?.id ?? doc?.id ?? null}
              onOpen={(id) => {
                openInTab(id)
                setLibraryOpen(false)
              }}
              onCreate={() => {
                void createNew()
                setLibraryOpen(false)
              }}
              onClose={() => setLibraryOpen(false)}
              onStar={(id) => void toggleStar(id)}
              onOpenTrash={() => {
                setLibraryOpen(false)
                setTrashOpen(true)
              }}
            />
          ) : !ready ? null : !doc ? (
            // 长文本 / 超大文档在上面那层里：这里不能再露出欢迎页，不然透明背景会透出来
            longform || heavyOutline ? null : (
            <div className="welcome">
              <Colophon />
              <div className="welcome-mark">
                <BrandMark size={76} />
              </div>
              <h2>
                欢迎来到 <em>Quill</em>
              </h2>
              <p>左侧暂无文档。新建一篇后，输入 - 加空格即可开始列大纲，再点右上角查看思维导图。</p>
              <button className="btn primary" onClick={() => void createNew()}>
                ＋ 新建文档
              </button>
            </div>
            )
          ) : (
            <>
              {/* 编辑器一直挂着，切到导图只是把它藏起来。
                  如果按视图卸载，editor 会被销毁，导图就没有可编辑的对象了。 */}
              <div className={'main-stack' + (view === 'write' ? '' : ' is-hidden')}>
                <EditorPane
                key={sessionKey}
                doc={doc}
                saving={saving}
                focusMode={focusMode}
                typewriter={typewriter}
                tags={doc.tags ?? []}
                jumpPath={jumpPath}
                onTitle={onTitle}
                onChange={onChange}
                onTags={(next) => void setTagsFor(doc.id, next)}
                onJumpDone={() => setJumpPath(null)}
                allDocs={docs.map((d) => d.title)}
                aiEnabled={aiEnabled}
                aiDelay={aiDelay}
                onOpenDoc={(title) => {
                  const target = docs.find((d) => d.title === title)
                  if (target) void openDoc(target.id)
                  else toast.info('未找到该文档', title)
                }}
                onReady={handleEditorReady}
                onDropText={(fs) => void runImport(fs)}
                onDropPaths={(ps) => void importPaths(ps)}
                onComment={(text) => {
                  setCommentFocus(null)
                  setCommentDraft(text)
                  setCommentsOpen(true)
                }}
                />
              </div>
              {view === 'mindmap' && (
                <div className="pane">
                  <MindMap
                    editor={liveEditor}
                    content={mapSnap?.content}
                    title={doc.title}
                    onJump={(path) => {
                      setJumpPath(path)
                      setView('write')
                    }}
                  />
                </div>
              )}
            </>
          )}
          {splitId && (
            <SplitPane
              docs={docs}
              docId={splitId}
              onPick={(id) => setSplitId(id)}
              onClose={() => setSplitId(null)}
            />
          )}
          </div>
        </div>

        <Presence show={Boolean(historyOpen && doc)} variant="slide-right">
          {historyOpen && doc && (
            <HistoryDrawer
              file={doc.id}
              onClose={() => setHistoryOpen(false)}
              onRestored={() => void openDoc(doc.id)}
            />
          )}
        </Presence>

        <SprintDock
          editor={liveEditor}
          doc={doc ? { id: doc.id, title: doc.title } : null}
          panelOpen={sprintOpen}
          onPanelClose={() => setSprintOpen(false)}
        />

        <Presence show={Boolean(printOpen && doc)}>
          {printOpen && doc && (
            <PrintDialog title={doc.title} editor={liveEditor} onClose={() => setPrintOpen(false)} />
          )}
        </Presence>
        <Presence show={Boolean(typesetOpen && doc)}>
          {typesetOpen && doc && <TypesetDialog editor={liveEditor} onClose={() => setTypesetOpen(false)} />}
        </Presence>

        <Presence show={Boolean(publishOpen && doc)}>
          {publishOpen && doc && <PublishDialog editor={liveEditor} title={doc.title} onClose={() => setPublishOpen(false)} />}
        </Presence>

        {doc && <CardHover editor={liveEditor} cards={cards} />}
        <Presence show={Boolean(cardsOpen && doc)} variant="slide-right">
          {cardsOpen && doc && <CardsPanel editor={liveEditor} onChange={setCards} onClose={() => setCardsOpen(false)} />}
        </Presence>
        <Presence show={Boolean(analyzeOpen && doc)} variant="slide-right">
          {analyzeOpen && doc && <AnalyzePanel editor={liveEditor} onClose={() => setAnalyzeOpen(false)} />}
        </Presence>

        <Presence show={Boolean(lintOpen && doc)} variant="slide-right">
          {lintOpen && doc && <LintPanel editor={liveEditor} cards={cards} onClose={() => setLintOpen(false)} />}
        </Presence>

        <Presence show={Boolean(draftsOpen && doc)} variant="slide-right">
          {draftsOpen && doc && (
            <DraftsDrawer
              doc={doc}
              onClose={() => setDraftsOpen(false)}
              onAdopted={() => void openDoc(doc.id)}
            />
          )}
        </Presence>

        <Presence show={Boolean(commentsOpen && (doc || longform))} variant="slide-right">
          {commentsOpen && (doc || longform) && (
            <CommentsPanel
              open={commentsOpen}
              onClose={() => setCommentsOpen(false)}
              comments={comments}
              draft={commentDraft}
              onDraftDone={() => setCommentDraft(null)}
              onSave={saveComment}
              onDelete={removeComment}
              onJump={jumpToComment}
              focusId={commentFocus}
              docId={longform?.id ?? doc!.id}
              docTitle={longform?.title ?? doc!.title}
            />
          )}
        </Presence>

        {/*
          右侧栏：外观这类设置，调的时候不用离开正文。
          位置必须在这儿 —— `.body` 的**最后一个**子元素。
          插在 <Sidebar> 前面的话 flex 会按 DOM 顺序排，它就跑到最左边去了
          （实测踩过：宽度对、让位对、组件也对，就是「没在右边」）。
          收起走负 margin（真让位），这是本项目的规矩 ——
          用 transform 的话右边会留一条空白把正文挤扁。
        */}
        <aside
          className={'aside' + (asideShown ? '' : ' is-hidden') + (asideResizing ? ' is-resizing' : '')}
          style={
            {
              // 上限：窗口宽 − 左栏 − 正文最小宽度（最窄也不低于 ASIDE_W_MIN）
              '--aside-w': `min(${asideW}px, max(${ASIDE_W_MIN}px, calc(100vw - var(--sidebar-w) - ${ASIDE_EDITOR_MIN}px)))`,
            } as CSSProperties
          }
          /*
           * 收起只是被负 margin 推出屏幕，里面的输入框 / 按钮其实还在 ——
           * 不加 inert 的话 Tab 会钻进看不见的栏里，读屏软件也照读不误。
           * 阅读 / 专注模式下右栏同样被让位出去，一并算上。
           */
          inert={!asideShown || reading || zen}
          onKeyDown={(e) => {
            // Esc 收起右栏。输入框 / 下拉里的 Esc 留给它们自己（关下拉、取消输入）
            if (e.key !== 'Escape' || e.defaultPrevented) return
            if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
            e.preventDefault()
            closeAside()
            liveEditor?.commands.focus()
          }}
        >
          <AsideResizeHandle
            width={asideW}
            onResize={setAsideW}
            onCommit={saveAsideW}
            onDragChange={setAsideResizing}
          />
          <SettingsView {...settingsProps} onClose={closeAside} />
        </aside>
      </div>

      <Presence show={Boolean(conflict)}>
        {conflict && (
          <ConflictDialog
            info={conflict}
            onKeepMine={() => void keepMine()}
            onTakeDisk={() => void takeDisk()}
            onMerge={() => void resolveMerge()}
            onAutoMerge={() => void autoMergeConflict()}
            onAdoptRename={() => void adoptRename()}
            onSaveAsNew={() => void saveAsNew()}
            onRestoreHistory={() => {
              setHistoryOpen(true)
              toast.info('在历史里挑一版恢复', '恢复会把这一篇重新写回仓库')
            }}
            onLater={laterConflict}
          />
        )}
      </Presence>

      <StatusBar
        saving={longform ? longformSaving : saving}
        hasConflict={Boolean(conflict)}
        /* 「稍后处理」收起之后，状态栏是唯一入口 */
        onOpenConflict={reopenConflict}
        progress={progress}
        doc={doc}
        docs={docs}
        onOpenDoc={(id) => openInTab(id)}
        proseWidth={prose.width}
        onProseWidth={(width) => setProse((p) => ({ ...p, width }))}
        prose={prose}
        onProse={setProse}
      />
    </div>
  )
}
