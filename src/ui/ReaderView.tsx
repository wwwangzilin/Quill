import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSONContent } from '@tiptap/core'
import { guessNovel, splitChapters, type NovelGuess } from '../core/chapters'
import {
  HI_COLORS,
  MAX_QUOTE,
  blockOffsets,
  findIn,
  flatText,
  newCommentId,
  nodeText,
  type Comment,
  type HiColor,
} from '../core/comments'
import { clearPendingRemotePos, getActiveReaderId, posLabel, readPendingRemotePos, readPos, setActiveReaderId, setPosRaw, writePos, type DocPos } from '../core/lastPos'
import type { RawChapter } from '../core/rawChapters'
import { parseDocument } from '../core/md-parse'
import { storage } from '../core/storage'
import CommentsPanel from './CommentsPanel'
import BookSearch from './BookSearch'
import { locateBlock } from '../core/bookSearch'
import { effectiveTheme, isNight, loadNight, saveNight, type NightCfg } from '../core/autoNight'
import { filterToc, firstUnread, loadRead, readPercent, saveRead } from '../core/readMarks'
import { compileRule, loadRule, saveRule, splitBlocksByRule, splitByRule, toByteRanges } from '../core/chapterRule'
import ChapterRuleDialog, { type RuleSource } from './ChapterRuleDialog'
import { fmtEta, hasStoredCpm, loadCpm, minutesFor, remaining, saveCpm, updateCpm } from '../core/readSpeed'
import { aheadBy } from '../core/progressAhead'
import { BM_CATS } from '../core/bookmarks'
import { Icon } from './Icon'
import MoreMenu, { type MenuItem } from './MoreMenu'
import GoalRing from './GoalRing'
import Recap from './reader/Recap'
import RelationGraph from './reader/RelationGraph'
import PurifyDialog from './PurifyDialog'
import { buildConverter, convertDoc, loadZhMode, nextZhMode, saveZhMode, ZH_LABEL, type ZhFn, type ZhMode } from '../core/zhconv'
import ReadKeysDialog from './ReadKeysDialog'
import { loadReadKeys, resolveKey, keyId, saveReadKeys, type ReadKeyConfig } from '../core/readKeys'
import { compileFor, loadRules, purifyDoc, purifyText, saveRules, type PurifyRule } from '../core/purify'
import { isBigJump, pushSpot, popSpot } from '../core/backSpot'
import { formatQuote, loadQuoteFmt } from '../core/quoteFmt'
import { useSetting } from '../core/settings'
import { recordFinished, useReadingTracker } from '../core/readTracker'
import { assetUrl } from '../core/asset'
import ReaderStylePanel from './ReaderStylePanel'
import { BackdropLayers, useReaderBg } from './EditorBackdrop'
import { bgTone } from '../core/editorBg'
import { ReadAloudButton, useReadAloud } from './ReadAloud'
import { layoutSig, pitchOf, readerVars, tapAction, useReaderStyle, type ReaderTheme } from '../core/readerStyle'
import { toast } from './toast'
import { welcomeBack } from './welcomeBack'

interface Props {
  /** 用到哪篇 —— 上次读到哪一屏是按文档记的 */
  docId: string
  title: string
  /**
   * 正常文档：解析好的内容。
   * 超大文档**不给这个**，只给下面的 `outline` —— 那篇根本解析不起。
   */
  doc?: JSONContent
  /**
   * 超大文档的章节目录（Rust 侧流式扫出来的）。
   *
   * 给了它就**不解析全文**：目录从这儿来，正文翻到哪章现取哪一段。
   * 关键是 —— 它走的还是**这一个组件**，所以左边目录、双栏排版、翻页、
   * 批注底纹、进出动画全都跟普通小说一模一样。
   * （上一版我另写了个 LightReader，界面跟这儿对不上，主人一眼就看出来了。）
   */
  outline?: RawChapter[]
  comments: Comment[]
  onSaveComment: (c: Comment) => void
  onRemoveComment: (id: string) => void
  onClose: () => void
  /**
   * 「把这一章摘出来改」—— 按章编辑，改完能合并回去。
   *
   * 整篇塞进编辑器是二十多万个块，会卡；按章取只有几千字，随手就能改。
   * 摘出来的是一篇独立文档，改完由主人决定要不要并回原书。
   */
  onEditChapter?: (
    title: string,
    markdown: string,
    range: { from: number; to: number },
  ) => void
  /**
   * 「去编辑」—— 切回编辑器。
   *
   * 分栏阅读再顺也只有一个「看」字：标签、批注面板、导图、AI、导出
   * 全都待在编辑器里。超大文档进编辑器是卡，但功能是全的，
   * 所以这条路得留着 —— 不能因为「卡」就把人关在只读里。
   */
  onSwitchToEditor?: () => void
}

/**
 * 一条批注在本章正文里的落点：字符区间。
 * 坐标就是 `flatText(chapter.blocks)` 的下标，渲染时靠 `blockOffsets` 对齐。
 * （改这里只为碰一下文件让 Vite 重编 —— 见 README 的排查记录。）
 */
import { Block, cutLeadingLines, softWrapToParagraphs, type Mark } from './reader/blocks'
import Toc from './reader/Toc'
import Bookmarks from './reader/Bookmarks'
import { useBookmarks } from './reader/useBookmarks'
export { }
export default function ReaderView({
  docId,
  title,
  doc: docProp,
  outline: outlineProp,
  comments,
  onSaveComment,
  onRemoveComment,
  onClose,
  onEditChapter,
  onSwitchToEditor,
}: Props) {
  useEffect(() => {
    setActiveReaderId(docId)
    return () => {
      if (getActiveReaderId() === docId) setActiveReaderId(null)
    }
  }, [docId])

  /** 超大文档：只有目录，正文按章现取 */
  const heavy = Boolean(outlineProp?.length)

  /*
   * 净化规则：阅读时去广告 / 水印 / 错别字。只改「显示出来的」，原文不动。
   * 下面所有用到 doc 的地方（分章、搜索、朗读、批注定位）拿到的都是净化后的这一份，
   * 所以彼此的文字下标始终对得上；批注靠引用原文片段定位，不受影响。
   */
  const [purifyRules, setPurifyRules] = useState<PurifyRule[]>(loadRules)
  const [purifyOpen, setPurifyOpen] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  const [readKeys, setReadKeys] = useState<ReadKeyConfig>(() => loadReadKeys())
  const purify = useMemo(() => compileFor(purifyRules, docId), [purifyRules, docId])
  /*
   * 简繁转换：在净化之后、显示之前再过一道。字典（约 100KB）第一次用到才加载。
   * 转换前后长度一致，文字下标不变，书签 / 朗读 / 搜索命中位置都对得上。
   */
  const [zhMode, setZhMode] = useState<ZhMode>(loadZhMode)
  const [zhFn, setZhFn] = useState<ZhFn | null>(null)
  useEffect(() => {
    if (zhMode === 'off') {
      setZhFn(null)
      return
    }
    let alive = true
    void import('../core/zhconvData').then((d) => {
      if (!alive) return
      setZhFn(() => buildConverter(zhMode === 's2t' ? { chars: d.S2T_CHARS, phrases: d.S2T_PHRASES } : { chars: d.T2S_CHARS, phrases: d.T2S_PHRASES }))
    })
    return () => {
      alive = false
    }
  }, [zhMode])
  const doc = useMemo(
    () => (docProp ? convertDoc(purifyDoc(docProp, purify), zhFn) : undefined),
    [docProp, purify, zhFn],
  )

  /* 自定义章节规则：自动识别认错章时，用户自己写的正则。按书存本机。 */
  const [rule, setRule] = useState(() => loadRule(docId))
  const [ruleOpen, setRuleOpen] = useState(false)
  const [ruleOutline, setRuleOutline] = useState<RawChapter[] | null>(null)
  useEffect(() => {
    setRule(loadRule(docId))
  }, [docId])
  const ruleRe = useMemo(() => compileRule(rule), [rule])
  // 超大文档：读一次原文，按规则切出新的目录（字节区间，和 Rust 给的目录同一种单位）
  useEffect(() => {
    if (!heavy || !ruleRe || !storage.raw) {
      setRuleOutline(null)
      return
    }
    let alive = true
    void storage.raw(docId).then((text) => {
      if (!alive) return
      setRuleOutline(toByteRanges(text, splitByRule(text, ruleRe, title)))
    })
    return () => {
      alive = false
    }
  }, [heavy, ruleRe, docId, title, outlineProp]) // 原书被改写后（目录变了）也要重切，免得字节区间过期
  const outline = ruleOutline ?? outlineProp

  /* 目录：已读标记 + 筛选。读到一章的最后一屏就算读完这章。 */
  const [readSet, setReadSet] = useState<Set<string>>(() => loadRead(docId))
  const [tocQuery, setTocQuery] = useState('')
  useEffect(() => {
    setReadSet(loadRead(docId))
    setTocQuery('')
  }, [docId])

  const guess = useMemo<NovelGuess>(
    () =>
      doc
        ? guessNovel(doc)
        : {
            likely: false,
            score: 0,
            chars: 0,
            chapters: outline?.length ?? 0,
            dialogue: 0,
            reasons: [],
          },
    [doc, outline],
  )
  /**
   * 是小说就**直接分章**，不做选择题。
   *
   * 像系统更新的提示那样：事情已经替你做了，右下角知会一声就完事；
   * 判断依据收进 toast 的 detail，想反悔，工具条上留着一个开关。
   * 以前那版要人先点一下「按章节读」才算数 —— 识别都识别出来了，
   * 还把决定权推回来，等于白识别。
   */
  const [slicedOn, setSlicedOn] = useState(heavy || guess.likely)
  const slicing = slicedOn
  /** 知会只发一次：进来时判成什么就说什么，别每次重渲染又弹一条 */
  const announced = useRef(false)

  useEffect(() => {
    if (announced.current || heavy || !guess.likely) return
    announced.current = true
    toast.info(
      `已按章节识别 · ${guess.chapters} 章`,
      `${guess.reasons.join(' · ')} · 工具条上可以切回整篇读`,
    )
  }, [heavy, guess.likely, guess.chapters, guess.reasons])

  const chapters = useMemo(() => {
    // 超大文档：目录是 Rust 给的，这里不再碰正文
    if (heavy && outline) {
      return outline.map((c, i) => ({
        title: c.title || `第 ${i + 1} 节`,
        level: 2,
        start: i,
        line: 0,
        inferred: true,
        blocks: [] as JSONContent[],
      }))
    }
    if (!doc) return []
    if (slicing && ruleRe) {
      const top = doc.content ?? []
      return splitBlocksByRule(
        top.map((b) => flatText([b])),
        ruleRe,
        title,
      ).map((c) => ({
        title: c.title,
        level: 2,
        start: c.startBlock,
        line: 0,
        inferred: false,
        blocks: top.slice(c.startBlock, c.endBlock),
      }))
    }
    return slicing
      ? splitChapters(doc, title)
      : [
          {
            title,
            level: 1,
            start: 0,
            line: 0,
            inferred: false,
            blocks: doc.content ?? [],
          },
        ]
  }, [heavy, outline, doc, title, slicing, ruleRe])
  const [ci, setCi] = useState(0)
  const tocHits = useMemo(() => filterToc(chapters.map((c) => c.title), tocQuery), [chapters, tocQuery])
  const [page, setPage] = useState(0)
  const [pages, setPages] = useState(1)
  /** 翻一页要平移多少像素 —— 容器宽 + 一个栏间距 */
  const [step, setStep] = useState(0)
  const [tocOpen, setTocOpen] = useState(true)
  const [leaving, setLeaving] = useState(false)
  /** 入场动画只在刚打开的头 0.8 秒生效：之后翻页 / 换章重挂的元素不该再播一遍 */
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setEntered(true), 800)
    return () => window.clearTimeout(t)
  }, [])
  const viewRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const leaveRef = useRef(false)
  /**
   * 「要回到的那一屏」。页数得等 measure 量完才知道，直接 setPage 会被
   * `Math.min(p, total - 1)` 夹掉，所以先存着，量完再兑现。
   */
  const wantPage = useRef<number | null>(null)
  const restored = useRef(false)
  /** 刚恢复过来的那一次，别把页号复位成 0 */
  const skipReset = useRef(false)

  const chapter = chapters[Math.min(ci, chapters.length - 1)]

  /**
   * 这一章要显示的内容。
   *
   * 普通文档用解析好的；超大文档只把**当前这一章**取回来再解析 ——
   * 一章中位几千字，不到 1ms。全文一个字都不搬。
   */
  const [heavyBlocks, setHeavyBlocks] = useState<JSONContent[]>([])
  const [loadingBlocks, setLoadingBlocks] = useState(false)
  /** 这一章的**原始 Markdown** —— 「摘出来改」直接拿它，不用再反向转一遍 */
  const [heavyRaw, setHeavyRaw] = useState('')

  useEffect(() => {
    if (!heavy || !outline) return
    const seg = outline[Math.min(ci, outline.length - 1)]
    if (!seg) return
    let alive = true
    setLoadingBlocks(true)
    /*
     * 换章先清掉上一章的原文。
     * 不清的话，这一章还在路上时点「摘出来改」，摘出来的是**上一章**
     * —— 主人会拿着一篇标题对不上的文档改半天。
     */
    setHeavyRaw('')
    void storage
      .readSlice?.(docId, seg.from, seg.to)
      .then((raw) => {
        if (!alive) return
        // 扒来的小说是单换行分段，Markdown 不认 —— 不补就是一个巨型段落
        setHeavyRaw(raw ?? '')
        // heavyRaw 留原文（摘出来改要拿它去对原书）；显示用的才过净化
        setHeavyBlocks(parseDocument(softWrapToParagraphs(zhFn ? zhFn(purifyText(raw ?? '', purify)) : purifyText(raw ?? '', purify))).doc.content ?? [])
      })
      .catch(() => {
        if (alive) setHeavyBlocks([])
      })
      .finally(() => {
        if (alive) setLoadingBlocks(false)
      })
    return () => {
      alive = false
    }
  }, [heavy, outline, docId, ci, purify, zhFn])

  const blocks = heavy ? heavyBlocks : (chapter?.blocks ?? [])
  /** 当前这一章在原文件里的**字节区间** —— 摘出去改、合并回来，全靠它定位 */
  const segRange = heavy && outline ? outline[Math.min(ci, outline.length - 1)] : null

  /* ---------------- 批注 ---------------- */

  const text = useMemo(() => flatText(blocks), [blocks])
  /** 阅读自己的配色与排版（独立于编辑器）；放这么靠前是因为分页要认它 */
  const [rstyle, setRstyle, bookCtl] = useReaderStyle(docId)
  /* 夜间自动切换：只改「显示用」的主题，存下来的配色选择不动 */
  const [night, setNightCfg] = useState<NightCfg>(loadNight)
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => {
    if (!night.on) return
    setClock(new Date())
    const id = window.setInterval(() => setClock(new Date()), 30_000)
    return () => window.clearInterval(id)
  }, [night.on])
  const shownTheme = effectiveTheme<ReaderTheme>(rstyle.theme, night, clock, 'dark')
  /** 竖排：版面从右往左排，所以位移符号、翻页方向、点按左右都得反过来 */
  const vert = rstyle.vertical
  const sgn = vert ? -1 : 1
  const styleOpenRef = useRef(false)
  const onStyleOpen = useCallback((o: boolean) => {
    styleOpenRef.current = o
  }, [])
  /** 每个顶层块的起始下标 —— 少了这个，第二块之后的批注全都切不准 */
  const offsets = useMemo(() => blockOffsets(blocks), [blocks])
  const marks = useMemo<Mark[]>(
    () =>
      comments.flatMap((c) => {
        const at = findIn(text, c.quote)
        return at ? [{ id: c.id, note: c.note, resolved: c.resolved, color: c.color, ...at }] : []
      }),
    [comments, text],
  )

  const [sel, setSel] = useState<{ quote: string; x: number; y: number; flip: boolean } | null>(null)
  const [notesOpen, setNotesOpen] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)

  /**
   * 选中一段 → 记下引文和浮条该浮在哪儿。
   *
   * 位置算法跟编辑器里的 AiSelectionBar 一模一样（选区中心、上边留 8px、
   * 贴顶就翻到下面），这样同一条浮条在两个界面里落点一致。
   */
  const pickSelection = useCallback(() => {
    const box = viewRef.current
    const s = window.getSelection()
    if (!box || !s || !s.rangeCount || s.isCollapsed) {
      setSel(null)
      return
    }
    const range = s.getRangeAt(0)
    if (!box.contains(range.commonAncestorContainer)) {
      setSel(null)
      return
    }
    const quote = s.toString().trim()
    if (!quote) {
      setSel(null)
      return
    }
    const r = range.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    const topY = r.top - b.top
    const flip = topY < 64
    setSel({
      quote: quote.slice(0, MAX_QUOTE),
      x: Math.min(Math.max(r.left + r.width / 2 - b.left, 96), Math.max(96, b.width - 96)),
      y: flip ? r.bottom - b.top : topY,
      flip,
    })
  }, [])

  /**
   * 触屏 / 手写笔 / 键盘（Shift+方向键）选字：这些方式根本不会触发 mouseup，
   * 光听 onMouseUp 的话批注条永远弹不出来。所以再听一份 selectionchange：
   *   · 鼠标按着时不管（拖选过程中会连发，等 mouseup 那条路径统一收尾）
   *   · 防抖 300ms：触屏拖选择柄时事件连发，等手停下再弹
   *   · 只负责「出现」不负责「收起」：打开批注面板、点工具条这类操作会让选区
   *     短暂失焦，要是这里也清，工具条会在点下去的瞬间消失
   */
  useEffect(() => {
    let timer: number | undefined
    let mouseDown = false
    const down = (e: MouseEvent) => {
      if (e.button === 0) mouseDown = true
    }
    const up = () => {
      mouseDown = false
    }
    const onChange = () => {
      if (mouseDown) return
      const box = viewRef.current
      const s = window.getSelection()
      if (!box || !s || !s.rangeCount || s.isCollapsed) return
      if (!box.contains(s.getRangeAt(0).commonAncestorContainer)) return
      window.clearTimeout(timer)
      timer = window.setTimeout(pickSelection, 300)
    }
    document.addEventListener('selectionchange', onChange)
    window.addEventListener('mousedown', down, true)
    window.addEventListener('mouseup', up, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', onChange)
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('mouseup', up, true)
    }
  }, [pickSelection])

  /** 荧光笔颜色：选中后点色点直接高亮；「加批注」也用这个颜色，并记住下次接着用 */
  const [pen, setPen] = useSetting<HiColor>('readerPen', 'yellow')
  const quickHighlight = useCallback(
    (color: HiColor) => {
      if (!sel) return
      setPen(color)
      onSaveComment({
        id: newCommentId(),
        quote: sel.quote,
        note: '',
        created: Date.now(),
        resolved: false,
        color,
      })
      setSel(null)
      window.getSelection()?.removeAllRanges()
    },
    [sel, onSaveComment, setPen],
  )

  const startNote = useCallback(() => {
    if (!sel) return
    setDraft(sel.quote)
    setNotesOpen(true)
    setSel(null)
    window.getSelection()?.removeAllRanges()
  }, [sel])

  /** 点正文里的底纹 → 开抽屉并滚到那一条 */
  const pickMark = useCallback((id: string) => {
    setFocusId(id)
    setNotesOpen(true)
  }, [])

  /**
   * 量一次：一屏有多少栏、一共多少屏。
   *
   * **步进不是容器宽**。多栏布局里，容器宽 1036 装下的是
   * 「[栏1 492][间距 52][栏2 492]」，而下一屏要从**栏3** 开始 ——
   * 那得再跨过一个间距，所以真实步进是 1036 + 52 = 1088。
   * 拿容器宽当步进的话每页少挪一个 gap，翻几页就肉眼可见地偏出去
   * （这坑实装机上踩过一次）。
   */
  const measure = useCallback(() => {
    const track = trackRef.current
    if (!track) return
    let w: number
    let gap = 0
    if (vert) {
      // 竖排：一页 = 整数列。把轨道宽度削成列厚的整数倍，翻页才不会把一列劈成两半
      const view = viewRef.current
      if (!view) return
      const cs = getComputedStyle(view)
      const avail = view.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)
      const pitch = pitchOf(rstyle)
      w = Math.max(pitch, Math.floor(avail / pitch) * pitch)
      track.style.width = `${w}px`
      // 只露出轨道本身那一格宽：把内边距和取整剩下的零头都裁掉，相邻页的边缘才不会探进来
      view.style.clipPath = `inset(0 ${(view.clientWidth - w) / 2}px)`
    } else {
      track.style.width = ''
      if (viewRef.current) viewRef.current.style.clipPath = ''
      w = track.clientWidth
      gap = parseFloat(getComputedStyle(track).columnGap) || 0
    }
    if (!w) return
    const s = w + gap
    setStep(s)
    const total = Math.max(1, Math.ceil((track.scrollWidth + gap - (vert ? 1 : 0)) / s))
    setPages(total)
    // 有「要回到的那一屏」就先兑现，否则只是把当前页夹进新范围
    const want = wantPage.current
    if (want !== null) {
      wantPage.current = null
      setPage(Math.max(0, Math.min(want, total - 1)))
    } else {
      setPage((p) => Math.min(p, total - 1))
    }
  }, [vert, rstyle.size, rstyle.leading])

  /*
   * 换章、窗口缩放、字体变化都要重新量 —— 栏宽一变，页数就变了。
   *
   * ⚠️ 依赖里必须带上 blockCount：超大文档的正文是**异步**取回来的
   * （先挂空壳、正文随后到），只认 ci 的话第一次打开量的是一具空壳 ——
   * 页数锁死在「1 / 1」，这一章后面几万字压根翻不到（实装机上踩过）。
   * 用 length 而不是 blocks 本身：非重载分支的 `?? []` 每次渲染都是新数组，
   * 直接把 blocks 放进依赖会转成死循环。
   */
  const blockCount = blocks.length
  const sig = layoutSig(rstyle)
  useEffect(() => {
    measure()
    // 落定后再补一次：content-visibility 的占位尺寸要等一帧才准
    const t = window.setTimeout(measure, 160)
    const view = viewRef.current
    let ro: ResizeObserver | null = null
    if (view && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure)
      ro.observe(view)
    }
    return () => {
      window.clearTimeout(t)
      ro?.disconnect()
    }
  }, [measure, ci, blockCount, sig])

  /*
   * 换章回到第一屏。
   * 「刚恢复过来」的那一次必须让路 —— measure 已经把页号兑现了，
   * 这里再抹一次就白恢复了（实装机上踩过：章回去了，屏还停在第 1 屏）。
   * 守卫不能用 wantPage：measure 兑现时会把它清成 null，那时它已经分不清
   * 「本来就没有」和「刚用完」了。
   */
  useEffect(() => {
    if (skipReset.current) {
      skipReset.current = false
      return
    }
    setPage(0)
  }, [ci])

  /**
   * 上次读到哪儿。
   *
   * 章按**标题**找，不按序号 —— 中间插一章、或者识别结果变了一点，
   * 序号就全错位了，照着序号跳会跳到八竿子打不着的地方。
   * 标题对不上就退回「第几屏」，再对不上就当没这回事。
   */
  useEffect(() => {
    if (restored.current) return
    restored.current = true

    const jump = (position: DocPos) => {
      const idx = position.chapter ? chapters.findIndex((c) => c.title === position.chapter) : -1
      const want = position.page ?? 0
      if (idx > 0) {
        wantPage.current = want
        skipReset.current = true
        setCi(idx)
      } else {
        // 第一章不触发 setCi effect；等 measure 兑现页号。
        wantPage.current = want
        measure()
      }
    }

    const local = readPos(docId)
    const pending = readPendingRemotePos(docId)
    if (pending && !local) {
      // 本机还没有位置，远端位置是唯一进度，恢复原有的「询问后跳转」体验。
      setPosRaw(docId, pending)
      clearPendingRemotePos(docId)
    } else if (pending && local && aheadBy(local, pending, chapters.map((c) => c.title))) {
      toast.ask('另一台设备读得更远', posLabel(pending), [
        { label: '跳到远端位置', primary: true, run: () => {
          setPosRaw(docId, pending)
          clearPendingRemotePos(docId)
          jump(pending)
        } },
        { label: '保留本机位置', run: () => {
          clearPendingRemotePos(docId)
          writePos(docId, { chapter: local.chapter, page: local.page, scroll: local.scroll, ratio: local.ratio, anchor: local.anchor })
          jump(local)
        } },
      ])
      return
    } else if (pending) {
      // 远端时间戳虽新，但章节/页码并不更靠后；保留本机进度。
      clearPendingRemotePos(docId)
    }

    const p = readPos(docId)
    if (!p) return
    const idx = p.chapter ? chapters.findIndex((c) => c.title === p.chapter) : -1
    const want = p.page ?? 0
    if (idx <= 0 && want === 0) return
    welcomeBack.show({ docId, pos: p, resume: () => jump(p) })
    return () => welcomeBack.dismiss(docId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 翻页 / 换章都记一笔。localStorage 写入很便宜，不用节流
  useEffect(() => {
    // 还在等「回到某一屏」兑现的时候别写 —— 那会儿 page 还是 0，
    // 写下去就把刚要恢复的位置冲掉了
    if (!restored.current || wantPage.current !== null) return
    writePos(docId, {
      chapter: slicing ? chapter.title : undefined,
      page,
    })
  }, [docId, slicing, chapter, page])

  /**
   * 翻页动画（淡入 / 翻页两种）：位移仍是瞬时的，动画叠在上面。
   * 用「摘掉 class → 强制回流 → 再加上」让同一个动画能连着播；
   * 方向存在 data-dir 上，翻页动画据此决定书页往哪边落。
   * 滑动模式走原来的 transform 过渡，不经过这里。
   */
  const prevPageRef = useRef(0)
  useEffect(() => {
    const el = trackRef.current
    const prev = prevPageRef.current
    prevPageRef.current = page
    if (!el || prev === page || (rstyle.turn !== 'fade' && rstyle.turn !== 'flip')) return
    el.dataset.dir = page > prev ? 'next' : 'prev'
    el.classList.remove('turning')
    void el.offsetWidth
    el.classList.add('turning')
  }, [page, rstyle.turn])

  const go = useCallback(
    (delta: number) => {
      setPage((p) => {
        const next = p + delta
        if (next >= 0 && next < pages) return next
        // 翻过头就换章，接着读不用自己找按钮
        if (next >= pages && ci + 1 < chapters.length) {
          setCi(ci + 1)
          return 0
        }
        if (next < 0 && ci > 0) {
          // 往回翻进上一章，落在它的最后一屏（接着刚才的地方），而不是第 1 屏
          wantPage.current = Number.MAX_SAFE_INTEGER
          skipReset.current = true
          setCi(ci - 1)
          return 0
        }
        return p
      })
    },
    [pages, ci, chapters.length],
  )

  /* ---------- 阅读外观 / 沉浸 / 进度 ---------- */
  const [immersive, setImmersive] = useState(false)
  /* 前情提要 / 关系图的入口收进了「⋯」菜单，开合由这里管 */
  const recapState = useState(false)
  const graphState = useState(false)
  /* 沉浸时连窗口的标题栏、侧栏、状态栏一起收起（样式在 styles/38-novel-*.css），退出或关闭阅读时还原 */
  useEffect(() => {
    document.documentElement.classList.toggle('novel-immersive', immersive)
    return () => document.documentElement.classList.remove('novel-immersive')
  }, [immersive])
  /* 跳转前记下原位置，角落给一个「回到刚才」浮条（搜索 / 目录 / 进度条 / 书签）。
     翻一两页、读下一章这类正常阅读不算跳转，不打扰。 */
  /*
   * 返回栈：最多 5 级，连续相同位置去重（pushSpot 里处理）。
   * 「回到刚才」每点一次弹一级，浮条上显示还剩几级 —— 一次误跳能连续退回去。
   */
  const [backStack, setBackStack] = useState<{ ci: number; page: number }[]>([])
  const back = backStack[backStack.length - 1] ?? null
  const rememberSpot = useCallback(
    (toCi: number, toPage = 0, force = false) => {
      const from = { ci, page }
      if (force || isBigJump(from, { ci: toCi, page: toPage })) setBackStack((stack) => pushSpot(stack, from, 5))
    },
    [ci, page],
  )
  useEffect(() => {
    if (!backStack.length) return
    const id = window.setTimeout(() => setBackStack([]), 20_000)
    return () => window.clearTimeout(id)
  }, [backStack])
  const goBack = useCallback(() => {
    const popped = popSpot(backStack)
    if (!popped.spot) return
    const target = popped.spot
    setBackStack(popped.stack)
    if (target.ci !== ci) {
      wantPage.current = target.page
      skipReset.current = true
      setCi(target.ci)
    } else setPage(Math.max(0, Math.min(target.page, pages - 1)))
  }, [backStack, ci, pages])
  /** 拖章节滑块时先只显示目标章名，松手才真正跳 */
  const [scrub, setScrub] = useState<number | null>(null)
  const commitScrub = useCallback(() => {
    setScrub((to) => {
      if (to !== null && to !== ci) {
        rememberSpot(to)
        setCi(to)
      }
      return null
    })
  }, [ci, rememberSpot])
  const nCh = chapters.length
  const bookPct = Math.min(
    100,
    Math.round((((slicing ? ci : 0) + (page + 1) / Math.max(1, pages)) / (slicing ? Math.max(1, nCh) : 1)) * 100),
  )
  /**
   * 剩余时间：速度是自己读出来的（每翻一页更新一次滑动平均），不是写死的 500 字/分。
   * 各章字数：普通文档用真实文字；超大文档只有字节区间，按中文 3 字节/字估个大概。
   */
  const [cpm, setCpm] = useState(loadCpm)
  const chapterChars = useMemo(() => {
    const base =
      heavy && outline
        ? outline.map((o) => Math.round((o.to - o.from) / 3))
        : chapters.map((c) => flatText(c.blocks).length)
    const at = slicing ? ci : 0
    if (text.length > 0 && at < base.length) base[at] = text.length // 当前章用真实字数
    return base
  }, [heavy, outline, chapters, slicing, ci, text])
  const chapterEtaLabels = hasStoredCpm()
    ? chapterChars.map((chars) => (chars > 0 ? `约 ${fmtEta(minutesFor(chars, cpm))}` : ''))
    : undefined
  const [charsLeftCh, charsLeftBook] = remaining(chapterChars, slicing ? ci : 0, page / Math.max(1, pages))
  const minsLeftCh = minutesFor(charsLeftCh, cpm)
  const minsLeftBook = minutesFor(charsLeftBook, cpm)

  /* ---------- 书签 ---------- */
  /* ---------------- 全书搜索 ---------------- */
  const [searchOpen, setSearchOpen] = useState(false)
  const searchTitles = useMemo(() => chapters.map((c) => c.title), [chapters])
  /** 取第 ci 章的拍平文字 —— 超大文档走和显示同一条解析管线，下标才对得上页面 */
  const loadChapterText = useCallback(
    async (i: number): Promise<string> => {
      if (heavy && outline) {
        const seg = outline[Math.min(i, outline.length - 1)]
        if (!seg) return ''
        const raw = (await storage.readSlice?.(docId, seg.from, seg.to)) ?? ''
        return flatText(parseDocument(softWrapToParagraphs(zhFn ? zhFn(purifyText(raw, purify)) : purifyText(raw, purify))).doc.content ?? [])
      }
      return flatText(chapters[i]?.blocks ?? [])
    },
    [heavy, outline, docId, chapters, purify, zhFn],
  )
  /** 规则预览要的原文：超大文档整篇原文，普通文档每个顶层块的文字 */
  const loadRuleSource = useCallback(async (): Promise<RuleSource> => {
    if (heavy && storage.raw) return { kind: 'raw', text: await storage.raw(docId) }
    return { kind: 'blocks', texts: (doc?.content ?? []).map((b) => flatText([b])) }
  }, [heavy, docId, doc])
  const pendingHit = useRef<{ ci: number; from: number; to: number } | null>(null)
  const clearHitMark = useCallback(() => {
    try {
      ;(CSS as unknown as { highlights?: { delete(k: string): void } }).highlights?.delete('book-hit')
    } catch {
      /* 老 WebView 没有 Highlight API：只是少了底色，跳转照常 */
    }
  }, [])
  /** 把待跳转的命中落到页面上：算出它在第几屏，并（支持的话）涂上底色 */
  const settleHit = useCallback((): boolean => {
    const h = pendingHit.current
    const track = trackRef.current
    if (!h || !track || !step) return false
    const { block, local } = locateBlock(offsets, h.from)
    const el = track.children[block] as HTMLElement | undefined
    if (!el) return false
    const len = h.to - h.from
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let acc = 0
    let started = false
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      const l = n.data.length
      if (!started && acc + l > local) {
        range.setStart(n, local - acc)
        started = true
      }
      if (started && acc + l >= local + len) {
        range.setEnd(n, local + len - acc)
        break
      }
      acc += l
    }
    if (!started) return false
    const rr = range.getClientRects()[0] ?? range.getBoundingClientRect()
    const tr = track.getBoundingClientRect()
    const at = vert ? tr.right - rr.right : rr.left - tr.left
    setPage(Math.max(0, Math.min(pages - 1, Math.floor(at / step))))
    try {
      const W = window as unknown as { Highlight?: new (r: Range) => unknown }
      const hl = (CSS as unknown as { highlights?: { set(k: string, v: unknown): void } }).highlights
      if (W.Highlight && hl) hl.set('book-hit', new W.Highlight(range))
    } catch {
      /* 同上 */
    }
    pendingHit.current = null
    return true
  }, [offsets, step, pages, vert])
  const goHit = useCallback(
    (hitCi: number, from: number, to: number) => {
      pendingHit.current = { ci: hitCi, from, to }
      rememberSpot(hitCi, 0, true)
      if (slicing && hitCi !== ci) {
        skipReset.current = true
        setCi(hitCi)
      } else {
        requestAnimationFrame(() => void settleHit())
      }
    },
    [slicing, ci, settleHit, rememberSpot],
  )
  // 换章后、内容和页数都就绪了再落位；没就绪就等下一次依赖变化
  useEffect(() => {
    const h = pendingHit.current
    if (!h || h.ci !== ci || loadingBlocks) return
    const id = requestAnimationFrame(() => requestAnimationFrame(() => void settleHit()))
    return () => cancelAnimationFrame(id)
  }, [ci, blocks, pages, step, loadingBlocks, settleHit])
  useEffect(() => () => clearHitMark(), [clearHitMark])

  const {
    bms,
    marked,
    shown: shownBms,
    catStat,
    open: bmOpen,
    setOpen: setBmOpen,
    filter: bmFilter,
    setFilter: setBmFilter,
    flip: flipBookmark,
    cycleCat,
    go: goBookmark,
    drop: dropBookmark,
  } = useBookmarks({
    docId,
    slicing,
    chapterTitle: chapter?.title,
    page,
    chapters,
    ci,
    pages,
    setCi: (n: number) => {
      rememberSpot(n)
      setCi(n)
    },
    setPage,
    wantPage,
    skipReset,
  })

  /* ---------- 自动翻页：关 → 慢 → 中 → 快 ---------- */
  const AUTO_STEPS = [0, 20, 12, 6] as const
  const [autoIdx, setAutoIdx] = useState(0)
  const autoSec = AUTO_STEPS[autoIdx]
  const atEnd = page + 1 >= pages && (!slicing || ci + 1 >= chapters.length)

  /* ---------- 阅读统计：真实阅读时间 + 读完标记 ---------- */
  // 自动翻页开着时人不动也在读，别当成挂机
  const ttsPlayingRef = useRef(false)
  useReadingTracker(docId, title, () => autoSec > 0 || ttsPlayingRef.current)

  useEffect(() => {
    const t = chapters[ci]?.title
    if (!slicing || !t || loadingBlocks || pages < 1 || page < pages - 1 || readSet.has(t)) return
    // 停满 1 秒才算：换章的第一帧还带着上一章的页码，不延迟会把刚点开的新章误标成已读
    const id = window.setTimeout(() => {
      const next = new Set(readSet)
      next.add(t)
      setReadSet(next)
      saveRead(docId, next)
    }, 1000)
    return () => window.clearTimeout(id)
  }, [page, pages, ci, slicing, loadingBlocks, chapters, readSet, docId])

  /* 学自己的阅读速度：手动翻到下一页时，用「上一页字数 ÷ 停留时间」更新；自动翻页 / 朗读时不学 */
  const turnAt = useRef({ t: Date.now(), ci, page })
  useEffect(() => {
    const prev = turnAt.current
    const now = Date.now()
    if (prev.ci === ci && page === prev.page + 1 && pages > 1 && text.length > 0 && !autoSec && !ttsPlayingRef.current) {
      setCpm((c) => {
        const n = updateCpm(c, text.length / pages, now - prev.t)
        if (n !== c) saveCpm(n)
        return n
      })
    }
    turnAt.current = { t: now, ci, page }
    // 只在翻页 / 换章时触发；text/pages 取当时的值即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, ci])
  useEffect(() => {
    // 单屏的短文一打开就在「末页」，不算读完；至少翻过一屏或换过章才算
    if (atEnd && (page > 0 || ci > 0)) recordFinished(docId, title)
  }, [atEnd, page, ci, docId, title])
  useEffect(() => {
    if (!autoSec) return
    // 在选字、写批注、开着书签单时不翻，免得人正读着页面被抽走
    if (sel || draft !== null || bmOpen) return
    if (atEnd) {
      setAutoIdx(0)
      toast.info('读完了', '自动翻页已停')
      return
    }
    const t = window.setInterval(() => go(1), autoSec * 1000)
    return () => window.clearInterval(t)
  }, [autoSec, sel, draft, bmOpen, atEnd, go])

  /* ---------- 分区点按：点左边缘上一页，点右边缘下一页 ---------- */
  const onPagesClick = useCallback(
    (e: { target: EventTarget; currentTarget: HTMLElement; clientX: number }) => {
      // 选字、点批注标记、点链接/按钮都不算翻页
      const target = e.target as HTMLElement
      if (target.closest('a, button, input, textarea, [data-comment], .ai-sel')) return
      const s = window.getSelection()
      if (s && !s.isCollapsed) return
      const box = e.currentTarget.getBoundingClientRect()
      const x = (e.clientX - box.left) / box.width
      // 刚拖完手指抬起来也会补一个 click，别把它当成点按
      if (performance.now() - dragEndAt.current < 60) return
      const act = tapAction(vert ? 1 - x : x, rstyle.tap)
      if (act === 'prev') go(-1)
      else if (act === 'next') go(1)
      else setImmersive((v) => !v)
    },
    [go, rstyle.tap, vert],
  )

  /* ---------- 手势：触摸 / 手写笔拖动翻页（跟手），滚轮和触控板横扫翻页 ---------- */
  const dragEndAt = useRef(0)
  const drag = useRef<{ id: number; x0: number; y0: number; t0: number; on: boolean; dx: number } | null>(null)
  /** 往 dir 方向还有没有页可翻（本章内，或者还有相邻的章） */
  const canGo = useCallback(
    (dir: 1 | -1) => {
      const next = page + dir
      if (next >= 0 && next < pages) return true
      return dir > 0 ? slicing && ci + 1 < chapters.length : slicing && ci > 0
    },
    [page, pages, slicing, ci, chapters.length],
  )
  const onPointerDown = useCallback((e: { pointerType: string; pointerId: number; clientX: number; clientY: number; target: EventTarget }) => {
    // 鼠标的拖动留给选字（批注就靠它），只有手指和手写笔拖着翻页
    if (e.pointerType === 'mouse') return
    if ((e.target as HTMLElement).closest('a, button, input, textarea, [data-comment], .ai-sel')) return
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), on: false, dx: 0 }
  }, [])
  const onPointerMove = useCallback(
    (e: { pointerId: number; clientX: number; clientY: number; currentTarget: HTMLElement }) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      // 竖排时「往前翻」是向右拖，统一成「负 = 往前」，下面的算式横竖排通用
      const dx = (e.clientX - d.x0) * sgn
      const dy = e.clientY - d.y0
      if (!d.on) {
        // 横向位移明显大于纵向，才算「要翻页」；否则是想选字或滚动，别抢
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return
        d.on = true
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          /* 个别环境不支持，拖动照样能用 */
        }
      }
      d.dx = dx
      const track = trackRef.current
      if (!track || rstyle.turn !== 'slide') return
      // 到头了还往外拖：加阻尼，像拉橡皮筋
      const blocked = (dx > 0 && !canGo(-1)) || (dx < 0 && !canGo(1))
      track.style.transition = 'none'
      track.style.transform = `translateX(${sgn * (-page * step + (blocked ? dx * 0.3 : dx))}px)`
    },
    [rstyle.turn, canGo, page, step, sgn],
  )
  const onPointerEnd = useCallback(
    (e: { pointerId: number }) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      drag.current = null
      if (!d.on) return
      dragEndAt.current = performance.now()
      const track = trackRef.current
      const dt = Math.max(1, performance.now() - d.t0)
      // 拖过页宽的 18%，或者甩得够快（>0.5px/ms），就翻
      const commit = Math.abs(d.dx) > step * 0.18 || Math.abs(d.dx / dt) > 0.5
      const dir = d.dx < 0 ? 1 : -1
      if (track) track.style.transition = ''
      if (commit && canGo(dir)) {
        // 不手动回位：go() 之后 React 会写入新的 translateX，从当前拖到的位置接着滑过去
        go(dir)
      } else if (track) {
        // 没拖够 / 到头了：弹回原位
        track.style.transform = `translateX(${sgn * -page * step}px)`
      }
    },
    [step, canGo, go, page, sgn],
  )
  const wheelAcc = useRef({ sum: 0, last: 0, lock: 0 })
  const onWheel = useCallback(
    (e: { deltaX: number; deltaY: number; target: EventTarget }) => {
      if ((e.target as HTMLElement).closest('textarea, input')) return
      const w = wheelAcc.current
      const now = performance.now()
      // 一次惯性滚动会连发几十个 wheel 事件；翻完一页后锁 450ms，否则一滑翻十页
      if (now < w.lock) return
      if (now - w.last > 200) w.sum = 0
      w.last = now
      w.sum += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (Math.abs(w.sum) >= 60) {
        go(w.sum > 0 ? 1 : -1)
        w.sum = 0
        w.lock = now + 450
      }
    },
    [go],
  )

  /** 关的时候先让出场动画播完再卸 —— 直接 onClose 是一帧硬切 */
  const close = useCallback(() => {
    if (leaveRef.current) return
    leaveRef.current = true
    setLeaving(true)
    window.setTimeout(onClose, 200)
  }, [onClose])

  /** 跳到某条批注所在的那一屏 */
  const jumpTo = useCallback(
    (id: string) => {
      const track = trackRef.current
      const el = track?.querySelector<HTMLElement>(`[data-comment="${id}"]`)
      if (!el) {
        toast.info('该批注不在本章', '引文可能已改动，或它位于其他章节')
        return
      }
      if (!track || !step) return
      // track 已经被平移过了，两者相减得到的是**内容坐标**，与当前页无关
      const er = el.getBoundingClientRect()
      const tr = track.getBoundingClientRect()
      const at = vert ? tr.right - er.right : er.left - tr.left
      setPage(Math.max(0, Math.min(pages - 1, Math.floor(at / step))))
    },
    [step, pages, vert],
  )

  /** 朗读：念到哪段就翻到哪段 */
  const tts = useReadAloud({
    chapterKey: ci,
    getBlocks: () => Array.from(trackRef.current?.children ?? []) as HTMLElement[],
    startIndex: (els) => {
      const tr = trackRef.current?.getBoundingClientRect()
      if (!tr || !step) return 0
      const from = page * step - 2
      const i = els.findIndex((el) => {
        const er = el.getBoundingClientRect()
        return (vert ? tr.right - er.right : er.left - tr.left) >= from
      })
      return i < 0 ? Math.max(0, els.length - 1) : i
    },
    reveal: (el) => {
      const tr = trackRef.current?.getBoundingClientRect()
      if (!tr || !step) return
      const er = el.getBoundingClientRect()
      const at = vert ? tr.right - er.right : er.left - tr.left
      setPage(Math.max(0, Math.min(pages - 1, Math.floor(at / step))))
    },
    nextChapter: () => {
      if (!slicing || ci >= chapters.length - 1) return false
      setCi(ci + 1)
      return true
    },
  })

  ttsPlayingRef.current = tts.playing

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 外观面板自己会收（它在同一个 Esc 里先于关闭阅读视图处理），这里让路
      if (e.key === 'Escape' && styleOpenRef.current) return
      // 人物关系图开着：按键（尤其 Esc）归它，别在后面翻页 / 把阅读视图关掉
      if (document.querySelector('.rg[role="dialog"]')) return
      // 键位面板开着：按键归它（改绑时要把按下的键录下来），Esc 只关面板
      if (keysOpen) {
        if (e.key === 'Escape') {
          e.preventDefault()
          setKeysOpen(false)
        }
        return
      }
      // Ctrl/⌘+F：全书搜索（不然会落到浏览器自己的查找上，而它只认当前这一屏的 DOM）
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        e.stopImmediatePropagation() // 编辑器那边的查找条也监听 Ctrl+F，别让它同时弹出来
        setSearchOpen(true)
        return
      }
      if (e.key === 'Escape' && searchOpen) {
        e.preventDefault()
        setSearchOpen(false)
        clearHitMark()
        return
      }
      if (e.key === 'Escape' && bmOpen) {
        e.preventDefault()
        setBmOpen(false)
        return
      }
      if (e.key === 'Escape' && immersive) {
        e.preventDefault()
        setImmersive(false)
        return
      }
      // 抽屉开着的时候，Esc 先收抽屉
      if (e.key === 'Escape' && notesOpen) {
        e.preventDefault()
        setNotesOpen(false)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
        return
      }
      // 焦点在滑块 / 下拉 / 输入框 / 批注输入里时，按键归它们自己用 ——
      // 不然在搜索框或批注框里打一个 f、一个空格，都会被当成「沉浸」「翻页」吃掉
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      const id = keyId(e)
      const act = id ? resolveKey(readKeys, id, vert) : null
      if (!act) return
      e.preventDefault()
      if (act === 'immersive') setImmersive((v) => !v)
      else if (act === 'next') go(1)
      else if (act === 'prev') go(-1)
      else if (act === 'nextCh') {
        if (slicing && ci + 1 < chapters.length) setCi(ci + 1)
      } else if (act === 'prevCh') {
        if (slicing && ci > 0) setCi(ci - 1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [go, close, ci, chapters.length, slicing, notesOpen, bmOpen, immersive, vert, searchOpen, clearHitMark, readKeys, keysOpen])

  const rbg = useReaderBg()
  // 背景偏亮 → 深色字，偏暗 → 浅色字（「文字颜色」手动选了就按手动的）
  const rbgText = rbg.active ? (bgTone(rbg.cfg) === 'dark' ? 'light' : 'dark') : undefined

  /* 不常用的工具收进「⋯」：顶栏只留翻页、外观、搜索、书签、批注这些天天用的 */
  const moreItems: MenuItem[] = [
    {
      key: 'recap',
      icon: '✨',
      label: '前情提要',
      hint: '只用读过的章节',
      onSelect: () => recapState[1](true),
    },
    {
      key: 'graph',
      icon: '👥',
      label: '人物关系图',
      hint: '不剧透',
      onSelect: () => graphState[1](true),
    },
    {
      key: 'purify',
      icon: '净',
      divider: true,
      label: '净化规则',
      hint: purify.length ? `${purify.length} 条生效` : '去广告 / 水印',
      on: purify.length > 0,
      onSelect: () => setPurifyOpen(true),
    },
    {
      key: 'zh',
      icon: '繁',
      label: '简繁转换',
      hint: ZH_LABEL[zhMode],
      on: zhMode !== 'off',
      onSelect: () => {
        const m = nextZhMode(zhMode)
        setZhMode(m)
        saveZhMode(m)
      },
    },
    {
      key: 'auto',
      icon: '▶',
      label: '自动翻页',
      hint: autoSec ? `每 ${autoSec} 秒` : '关',
      on: Boolean(autoSec),
      onSelect: () => setAutoIdx((i) => (i + 1) % AUTO_STEPS.length),
    },
    { key: 'keys', icon: '⌘', label: '翻页键位', onSelect: () => setKeysOpen(true) },
    {
      key: 'rule',
      icon: '章',
      label: '章节规则',
      hint: rule ? '已自定义' : '认错章时用',
      on: Boolean(rule),
      onSelect: () => setRuleOpen(true),
    },
  ]

  /* 鼠标移到页面左右边缘时露出「点这里翻页」的提示 —— 直接改 DOM 属性，不走 state，移动鼠标不会重渲染 */
  const onPagesHover = (e: React.MouseEvent<HTMLElement>) => {
    const el = e.currentTarget
    const box = el.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width
    const busy =
      Boolean((e.target as HTMLElement).closest('a, button, input, textarea, [data-comment], .ai-sel')) ||
      window.getSelection()?.isCollapsed === false
    const act = busy ? 'toggle' : tapAction(vert ? 1 - x : x, rstyle.tap)
    const zone = act === 'toggle' ? '' : x < 0.5 ? 'l' : 'r'
    if ((el.dataset.zone ?? '') === zone) return
    if (zone) el.dataset.zone = zone
    else delete el.dataset.zone
  }
  const onPagesLeave = (e: React.MouseEvent<HTMLElement>) => {
    delete e.currentTarget.dataset.zone
  }

  return (
    <div
      className={'reader' + (leaving ? ' leaving' : '') + (entered ? ' entered' : '') + (immersive ? ' immersive' : '')}
      data-rtheme={shownTheme}
      data-rbg={rbg.active ? '' : undefined}
      data-rbg-text={rbgText}
      data-ptex={rstyle.paperTex ? '1' : undefined}
      style={readerVars(rstyle) as React.CSSProperties}
    >
      {rbg.active && (
        <div className="ebg" aria-hidden="true">
          <BackdropLayers cfg={rbg.cfg} imageUrl={rbg.url} />
        </div>
      )}
      {slicing && tocOpen && (
        <Toc
          chapters={chapters}
          hits={tocHits}
          current={ci}
          readSet={readSet}
          readPercent={readPercent(readSet, chapters.map((c) => c.title))}
          etaLabels={chapterEtaLabels}
          query={tocQuery}
          onQuery={setTocQuery}
          onPick={(i) => {
            rememberSpot(i)
            setCi(i)
            setTocQuery('')
          }}
          onJumpUnread={() => {
            const u = firstUnread(readSet, chapters.map((c) => c.title))
            if (u >= 0) {
              rememberSpot(u)
              setCi(u)
            }
          }}
        />
      )}

      <main className="reader-main">
        <header className="reader-bar">
          {slicing && (
            <button
              className="btn ghost icon"
              onClick={() => setTocOpen((v) => !v)}
              title={tocOpen ? '收起目录' : '展开目录'}
            >
              ☰
            </button>
          )}
          {/* 反悔的入口。提示只说「做了什么」，切换收在这一个开关上，不占视线 */}
          {guess.chapters >= 3 && (
            <button
              className="btn ghost"
              onClick={() => {
                setSlicedOn((v) => !v)
                setCi(0)
                setPage(0)
              }}
              title={slicing ? '不按章节，整篇连着读' : '按章节切开，用目录跳章'}
            >
              {slicing ? '整篇读' : '按章节读'}
            </button>
          )}
          {/* 出去的路。阅读视图功能少，别把人关在只读里 */}
          {heavy && onSwitchToEditor && (
            <button
              className="btn ghost"
              onClick={onSwitchToEditor}
              title="进编辑器 —— 标签、导图、AI 都在那边；但这篇很大，会卡"
            >
              去编辑
            </button>
          )}
          {/* 超大文档的编辑入口：把这一章复制成一篇能改的文档，原书一个字不动 */}
          {heavy && onEditChapter && (
            <button
              className="btn ghost"
              disabled={!heavyRaw}
              onClick={() =>
                onEditChapter(`${title} · ${chapter.title}`, heavyRaw, {
                  from: segRange?.from ?? 0,
                  to: segRange?.to ?? 0,
                })
              }
              title="把这一章摘成一篇独立文档来改 —— 原书不动"
            >
              摘出来改
            </button>
          )}
          <span className="reader-now">{chapter.title}</span>
          <span className="reader-gap" />
          <span className="reader-page">
            {page + 1} / {pages}
          </span>
          <GoalRing />
          <ReaderStylePanel
            style={rstyle}
            onChange={setRstyle}
            night={night}
            nightActive={isNight(night, clock)}
            onNight={(c) => {
              setNightCfg(c)
              saveNight(c)
            }}
            book={bookCtl}
            onOpenChange={onStyleOpen}
          />
          <button
            className={'btn ghost icon' + (immersive ? ' on' : '')}
            onClick={() => setImmersive((v) => !v)}
            title="沉浸阅读 · 点页面中间或按 F"
          >
            <Icon name="expand" />
          </button>
          {autoSec ? (
            <button
              className="btn ghost icon reader-auto on"
              onClick={() => setAutoIdx((i) => (i + 1) % AUTO_STEPS.length)}
              title={`自动翻页：每 ${autoSec} 秒 · 点击切换速度，转一圈关闭`}
            >
              <Icon name="pause" />
              <em>{autoSec}s</em>
            </button>
          ) : null}
          <ReadAloudButton ctl={tts} />
          <button
            className={'btn ghost icon' + (searchOpen ? ' on' : '')}
            onClick={() => {
              setSearchOpen((v) => !v)
              if (searchOpen) clearHitMark()
            }}
            title="全书搜索 · Ctrl+F"
            aria-expanded={searchOpen}
          >
            <Icon name="search" />
          </button>
          <Bookmarks
            marked={marked}
            bms={bms}
            shown={shownBms}
            open={bmOpen}
            filter={bmFilter}
            catStat={catStat}
            onFlip={flipBookmark}
            onToggleOpen={() => setBmOpen((v) => !v)}
            onFilter={setBmFilter}
            onCycleCat={cycleCat}
            onGo={goBookmark}
            onDrop={dropBookmark}
          />
          <button
            className={'btn ghost icon' + (notesOpen ? ' on' : '')}
            onClick={() => setNotesOpen((v) => !v)}
            title={comments.length ? `批注 · ${comments.length} 条` : '批注 · 选中文字后加'}
          >
            ❝
          </button>
          <MoreMenu title="阅读工具" items={moreItems} />
          <Recap docId={docId} ci={ci} titles={searchTitles} loadChapterText={loadChapterText} openState={recapState} bare />
          <RelationGraph docId={docId} ci={ci} titles={searchTitles} loadChapterText={loadChapterText} openState={graphState} bare />
          <button className="btn ghost icon" onClick={close} title="退出阅读 · Esc">
            ✕
          </button>
          <i className="reader-progress" aria-hidden="true" style={{ '--p': bookPct / 100 } as React.CSSProperties} />
        </header>

        <div
          className="reader-pages"
          ref={viewRef}
          onMouseUp={pickSelection}
          onMouseMove={onPagesHover}
          onMouseLeave={onPagesLeave}
          onClick={onPagesClick}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onWheel={onWheel}
        >
          {/* 超大文档：这一章还在取的路上 */}
          {heavy && loadingBlocks && !blocks.length && (
            <div className="reader-loading">正在加载本章…</div>
          )}
          {/* 浮条直接用编辑器那一套 .ai-sel：同样的结构、同样的定位、
              同样的出现动画。手感不一致往往就是「另起了一套」造成的。 */}
          {sel && (
            <div
              className={'ai-sel reader-sel' + (sel.flip ? ' flip' : '')}
              style={{ left: `${sel.x}px`, top: `${sel.y}px` }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <div className="ai-sel-row">
                <span className="ai-sel-tag">批注</span>
                <span className="hi-dots" role="group" aria-label="高亮颜色">
                  {HI_COLORS.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      className={'hi-dot' + (pen === h.id ? ' on' : '')}
                      style={{ background: h.hex }}
                      title={`${h.name}色高亮`}
                      onClick={() => quickHighlight(h.id)}
                    />
                  ))}
                </span>
                <span className="ai-sel-sep" />
                <button className="ai-sel-btn" onClick={startNote}>
                  ＋ 加批注
                </button>
                <button
                  className="ai-sel-btn"
                  title="复制成带书名和章节的引用（格式在「Aa」里选）"
                  onClick={() => {
                    const text = formatQuote(sel.quote, { title, chapter: slicing ? chapter?.title : undefined }, loadQuoteFmt())
                    void navigator.clipboard.writeText(text).then(
                      () => toast.success('已复制引用', text.length > 40 ? `${text.slice(0, 40)}…` : text),
                      () => toast.error('复制失败', '浏览器不允许访问剪贴板'),
                    )
                    setSel(null)
                    window.getSelection()?.removeAllRanges()
                  }}
                >
                  引用
                </button>
              </div>
            </div>
          )}

          {/* key 跟着章走：换章时让这一条**重新挂载**，
              位移就回到 0 而不是从上一章的偏移滑回来；进场动画顺带把
              「换了一章」这件事说清楚。翻页不换 ci，所以不会误播。 */}
          <div
            key={ci}
            className={'reader-track' + (heavy ? ' is-heavy' : '')}
            ref={trackRef}
            data-turn={rstyle.turn}
            data-cols={rstyle.cols}
            data-vert={vert ? '' : undefined}
            style={{ transform: `translateX(${sgn * -page * step}px)` }}
          >
            {blocks.map((b, i) => {
              // 首块可能要裁掉属于上一章的那几行
              const cut = i === 0 ? cutLeadingLines(b, chapter.line) : { node: b, skipped: 0 }
              return cut.node ? (
                <Block
                  key={i}
                  node={cut.node}
                  at={(offsets[i] ?? 0) + cut.skipped}
                  marks={marks}
                  onPick={pickMark}
                />
              ) : null
            })}
          </div>
        </div>

        {back && (
          <button className="reader-back" onClick={goBack} title="按跳转历史逐级返回">
            ↩ 回到刚才{slicing ? ` · ${chapters[back.ci]?.title ?? `第 ${back.ci + 1} 章`}` : ''}
            {backStack.length > 1 ? ` · 还剩 ${backStack.length - 1} 级` : ''}
          </button>
        )}

        <footer className="reader-foot">
          <button className="btn ghost" disabled={!slicing || ci === 0} onClick={() => setCi(ci - 1)}>
            上一章
          </button>
          {slicing && nCh > 1 ? (
            <div className="reader-scrub">
              <input
                type="range"
                min={0}
                max={nCh - 1}
                step={1}
                value={scrub ?? ci}
                aria-label="章节"
                onChange={(e) => setScrub(Number(e.target.value))}
                onPointerUp={commitScrub}
                onKeyUp={commitScrub}
                onBlur={commitScrub}
              />
              <span className="reader-scrub-tip">
                {scrub !== null ? chapters[scrub]?.title : `第 ${ci + 1} / ${nCh} 章`}
              </span>
            </div>
          ) : (
            <span className="reader-pos">整篇</span>
          )}
          <button
            className="btn ghost"
            disabled={!slicing || ci + 1 >= chapters.length}
            onClick={() => setCi(ci + 1)}
          >
            下一章
          </button>
          <span className="reader-meta">
            全书 {bookPct}% · 本章约剩 {fmtEta(minsLeftCh)}
            {slicing && nCh > 1 ? ` · 全书约剩 ${fmtEta(minsLeftBook)}` : ''}
          </span>
          <span className="reader-hint">
            {slicing ? '← → 翻页 · 点两侧翻页 · 点中间沉浸 · Esc 退出' : '← → 翻页 · 点中间沉浸 · Esc 退出'}
          </span>
        </footer>
      </main>

      <ReadKeysDialog
        open={keysOpen}
        cfg={readKeys}
        vert={vert}
        onChange={(c) => {
          setReadKeys(c)
          saveReadKeys(c)
        }}
        onClose={() => setKeysOpen(false)}
      />
      <PurifyDialog
        open={purifyOpen}
        docId={docId}
        rules={purifyRules}
        sample={heavy ? heavyRaw : (docProp?.content ?? []).map((b) => flatText([b])).join('\n')}
        onChange={(r) => {
          setPurifyRules(r)
          saveRules(r)
        }}
        onClose={() => setPurifyOpen(false)}
      />
      <ChapterRuleDialog
        open={ruleOpen}
        initial={rule}
        fallbackTitle={title}
        loadSource={loadRuleSource}
        onApply={(r) => {
          saveRule(docId, r)
          setRule(r)
          setCi(0)
          setPage(0)
        }}
        onClose={() => setRuleOpen(false)}
      />

      <BookSearch
        open={searchOpen}
        onClose={() => {
          setSearchOpen(false)
          clearHitMark()
        }}
        docId={docId + (slicing ? ':s' : ':w')}
        titles={searchTitles}
        loadText={loadChapterText}
        onGo={goHit}
      />

      {/* 批注抽屉 —— 和编辑器里点「＋ 批注」出来的是同一个组件 */}
      <CommentsPanel
        open={notesOpen}
        onClose={() => setNotesOpen(false)}
        comments={comments}
        draft={draft}
        onDraftDone={() => setDraft(null)}
        onSave={onSaveComment}
        onDelete={onRemoveComment}
        onJump={(c) => jumpTo(c.id)}
        focusId={focusId}
        color={pen}
        docTitle={title}
        docId={docId}
      />
    </div>
  )
}
