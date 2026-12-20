import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { JSONContent, Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { buildExtensions } from './extensions'
import { formatWhen } from '../core/time'
import { storage } from '../core/storage'
import { toast } from '../ui/toast'
import { welcomeBack } from '../ui/welcomeBack'
import type { Doc } from '../core/types'
import SlashMenu from '../ui/SlashMenu'
import {
  buildSlash,
  detectSlash,
  pushRecent,
  readRecent,
  type SlashItem,
  type SlashView,
} from './slashItems'
import SyntaxHint from '../ui/SyntaxHint'
import { detectSyntax, type SyntaxItem } from './syntaxHints'
import FindBar from '../ui/FindBar'
import WikiMenu from '../ui/WikiMenu'
import { useAiComplete } from './useAiComplete'
import { acceptAi, aiState, clearAi } from './aiComplete'
import AiSelectionBar from '../ui/AiSelectionBar'
import { importAssetFile } from '../core/desktop'
import { isImportable } from '../core/txtToMd'
import { MAX_ANCHOR, readPos, writePos, type DocPos } from '../core/lastPos'
import { createFollowScroller } from '../core/followScroll'

export interface EditorPaneProps {
  doc: Doc
  /** `conflict` = 外部改动还没处理，这时自动保存是停着的 */
  saving: 'idle' | 'saving' | 'saved' | 'conflict'
  focusMode: boolean
  typewriter: boolean
  tags: string[]
  jumpPath: number[] | null
  onTitle: (title: string) => void
  onChange: (content: JSONContent) => void
  onTags: (tags: string[]) => void
  onJumpDone: () => void
  /** 所有文档标题（`[[` 补全用） */
  allDocs: string[]
  onOpenDoc: (title: string) => void
  /** AI 续写开关（默认关，费钱的东西不能默认开） */
  aiEnabled: boolean
  /** 停手多少毫秒之后才请求 */
  aiDelay: number
  /** 把编辑器实例交给上层（复制富文本、问文档之类要用） */
  onReady?: (editor: Editor | null) => void
  /** 拖进来的文本文件（.md / .txt）—— 当成新文档导入，而不是插到光标处 */
  onDropText?: (files: File[]) => void
  /**
   * 同上，但走的是**路径**。
   *
   * 桌面版拖文件进来走的是 Tauri 的原生拖拽事件，它给的是磁盘路径而不是 File
   * 对象（浏览器模式下才走上面那个）。两条路都得有，不然拖 .txt 进来会一头
   * 撞进「导入图片或视频」那条路上，然后什么都不发生。
   */
  onDropPaths?: (paths: string[]) => void
  /** 给选中的这段加批注（打开右侧批注面板） */
  onComment?: (text: string) => void
  /** 长文本章节标题不可独立改名；正文标题仍可在内容区编辑 */
  titleEditable?: boolean
  /** 可选的章节提示与导航，嵌入普通文档元信息行 */
  chapterLabel?: string
  chapterControls?: ReactNode
  /** 记不记「上次读到哪儿」。长文本自己按章记，关掉这里的 */
  rememberPos?: boolean
}

interface Stats {
  chars: number
  blocks: number
}

interface SlashState {
  x: number
  y: number
  query: string
  index: number
  /** 那个 `/` 在文档里的位置：用来认出「Esc 关掉的就是这一个」 */
  at: number
}

/** 能当锚点的那些块 */
const BLOCK_SEL = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre'

/** 去掉控制字符 —— 从网页扒来的正文里混着这些，带着它做前缀匹配必然失配 */
function cleanText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, '').trim()
}

/** 视口顶部那一段的开头文字 —— 用来认出「上次停在这儿」 */
function anchorAt(scroller: HTMLElement): string {
  const top = scroller.getBoundingClientRect().top
  for (const b of scroller.querySelectorAll<HTMLElement>(BLOCK_SEL)) {
    if (b.getBoundingClientRect().bottom > top + 6) {
      return cleanText(b.textContent ?? '').slice(0, MAX_ANCHOR)
    }
  }
  return ''
}

/**
 * 按锚点找回那一段。
 *
 * 先要求开头对得上；找不到再退一步用「包含」—— 用户往往只是在前面加了两句，
 * 那样锚点仍然认得出，但单纯的 startsWith 就失配了。
 * 太短的锚点不做模糊匹配，否则随便一句话都能撞上。
 */
function findAnchor(scroller: HTMLElement, anchor: string): HTMLElement | null {
  const want = cleanText(anchor)
  if (!want) return null
  const blocks = [...scroller.querySelectorAll<HTMLElement>(BLOCK_SEL)]
  for (const b of blocks) {
    if (cleanText(b.textContent ?? '').startsWith(want)) return b
  }
  if (want.length < 8) return null
  for (const b of blocks) {
    if (cleanText(b.textContent ?? '').includes(want)) return b
  }
  return null
}

/** 按「从 doc 根开始的 child index 链」算出 ProseMirror 位置 */
function posOfPath(doc: PMNode, path: number[]): number {
  let pos = 0
  let node: PMNode = doc
  for (const idx of path) {
    if (idx < 0 || idx >= node.childCount) return -1
    let offset = 0
    for (let k = 0; k < idx; k += 1) offset += node.child(k).nodeSize
    pos += offset
    node = node.child(idx)
    pos += 1
  }
  // 落在 listItem 这类容器上时继续往里走，直到进入能放光标的文本块
  let guard = 0
  while (!node.isTextblock && node.childCount > 0 && guard < 10) {
    node = node.child(0)
    pos += 1
    guard += 1
  }
  return node.isTextblock ? pos : -1
}

function countStats(json: JSONContent): Stats {
  let chars = 0
  let blocks = 0
  const walk = (node: JSONContent, top: boolean) => {
    if (node.type === 'text') chars += (node.text ?? '').replace(/\s/g, '').length
    if (top && (node.type === 'paragraph' || node.type === 'heading')) blocks += 1
    node.content?.forEach((c) => walk(c, false))
  }
  json.content?.forEach((c) => walk(c, true))
  return { chars, blocks }
}

/* ------------------------- 媒体：粘贴 / 拖拽 ------------------------- */

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv|mkv)$/i
/** 只认图片直链 —— 别把随便一个网址当成图片插进去 */
const IMAGE_URL = /^https?:\/\/\S+\.(png|jpe?g|gif|webp|avif|svg)(\?\S*)?$/i

function mediaKind(name: string, mime = ''): 'image' | 'video' | null {
  if (mime.startsWith('image/') || IMAGE_EXT.test(name)) return 'image'
  if (mime.startsWith('video/') || VIDEO_EXT.test(name)) return 'video'
  return null
}

/** 路径 → 文件名（拖进来的文件用它当 alt/title） */
function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export default function EditorPane({
  doc,
  saving,
  focusMode,
  typewriter,
  tags,
  jumpPath,
  onTitle,
  onChange,
  onTags,
  onJumpDone,
  allDocs,
  onOpenDoc,
  aiEnabled,
  aiDelay,
  onReady,
  onDropText,
  onDropPaths,
  onComment,
  titleEditable = true,
  chapterLabel,
  chapterControls,
  rememberPos = true,
}: EditorPaneProps) {
  const [stats, setStats] = useState<Stats>(() => countStats(doc.content))
  /**
   * 换文档（不重挂载）时给正文重播一次淡入。
   *
   * 不用 key 强制重挂载 —— 那会把 Tiptap 实例连同撤销栈一起重建，代价太大。
   * 重播靠在 doc-sw-0 / doc-sw-1 两个 class 之间来回切（关键帧内容一样、名字不同，
   * 名字一变浏览器就重新播），**播完不摘 class**。
   *
   * ⚠️ 以前是「挂一个一次性 class + onAnimationEnd 摘掉」，有三个毛病：
   *   1. 摘掉 class 后回到 .editor-inner 自己的挂载动画（doc-in），名字变了 → 又淡入一遍；
   *   2. onAnimationEnd 会冒泡，标题那条 0.4s 动画先结束就把 class 摘了；
   *   3. 在 useEffect 里才挂，新内容已经画出来一帧，再变透明重新淡入 —— 开文档「多跳一下」。
   * 首次挂载不用管：.editor-inner 自带 doc-in。
   */
  const [swapTick, setSwapTick] = useState(0)
  const firstIdRef = useRef(true)
  useLayoutEffect(() => {
    if (firstIdRef.current) {
      firstIdRef.current = false
      return
    }
    // 长文本里按章翻页要「像在同一篇里往下写」，不淡入
    if (!chapterLabel) setSwapTick((n) => n + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id])
  const [slash, setSlash] = useState<SlashState | null>(null)
  /** 光标前正在打的 Markdown 语法（认出来才显示，浮在光标后面） */
  const [syntax, setSyntax] = useState<{
    item: SyntaxItem
    x: number
    y: number
    flipX: boolean
  } | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [wiki, setWiki] = useState<{ x: number; y: number; query: string; index: number } | null>(
    null,
  )
  const wikiRef = useRef<{ x: number; y: number; query: string; index: number } | null>(null)

  useEffect(() => {
    wikiRef.current = wiki
  }, [wiki])
  const scrollRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const slashRef = useRef<SlashState | null>(null)
  const slashViewRef = useRef<SlashView | null>(null)
  /** onUpdate 是在 useEditor 里一次性闭包捕获的，用 ref 拿到最新的触发器 */
  const aiScheduleRef = useRef<() => void>(() => {})
  /** 字数统计的防抖计时器 */
  const statsTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(statsTimerRef.current), [])

  useEffect(() => {
    slashRef.current = slash
  }, [slash])

  /** 被 Esc 关掉的那个 `/` 的位置；同一个 `/` 后面接着打字不会再弹 */
  const slashDismissedRef = useRef(-1)

  /**
   * 斜杠菜单与文档同步：**由光标前的文字决定**菜单开不开、查什么。
   *
   * 以前是靠监听 `/` 这个按键来开、再靠每次输入去刷新查询词，于是：
   *   · 中文输入法下按键事件是 Process，菜单弹不出来；
   *   · 查询词里带了空格 / 光标点到别处，菜单也不收；
   *   · 没有匹配项时菜单还在，回车被它吞掉，连换行都做不到。
   * 现在三种情况都用同一个判断：光标前没有「/命令」、或没有匹配项，就收起来。
   *
   * canOpen：只有真的在打字（文档变了）才允许新开；光标在已有的 /xxx 上移动不弹。
   */
  const syncSlash = useCallback((ed: Editor, canOpen: boolean) => {
    // 组词中先不管，等上屏了再说（同 onUpdate 里的约定）
    if (ed.view.composing) return
    const { $from, from, empty } = ed.state.selection
    const open = slashRef.current
    const close = () => {
      if (open) setSlash(null)
    }
    if (!empty || $from.parent.type.spec.code) {
      slashDismissedRef.current = -1
      return close()
    }
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
    const hit = detectSlash(before)
    if (!hit) {
      slashDismissedRef.current = -1
      return close()
    }
    const at = from - hit.length
    if (slashDismissedRef.current === at) return close()
    // 没有匹配项就收起来，别把回车吞了
    if (!buildSlash(hit.query, readRecent()).list.length) return close()

    if (open) {
      if (open.query !== hit.query || open.at !== at) {
        setSlash({ ...open, query: hit.query, at, index: 0 })
      }
      return
    }
    if (!canOpen) return
    const host = hostRef.current
    if (!host) return
    try {
      const coords = ed.view.coordsAtPos(at)
      const rect = host.getBoundingClientRect()
      setSlash({
        x: coords.left - rect.left,
        y: coords.bottom - rect.top + 8,
        query: hit.query,
        index: 0,
        at,
      })
    } catch {
      /* 位置算不出来就算了 */
    }
  }, [])

  const editor = useEditor({
    extensions: buildExtensions('写点什么吧……试试输入 - 或 1. 直接变成大纲，输入 / 插入块'),
    content: doc.content,
    autofocus: false,
    editorProps: {
      attributes: { spellcheck: 'false' },
      // 截图直接 Ctrl+V 贴进来。落盘是异步的，editorProps 只求值一次，
      // 所以真正的实现挂在 ref 上（同 useAiComplete 那套处理）
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.items ?? [])
          .filter((it) => it.kind === 'file')
          .map((it) => it.getAsFile())
          .filter((f): f is File => Boolean(f))
        if (files.length) {
          event.preventDefault()
          pasteFilesRef.current(files)
          return true
        }
        return false
      },
      // 从资源管理器拖文件进来。桌面版主要走 Tauri 的原生拖拽事件（能拿到真实路径），
      // 这条是浏览器模式与原生事件失灵时的兜底
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (!files.length) return false
        event.preventDefault()
        // 全是文本文件 → 当新文档导进来（.txt 顺带转成 Markdown）。
        // 混着图片或别的东西，就还走老路「复制进 assets 再插到光标处」。
        if (files.every((f) => isImportable(f.name))) {
          dropTextRef.current(files)
          return true
        }
        pasteFilesRef.current(files)
        return true
      },
    },
    onUpdate: ({ editor }) => {
      const json = editor.getJSON()
      // 输入法组词中先什么都不做。
      //
      // 中文打字时人会在词与词之间停顿，而防抖保存只看「停手」，于是很容易
      // 正好在组词中途触发一次保存 —— 保存带来的重渲染会打断 composition，
      // 表现就是字突然自己上屏、光标跳回别处。组词结束后 ProseMirror 还会
      // 再触发一次 update，那时再报上去，内容一个字都不会丢。
      if (editor.view.composing) return

      // 字数统计要遍历整篇，连续输入时合并成一次（停手 300ms 后再算）
      window.clearTimeout(statsTimerRef.current)
      statsTimerRef.current = window.setTimeout(() => setStats(countStats(json)), 300)
      onChange(json)

      // `[[` 唤起文档补全
      const { $from } = editor.state.selection
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
      const openAt = before.lastIndexOf('[[')
      const closeAt = before.lastIndexOf(']]')
      if (openAt >= 0 && openAt > closeAt) {
        const q = before.slice(openAt + 2)
        const host = hostRef.current
        if (host) {
          try {
            const coords = editor.view.coordsAtPos(editor.state.selection.from)
            const rect = host.getBoundingClientRect()
            const pos = { x: coords.left - rect.left, y: coords.bottom - rect.top + 8 }
            setWiki((w) => (w ? { ...w, query: q } : { ...pos, query: q, index: 0 }))
          } catch {
            /* 坐标算不出来就不弹 */
          }
        }
      } else if (wikiRef.current) {
        setWiki(null)
      }

      // 斜杠菜单：打字时开 / 刷新 / 收起
      syncSlash(editor, true)

      // AI 续写：停手一会儿再问模型（打字过程中反复调用只会保留最后一次）
      aiScheduleRef.current()
    },
  })

  const ai = useAiComplete({ editor, enabled: aiEnabled, delay: aiDelay, title: doc.title })
  const aiCancelRef = useRef<() => void>(() => {})
  useEffect(() => {
    aiScheduleRef.current = ai.schedule
    aiCancelRef.current = ai.cancel
  }, [ai.schedule, ai.cancel])

  /**
   * 语法提示：看一眼光标前是不是正好停在某个 Markdown 写法上。
   *
   * 只在「光标空着、且刚把写法敲出来」的时候提示 —— 写了正文就收起来，
   * 免得一整段话右边永远挂个标签挡视线。
   */
  const refreshSyntax = useCallback(() => {
    if (!editor || editor.isDestroyed) return
    const { state, view } = editor
    const { $from, empty } = state.selection
    if (import.meta.env.DEV) {
      const w = window as unknown as Record<string, unknown>
      const log = (w.__syntaxLog as string[]) ?? []
      log.push(
        `empty=${empty} host=${Boolean(hostRef.current)} before=${JSON.stringify(
          $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'),
        ).slice(0, 28)}`,
      )
      w.__syntaxLog = log.slice(-24)
    }
    if (!empty) {
      setSyntax(null)
      return
    }
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
    const item = detectSyntax(before)
    const host = hostRef.current
    if (!item || !host) {
      setSyntax(null)
      return
    }
    try {
      const coords = view.coordsAtPos(state.selection.from)
      const rect = host.getBoundingClientRect()
      // 右边放不下就翻到光标左侧，别让它顶出编辑区
      const flipX = coords.right - rect.left > rect.width - 280
      setSyntax({
        item,
        x: flipX ? coords.left - rect.left - 10 : coords.right - rect.left + 10,
        y: coords.top - rect.top,
        flipX,
      })
    } catch {
      setSyntax(null)
    }
  }, [editor])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    // 打字时 ProseMirror 一定会走 selectionUpdate（光标动了），挂这一处就够
    editor.on('selectionUpdate', refreshSyntax)
    return () => {
      editor.off('selectionUpdate', refreshSyntax)
    }
  }, [editor, refreshSyntax])

  /**
   * Tab / Esc 用「捕获阶段」的 DOM 监听来处理。
   *
   * 为什么不放在 ProseMirror 插件的 handleKeyDown 里：实测它排在 Tiptap 那一长串
   * keymap handler 的中后段（第 54 个），按 Tab 会被「缩进」先认领走；
   * 就算把扩展 priority 拉到 1000 也没抢过它。捕获阶段一定先执行，稳。
   */
  useEffect(() => {
    const dom = editor?.view.dom
    if (!dom) return
    const onKey = (e: KeyboardEvent) => {
      const s = aiState(editor.view)
      if (import.meta.env.DEV) {
        const w = window as unknown as Record<string, unknown>
        const log = (w.__aiTabLog as string[]) ?? []
        log.push(`${e.key} state=${s ? JSON.stringify(s) : 'null'}`)
        w.__aiTabLog = log
      }
      if (!s || (!s.text && !s.loading && !s.error)) return
      // 关键：先 cancel（让还在飞的流式回调失效），否则清掉之后又被模型推回来
      if (e.key === 'Tab' && s.text) {
        e.preventDefault()
        e.stopPropagation()
        aiCancelRef.current()
        acceptAi(editor.view)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        aiCancelRef.current()
        clearAi(editor.view)
      }
    }
    dom.addEventListener('keydown', onKey, true)
    return () => dom.removeEventListener('keydown', onKey, true)
  }, [editor])

  // 光标挪走 / 点到别处 / 失焦，菜单跟着收起；光标在已有的 /xxx 上移动不会新弹
  useEffect(() => {
    if (!editor) return
    const onSel = () => syncSlash(editor, false)
    const onBlur = () => setSlash(null)
    editor.on('selectionUpdate', onSel)
    editor.on('blur', onBlur)
    return () => {
      editor.off('selectionUpdate', onSel)
      editor.off('blur', onBlur)
    }
  }, [editor, syncSlash])

  // 挂载即聚焦（切文档时组件按 key 重建，所以每次都会重新聚焦）
  useEffect(() => {
    if (!editor) return
    editor.commands.focus('start', { scrollIntoView: false })
  }, [editor])

  // 调试/验收用：dev 下把编辑器实例挂到 window，
  // 这样 CDP 脚本能直接读写文档、模拟按键（生产构建里这段会被摇掉）
  useEffect(() => {
    if (!editor || !import.meta.env.DEV) return
    ;(window as unknown as Record<string, unknown>).__quillEditor = editor
  }, [editor])

  // 上层要拿编辑器实例（复制富文本等）
  useEffect(() => {
    if (!onReady || !editor) return
    onReady(editor)
    return () => onReady(null)
  }, [editor, onReady])

  // 专注模式：靠根节点上的 class 切换，装饰器会据此淡化非当前块
  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    if (dom.classList.contains('focus-mode') === focusMode) return
    dom.classList.toggle('focus-mode', focusMode)
    editor.view.dispatch(editor.state.tr)
  }, [editor, focusMode])

  // 打字机模式：光标始终停在视口偏上的固定位置
  useEffect(() => {
    if (!editor || !typewriter) return

    /**
     * 拖拽选择期间绝对不能滚动视口：滚动会让鼠标底下的文档位置一直在变，
     * 选区越拉越大 → 又触发滚动，正反馈把整篇都选上。
     *
     * 但注意别把「单击定位光标」也误判成拖拽 —— 单击时 selectionUpdate 正好
     * 发生在 mousedown 与 mouseup 之间，一刀切会让自动跟踪整个失效。
     * 所以判据是「按住了**并且移动过**」，外加超时兜底（mouseup 有可能丢）。
     */
    let isDown = false
    let moved = false
    let downAt = 0
    let downX = 0
    let downY = 0

    const onDown = (e: MouseEvent) => {
      isDown = true
      moved = false
      downAt = Date.now()
      downX = e.clientX
      downY = e.clientY
    }
    const onMove = (e: MouseEvent) => {
      if (!isDown || moved) return
      if (Math.abs(e.clientX - downX) > 4 || Math.abs(e.clientY - downY) > 4) moved = true
    }
    const onUp = () => {
      isDown = false
      moved = false
    }

    // 跟随滚动自己做缓动，不依赖浏览器原生 smooth（那个会被系统「动画效果」开关左右）
    const follower = scrollRef.current ? createFollowScroller(scrollRef.current) : null

    const center = () => {
      // 真在拖拽就不动视口
      if (isDown && moved) return
      // 兜底：按住超过 1.2 秒还"没松手"，说明 mouseup 丢了，当作已松开
      if (isDown && Date.now() - downAt > 1200) {
        isDown = false
        moved = false
      }
      const el = scrollRef.current
      if (!el) return
      let top = 0
      try {
        top = editor.view.coordsAtPos(editor.state.selection.from).top
      } catch {
        return
      }
      const rect = el.getBoundingClientRect()
      const delta = top - rect.top - rect.height * 0.4
      if (Math.abs(delta) > 6) follower?.by(delta)
    }

    editor.on('selectionUpdate', center)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('mousemove', onMove, true)
    window.addEventListener('mouseup', onUp, true)
    window.addEventListener('blur', onUp)
    return () => {
      follower?.dispose()
      editor.off('selectionUpdate', center)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mousemove', onMove, true)
      window.removeEventListener('mouseup', onUp, true)
      window.removeEventListener('blur', onUp)
    }
  }, [editor, typewriter])

  // 从导图点节点跳回正文：定位光标并滚进视野
  useEffect(() => {
    if (!editor || !jumpPath?.length) return
    const pos = posOfPath(editor.state.doc, jumpPath)
    if (pos >= 0) {
      editor.chain().focus().setTextSelection(pos).run()
      try {
        const coords = editor.view.coordsAtPos(pos)
        const scroller = scrollRef.current
        if (scroller) {
          const rect = scroller.getBoundingClientRect()
          scroller.scrollBy({
            top: coords.top - rect.top - rect.height * 0.35,
            behavior: 'smooth',
          })
        }
      } catch {
        /* 算不出坐标就算了 */
      }
    }
    onJumpDone()
  }, [editor, jumpPath, onJumpDone])

  /* ---------------- 上次读到哪儿 ---------------- */

  const docIdRef = useRef(doc.id)
  const scrollTimer = useRef(0)

  /** 把当前的滚动位置落下来（切换文档前也要来一下，别把旧文档的丢了） */
  const savePosNow = useCallback(() => {
    const el = scrollRef.current
    const id = docIdRef.current
    if (!rememberPos || !el || !id) return
    const max = el.scrollHeight - el.clientHeight
    writePos(id, {
      scroll: Math.max(0, Math.round(el.scrollTop)),
      ratio: max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0,
      anchor: anchorAt(el),
    })
  }, [])

  /**
   * 真的跳过去。内容可能还没铺完（尤其刚切过来那一下）—— 那时 scrollHeight
   * 还不够高，scrollTop 设上去会被浏览器夹掉，等于没跳。所以重试几次，
   * 一直没成就算了，不硬撑。
   */
  const jumpToStoredPos = useCallback((p: DocPos) => {
    const el = scrollRef.current
    if (!el) return

    const apply = (): boolean => {
      if (p.anchor) {
        const hit = findAnchor(el, p.anchor)
        if (hit) {
          el.scrollTop = Math.max(
            0,
            el.scrollTop + hit.getBoundingClientRect().top - el.getBoundingClientRect().top - 12,
          )
          return true
        }
      }
      const max = el.scrollHeight - el.clientHeight
      if (typeof p.scroll === 'number' && p.scroll > 0 && max >= p.scroll - 4) {
        el.scrollTop = p.scroll
        return true
      }
      return false
    }

    if (apply()) return
    let tries = 0
    const tick = window.setInterval(() => {
      tries += 1
      if (apply() || tries >= 8) window.clearInterval(tick)
    }, 120)
  }, [])

  /**
   * 换文档（或刚打开）时问一句「要不要回到上次读到的地方」。
   *
   * **不自动跳**：人可能就是想从头看，替他跳过去太自作主张；
   * 也**不写快捷键提示** —— 不是每副键盘都有 Home 键（主人的就没有），
   * 与其教人按键，不如直接给两个按钮。
   */
  const offerRestore = useCallback(() => {
    if (!rememberPos) return
    const p = readPos(docIdRef.current)
    if (!p) return
    // 本来就停在开头附近就别问了
    if ((p.ratio ?? 0) < 0.06 && (p.scroll ?? 0) <= 160) return
    // Word 式的「欢迎回来」小卡片（全局单例，不会叠）；关掉就是从头看
    welcomeBack.show({
      docId: docIdRef.current,
      pos: p,
      resume: () => jumpToStoredPos(p),
      anchor: () => scrollRef.current,
    })
  }, [jumpToStoredPos, rememberPos])

  /*
   * 卡片什么时候算「看过了」：开始写字、自己往下翻了一大截、换文档、离开编辑器。
   * 都不用人专门去点关闭。
   */
  useEffect(() => {
    if (!editor) return
    const onEdit = () => welcomeBack.dismiss(docIdRef.current)
    editor.on('update', onEdit)
    return () => {
      editor.off('update', onEdit)
    }
  }, [editor])
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onScroll = () => {
      if (el.scrollTop > 200) welcomeBack.dismiss(docIdRef.current)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(
    () => () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      welcomeBack.dismiss(docIdRef.current)
    },
    [],
  )

  // 滚动时记位置。节流 500ms —— 滚动事件太密，每次都写 localStorage 是白费
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onScroll = () => {
      if (scrollTimer.current) return
      scrollTimer.current = window.setTimeout(() => {
        scrollTimer.current = 0
        savePosNow()
      }, 500)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (scrollTimer.current) {
        window.clearTimeout(scrollTimer.current)
        scrollTimer.current = 0
      }
    }
  }, [savePosNow])

  // 切换文档：换内容但不触发保存（否则会把新内容写进旧文档）
  const idRef = useRef<string | null>(null)
  // 用 useLayoutEffect：内容、滚动位置、淡入 class 都要在新一帧画出来之前就位
  useLayoutEffect(() => {
    if (!editor) return
    const prev = idRef.current
    const first = prev === null
    if (!first && prev === doc.id) return

    if (first) {
      // 首次挂载：编辑器本来就是拿这份 content 建的，不用再 setContent
      idRef.current = doc.id
      docIdRef.current = doc.id
    } else {
      // 先把旧文档读到哪儿落下来 —— 这时 docIdRef 还指着旧的
      welcomeBack.dismiss(docIdRef.current)
      if (scrollTimer.current) {
        window.clearTimeout(scrollTimer.current)
        scrollTimer.current = 0
      }
      savePosNow()
      idRef.current = doc.id
      docIdRef.current = doc.id
      editor.commands.setContent(doc.content, { emitUpdate: false })
      /*
       * 撤销栈也得换掉：不然在新文档里按 Ctrl+Z，会把「换内容」这一步撤回去，
       * 或者把上一篇的改动套到这一篇上。用同一批插件重建一份状态——视图、
       * 工具条、浮层都还是原来的，只有各插件的状态（包括历史）归零。
       */
      editor.view.updateState(
        EditorState.create({
          schema: editor.state.schema,
          doc: editor.state.doc,
          plugins: editor.state.plugins,
        }),
      )
      window.clearTimeout(statsTimerRef.current)
      setStats(countStats(doc.content))
      if (scrollRef.current) scrollRef.current.scrollTop = 0
      editor.commands.focus('start')
    }

    /*
     * 问一句「要不要回到上次读到的地方」。首次进来要等编辑器把内容铺完
     * （比换文档慢一些），所以延时给得长一点。
     */
    const t = window.setTimeout(offerRestore, first ? 460 : 120)
    return () => window.clearTimeout(t)
  }, [editor, doc.id, doc.content, savePosNow, offerRestore])

  const slashView = useMemo(
    () => (slash ? buildSlash(slash.query, readRecent()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slash?.query, slash !== null],
  )
  slashViewRef.current = slashView

  /** 拖着文件悬在窗口上时的高亮 */
  const [dropping, setDropping] = useState(false)
  /** editorProps 里的 handler 只求值一次，异步落盘的实际实现得挂在 ref 上 */
  const pasteFilesRef = useRef<(files: File[]) => void>(() => {})
  /**
   * 拖进来的文本文件交给外面（App）去导入。
   * 用 ref 而不是直接读 prop：editorProps 在编辑器建好之后就不再重建了，
   * 闭包会一直攥着第一次那个函数。
   */
  const dropTextRef = useRef<(files: File[]) => void>(() => {})
  useEffect(() => {
    dropTextRef.current = onDropText ?? (() => {})
  }, [onDropText])

  /** 同上，路径版本 */
  const onDropPathsRef = useRef<(paths: string[]) => void>(() => {})
  useEffect(() => {
    onDropPathsRef.current = onDropPaths ?? (() => {})
  }, [onDropPaths])
  const dropPathsRef = useRef<(paths: string[], x?: number, y?: number) => void>(() => {})

  /** 文件 → 仓库 assets/ → 插入节点。给了 pos 就插那儿，否则插在光标处 */
  const insertFiles = useCallback(
    async (files: File[], pos?: number) => {
      if (!editor) return
      let at = pos
      for (const file of files) {
        const kind = mediaKind(file.name, file.type)
        if (!kind) continue
        try {
          const b64 = await toBase64(file)
          const src = storage.saveAsset
            ? await storage.saveAsset(file.name, b64)
            : `data:${file.type || 'application/octet-stream'};base64,${b64}`
          const attrs =
            kind === 'image' ? { src, alt: file.name, title: null } : { src, title: file.name }
          const node = { type: kind, attrs }
          if (typeof at === 'number') {
            editor.chain().focus().insertContentAt(at, node).run()
            // 后面几个插在光标处就行，免得位置越算越偏
            at = undefined
          } else {
            editor.chain().focus().insertContent(node).run()
          }
          toast.success(kind === 'image' ? '已插入图片' : '已插入视频', file.name)
        } catch (err) {
          toast.error('插入失败', String(err).slice(0, 120))
        }
      }
    },
    [editor],
  )

  /** 拖进来的本地文件：只把路径交给 Rust 去复制，不走 base64 */
  const insertPaths = useCallback(
    async (paths: string[], x?: number, y?: number) => {
      if (!editor) return
      let at: number | undefined
      if (typeof x === 'number' && typeof y === 'number') {
        try {
          at = editor.view.posAtCoords({ left: x, top: y })?.pos
        } catch {
          at = undefined
        }
      }
      for (const p of paths) {
        const name = baseName(p)
        const kind = mediaKind(name)
        if (!kind) continue
        try {
          const src = await importAssetFile(p)
          const attrs = kind === 'image' ? { src, alt: name, title: null } : { src, title: name }
          const node = { type: kind, attrs }
          if (typeof at === 'number') {
            editor.chain().focus().insertContentAt(at, node).run()
            at = undefined
          } else {
            editor.chain().focus().insertContent(node).run()
          }
          toast.success(kind === 'image' ? '已插入图片' : '已插入视频', name)
        } catch (err) {
          toast.error('插入失败', String(err).slice(0, 120))
        }
      }
    },
    [editor],
  )

  useEffect(() => {
    pasteFilesRef.current = (files) => void insertFiles(files)
  }, [insertFiles])
  useEffect(() => {
    dropPathsRef.current = (paths, x, y) => {
      // 拖进来的全是文本文件 → 当新文档导入（.txt 会顺带认编码并转成 Markdown）。
      // 混着图片或别的东西就还走老路：复制进 assets 再插到光标处。
      if (paths.length && paths.every((p) => isImportable(p))) {
        onDropPathsRef.current(paths)
        return
      }
      void insertPaths(paths, x, y)
    }
  }, [insertPaths])

  /**
   * 桌面版：从资源管理器拖进来的文件走 Tauri 的原生拖拽事件。
   * 它能给真实路径，所以大视频不用先编 base64 —— 直接让 Rust 复制进 assets/。
   */
  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
    let unlisten: (() => void) | undefined
    let alive = true
    void (async () => {
      try {
        const { getCurrentWebview } = await import('@tauri-apps/api/webview')
        const un = await getCurrentWebview().onDragDropEvent((event) => {
          const p = event.payload
          if (p.type === 'enter' || p.type === 'over') {
            setDropping(true)
          } else if (p.type === 'leave') {
            setDropping(false)
          } else if (p.type === 'drop') {
            setDropping(false)
            // Tauri 给的是物理像素，换成 CSS 像素才对得上 posAtCoords
            const ratio = window.devicePixelRatio || 1
            dropPathsRef.current(p.paths, p.position.x / ratio, p.position.y / ratio)
          }
        })
        if (alive) unlisten = un
        else un()
      } catch {
        /* 浏览器模式没有这个 API */
      }
    })()
    return () => {
      alive = false
      unlisten?.()
    }
  }, [])

  /** 选本地文件 → 存进仓库 assets/ → 插入节点 */
  const pickMedia = useCallback(
    (kind: 'image' | 'video') => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = kind === 'image' ? 'image/*' : 'video/*'
      input.onchange = () => {
        const file = input.files?.[0]
        if (file) void insertFiles([file])
      }
      input.click()
    },
    [insertFiles],
  )

  const runSlash = useCallback(
    (item: SlashItem) => {
      if (!editor) return
      const { from, $from } = editor.state.selection
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
      const hit = detectSlash(before)
      const start = hit ? from - hit.length : from
      editor.chain().focus().deleteRange({ from: start, to: from }).run()
      setSlash(null)
      pushRecent(item.id)
      if (item.media) {
        pickMedia(item.media)
        return
      }
      item.run(editor)
    },
    [editor, pickMedia],
  )

  /**
   * 斜杠菜单的键位，同样放在捕获阶段 —— 回车 / Tab 在冒泡阶段会被 ProseMirror 先认领
   * （回车先换了行、Tab 先缩进了），菜单就再也截不到。
   * 输入法组词时的回车 / 方向键是在选候选词，不能被菜单抢走。
   */
  useEffect(() => {
    const dom = editor?.view.dom
    if (!dom) return
    const onKey = (e: KeyboardEvent) => {
      const cur = slashRef.current
      const view = slashViewRef.current
      if (!cur || !view || !view.list.length) return
      if (e.isComposing || e.key === 'Process') return
      const n = view.list.length
      const eat = () => {
        e.preventDefault()
        e.stopPropagation()
      }
      if (e.key === 'ArrowDown') {
        eat()
        setSlash({ ...cur, index: (cur.index + 1) % n })
      } else if (e.key === 'ArrowUp') {
        eat()
        setSlash({ ...cur, index: (cur.index - 1 + n) % n })
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        eat()
        const picked = view.list[cur.index] ?? view.list[0]
        if (picked) runSlash(picked)
      } else if (e.key === 'Escape') {
        eat()
        slashDismissedRef.current = cur.at
        setSlash(null)
      }
    }
    dom.addEventListener('keydown', onKey, true)
    return () => dom.removeEventListener('keydown', onKey, true)
  }, [editor, runSlash])

  const wikiItems = useMemo(() => {
    if (!wiki) return []
    const q = wiki.query.trim().toLowerCase()
    const list = q ? allDocs.filter((t) => t.toLowerCase().includes(q)) : allDocs
    // 大面板铺得下二十来张卡片；以前的小浮层只放 8 条，文档一多就得靠上下键翻
    return list.slice(0, 24)
  }, [wiki, allDocs])

  const runWiki = useCallback(
    (title: string) => {
      if (!editor) return
      const { from, $from } = editor.state.selection
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
      const openAt = before.lastIndexOf('[[')
      const start = openAt >= 0 ? from - (before.length - openAt) : from
      editor
        .chain()
        .focus()
        .deleteRange({ from: start, to: from })
        .insertContent(`[[${title}]] `)
        .run()
      setWiki(null)
    },
    [editor],
  )

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!editor) return

      // 只认「不按 Shift 的 Ctrl+F」——Ctrl+Shift+F 是全局搜索，让给它
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setFindOpen(true)
        return
      }

      if (wiki) {
        const list = wikiItems
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          setWiki({ ...wiki, index: (wiki.index + 1) % Math.max(list.length, 1) })
          return
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          setWiki({
            ...wiki,
            index: (wiki.index - 1 + Math.max(list.length, 1)) % Math.max(list.length, 1),
          })
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          const picked = list[wiki.index] ?? list[0]
          if (picked) runWiki(picked)
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          setWiki(null)
          return
        }
      }

    },
    [editor, runSlash, wiki, wikiItems, runWiki],
  )

  const minutes = Math.max(1, Math.round(stats.chars / 350))

  return (
    <div
      className={'editor-scroll' + (typewriter ? ' typewriter' : '')}
      ref={scrollRef}
      onKeyDown={onKeyDown}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) editor?.commands.focus('end')
      }}
      onClick={(e) => {
        const el = (e.target as HTMLElement).closest?.('.wikilink')
        const target = el?.getAttribute('data-target')
        if (target) onOpenDoc(target)
      }}
    >
      <div
        className={
          'editor-inner' +
          (swapTick > 0 ? ` doc-sw-${swapTick % 2}` : '') +
          // 一千多个块的大文档才开「跳过视口外排版」，小文档不必担这个风险
          (stats.blocks > 800 ? ' big-doc' : '')
        }
        ref={hostRef}
      >
        <input
          className="doc-title"
          value={doc.title}
          placeholder="无标题"
          spellCheck={false}
          readOnly={!titleEditable}
          onChange={(e) => onTitle(e.target.value)}
        />
        <div className="doc-meta">
          <span>{formatWhen(doc.updatedAt)}</span>
          <span className="dot" />
          <span>{stats.chars} 字</span>
          <span className="dot" />
          <span>{stats.blocks} 段</span>
          {chapterLabel && (
            <>
              <span className="dot" />
              <span className="lf-chapter-name">{chapterLabel}</span>
            </>
          )}
          <span className="dot" />
          <span>约 {minutes} 分钟</span>
          {chapterControls}
          <span
            className={
              'save-flag' +
              (saving === 'saving'
                ? ' saving'
                : saving === 'saved'
                  ? ' saved'
                  : saving === 'conflict'
                    ? ' clash'
                    : '')
            }
          >
            {saving === 'saving'
              ? '保存中…'
              : saving === 'saved'
                ? '已保存'
                : saving === 'conflict'
                  ? '⚠ 外部改动未处理'
                  : ''}
          </span>
        </div>
        <div className="tag-editor" style={{ marginBottom: 18 }}>
          {tags.map((t) => (
            <span className="tag" key={t}>
              {t}
              <button title="移除标签" onClick={() => onTags(tags.filter((x) => x !== t))}>
                ×
              </button>
            </span>
          ))}
          <input
            className="tag-input"
            placeholder="＋ 标签"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              const el = e.target as HTMLInputElement
              const value = el.value.trim()
              if (value && !tags.includes(value)) onTags([...tags, value])
              el.value = ''
            }}
          />
        </div>
        <EditorContent editor={editor} />
        {slash && slashView && (
          <SlashMenu
            view={slashView}
            index={slash.index}
            x={slash.x}
            y={slash.y}
            onPick={runSlash}
          />
        )}
        {wiki && <WikiMenu items={wikiItems} index={wiki.index} onPick={runWiki} />}
        {syntax && (
          <SyntaxHint item={syntax.item} x={syntax.x} y={syntax.y} flipX={syntax.flipX} />
        )}
        <AiSelectionBar editor={editor} host={hostRef} onComment={onComment ? (text) => onComment(text) : undefined} />
      </div>
      {dropping && (
        <div className="drop-veil">
          <div className="drop-card">松开即可插入 · 图片 / 视频</div>
        </div>
      )}
      <FindBar open={findOpen} editor={editor} onClose={() => setFindOpen(false)} />
    </div>
  )
}
