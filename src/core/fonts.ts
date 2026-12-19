/**
 * 正文外观：字体 / 字号 / 行距。
 *
 * 做法很土但很稳——只往 <html> 上写三个 CSS 变量：
 *   --font-prose / --prose-size / --prose-leading
 * 主窗口、快捷便签、桌面磁贴都是同一份前端产物，所以一处设置三处生效。
 */

export interface FontOption {
  id: string
  /** 界面上显示的名字 */
  name: string
  /** 写进 CSS font-family 的值 */
  stack: string
  /** 用来问系统「这个字体装没装」的探测名 */
  probe: string
  /** 系统里没有时，从 CDN 现拉的 webfont CSS */
  cdn?: string
  hint?: string
}

const WENKAI_CSS =
  'https://cdn.jsdelivr.net/npm/lxgw-wenkai-lite-webfont@1.7.0/lxgwwenkailite-regular.css'
const NOTO_SERIF_CSS = 'https://cdn.jsdelivr.net/npm/@fontsource/noto-serif-sc@5.0.13/index.css'
const FS = 'https://cdn.jsdelivr.net/npm/@fontsource'
const NOTO_SANS_CSS = `${FS}/noto-sans-sc@5.0.13/index.css`
const NOTO_SERIF_TC_CSS = `${FS}/noto-serif-tc@5.0.13/index.css`
const NOTO_SANS_TC_CSS = `${FS}/noto-sans-tc@5.0.13/index.css`
const WENKAI_SCREEN_CSS = 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-screen-webfont@1.7.0/lxgwwenkaiscreen.css'
const WENKAI_TC_CSS = `${FS}/lxgw-wenkai-tc@5.3.1/index.css`
const MARKER_CSS = `${FS}/lxgw-marker-gothic@5.3.1/index.css`
const ZHUQUE_CSS = 'https://cdn.jsdelivr.net/npm/@free-fonts/zhuque-fangsong@1.0.0/zhuque-fangsong.css'
const IANSUI_CSS = `${FS}/iansui@5.3.1/index.css`
const HUNINN_CSS = `${FS}/huninn@5.3.1/index.css`
const XIAOLAI_CSS = 'https://cdn.jsdelivr.net/npm/@proj-airi/font-xiaolai@0.17.0/dist/index.css'
const YOZAI_CSS = 'https://cdn.jsdelivr.net/npm/cn-fontsource-yozai-regular@1.0.9/font.css'
const INTER_CSS = 'https://cdn.jsdelivr.net/npm/@fontsource-variable/inter@5.0.18/index.css'

export const FONTS: FontOption[] = [
  {
    id: 'system',
    name: '界面字体（鸿蒙 HarmonyOS Sans）',
    stack: 'var(--font-ui)',
    probe: '',
    hint: '和界面统一：鸿蒙 HarmonyOS Sans，本机没有时用系统字体兜底（水墨两套主题下是思源宋体，已随应用打包，离线可用）',
  },
  {
    id: 'wenkai',
    name: '霞鹜文楷 LXGW WenKai',
    stack: '"LXGW WenKai Lite", "LXGW WenKai", "LXGW WenKai Screen", var(--font-ui)',
    probe: '"LXGW WenKai Lite"',
    cdn: WENKAI_CSS,
    hint: '楷体笔意，适合长文阅读。首次选用会按需加载字形，只下载用到的字',
  },
  {
    id: 'notoserif',
    name: '思源宋体 Source Han Serif',
    stack: '"Noto Serif SC", "Source Han Serif SC", "Source Han Serif CN", "Songti SC", SimSun, serif',
    probe: '"Noto Serif SC"',
    cdn: NOTO_SERIF_CSS,
    hint: '书籍印刷的宋体，长篇小说读起来最舒服。首次选用会按需加载字形（本机装了会直接用）',
  },
  {
    id: 'notosans',
    name: '思源黑体 Source Han Sans',
    stack: '"Noto Sans SC", "Source Han Sans SC", "Source Han Sans CN", "Microsoft YaHei", var(--font-ui)',
    probe: '"Noto Sans SC"',
    cdn: NOTO_SANS_CSS,
    hint: '简体黑体，简洁利落。按需加载字形',
  },
  {
    id: 'wenkai-screen',
    name: '霞鹜文楷 屏幕版',
    stack: '"LXGW WenKai Screen", "LXGW WenKai", var(--font-ui)',
    probe: '"LXGW WenKai Screen"',
    cdn: WENKAI_SCREEN_CSS,
    hint: '为屏幕阅读调整过笔画的文楷，小字号更清楚',
  },
  {
    id: 'zhuque',
    name: '朱雀仿宋',
    stack: '"Zhuque Fangsong", "FangSong", "STFangsong", serif',
    probe: '"Zhuque Fangsong"',
    cdn: ZHUQUE_CSS,
    hint: '简体仿宋，轻盈有书卷气（预览版字体）',
  },
  {
    id: 'iansui',
    name: '芫荽 Iansui',
    stack: '"Iansui", "Kaiti TC", "KaiTi", serif',
    probe: '"Iansui"',
    cdn: IANSUI_CSS,
    hint: '繁体楷书，台湾字形，笔意温润',
  },
  {
    id: 'marker-gothic',
    name: '霞鹜漫黑',
    stack: '"LXGW Marker Gothic", var(--font-ui)',
    probe: '"LXGW Marker Gothic"',
    cdn: MARKER_CSS,
    hint: '马克笔笔触的轻快黑体，简繁都有',
  },
  {
    id: 'xiaolai',
    name: '小赖 Xiaolai',
    stack: '"Xiaolai SC", var(--font-ui)',
    probe: '"Xiaolai SC"',
    cdn: XIAOLAI_CSS,
    hint: '简繁手写体，字库较全。注意：整包约 21 MB，首次选用要下载一会儿',
  },
  {
    id: 'yozai',
    name: '悠哉',
    stack: '"Yozai", var(--font-ui)',
    probe: '"Yozai"',
    cdn: YOZAI_CSS,
    hint: '简繁手写体，自然舒展',
  },
  {
    id: 'notoserif-tc',
    name: '思源宋体 · 繁体',
    stack: '"Noto Serif TC", "Source Han Serif TC", "PMingLiU", serif',
    probe: '"Noto Serif TC"',
    cdn: NOTO_SERIF_TC_CSS,
    hint: '繁体宋体，台湾字形',
  },
  {
    id: 'notosans-tc',
    name: '思源黑体 · 繁体',
    stack: '"Noto Sans TC", "Source Han Sans TC", "Microsoft JhengHei", var(--font-ui)',
    probe: '"Noto Sans TC"',
    cdn: NOTO_SANS_TC_CSS,
    hint: '繁体黑体，台湾字形，清晰均衡',
  },
  {
    id: 'wenkai-tc',
    name: '霞鹜文楷 TC',
    stack: '"LXGW WenKai TC", "LXGW WenKai", serif',
    probe: '"LXGW WenKai TC"',
    cdn: WENKAI_TC_CSS,
    hint: '繁体文楷，传承字形，柔和书写感',
  },
  {
    id: 'huninn',
    name: 'jf open 粉圆 (Huninn)',
    stack: '"Huninn", var(--font-ui)',
    probe: '"Huninn"',
    cdn: HUNINN_CSS,
    hint: '繁体圆体，台湾常用字，轻盈亲切',
  },
  {
    id: 'inter',
    name: 'Inter',
    stack: '"Inter Variable", "Inter var", "Inter", var(--font-ui)',
    probe: '"Inter Variable"',
    cdn: INTER_CSS,
    hint: '西文与数字更利落，中文自动回退',
  },
  {
    id: 'yahei',
    name: '微软雅黑',
    stack: '"Microsoft YaHei", var(--font-ui)',
    probe: '"Microsoft YaHei"',
    hint: 'Windows 自带',
  },
  {
    id: 'pingfang',
    name: '苹方 / 黑体',
    stack: '"PingFang SC", "Heiti SC", "Microsoft YaHei", var(--font-ui)',
    probe: '"PingFang SC"',
    hint: 'macOS 自带，Windows 上会回退',
  },
  {
    id: 'songti',
    name: '宋体',
    stack: '"Songti SC", SimSun, "Noto Serif SC", serif',
    probe: 'SimSun',
    hint: '衬线字体，端端正正的印刷味',
  },
  {
    id: 'kaiti',
    name: '楷体',
    stack: '"Kaiti SC", KaiTi, STKaiti, serif',
    probe: 'KaiTi',
    hint: '手写感',
  },
  {
    id: 'mono',
    name: 'JetBrains Mono',
    stack: 'var(--font-mono)',
    probe: '"JetBrains Mono"',
    hint: '等宽字体，适合写代码笔记',
  },
]

export interface ProseStyle {
  font: string
  size: number
  leading: number
  /** 正文栏宽度（px），写进 --write-width */
  width: number
  /**
   * 首行缩进几个字（0 / 2）—— 中文排版的本命。
   * 0 就是现在这样（段首顶格，靠段间距分段），2 是纸书那种缩进两格。
   */
  indent: number
  /** 段间距，单位 em（跟着字号走，换字号不用重调） */
  gap: number
  /** 两端对齐。中文正文用它右边才会齐；英文长单词多的话左对齐更耐看 */
  justify: boolean
  /** 字间距，单位 em。中文排得密时加一点点会松快很多 */
  tracking: number
}

export const PROSE_DEFAULT: ProseStyle = {
  font: 'system',
  size: 16.5,
  leading: 1.85,
  width: 720,
  // 默认还是「段首顶格 + 一点段间距」，这是屏幕阅读的常态；
  // 想要纸书那种缩进两格，右栏里拨一下就有。
  indent: 0,
  gap: 0.55,
  justify: false,
  tracking: 0,
}
export const PROSE_RANGE = {
  minSize: 14,
  maxSize: 24,
  minLeading: 1.5,
  maxLeading: 2.6,
  // 窄到接近手机的阅读宽度，宽到铺满大屏；步进 20px 好对齐
  minWidth: 480,
  maxWidth: 1200,
  stepWidth: 20,
  minGap: 0,
  maxGap: 1.6,
  /** 首行缩进的候选值（单位「字」）—— 中文就 0 或 2，别的都不像话 */
  indents: [0, 1, 2],
  minTracking: 0,
  maxTracking: 0.06,
}

const KEY_FONT = 'quill-set:proseFont'
const KEY_SIZE = 'quill-set:proseSize'
const KEY_LEADING = 'quill-set:proseLeading'
const KEY_WIDTH = 'quill-set:proseWidth'
const KEY_INDENT = 'quill-set:proseIndent'
const KEY_GAP = 'quill-set:proseGap'
const KEY_JUSTIFY = 'quill-set:proseJustify'
const KEY_TRACKING = 'quill-set:proseTracking'

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 写不进去就算了，不至于让界面崩 */
  }
}

export function readProse(): ProseStyle {
  return {
    font: read(KEY_FONT, PROSE_DEFAULT.font),
    size: read(KEY_SIZE, PROSE_DEFAULT.size),
    leading: read(KEY_LEADING, PROSE_DEFAULT.leading),
    width: clampWidth(read(KEY_WIDTH, PROSE_DEFAULT.width)),
    // 后加的四个键：老用户 localStorage 里没有，read 会走 fallback，不会崩
    indent: clampIndent(read(KEY_INDENT, PROSE_DEFAULT.indent)),
    gap: clampGap(read(KEY_GAP, PROSE_DEFAULT.gap)),
    justify: read(KEY_JUSTIFY, PROSE_DEFAULT.justify),
    tracking: clampTracking(read(KEY_TRACKING, PROSE_DEFAULT.tracking)),
  }
}

export function saveProse(next: ProseStyle): void {
  write(KEY_FONT, next.font)
  write(KEY_SIZE, next.size)
  write(KEY_LEADING, next.leading)
  write(KEY_WIDTH, next.width)
  write(KEY_INDENT, next.indent)
  write(KEY_GAP, next.gap)
  write(KEY_JUSTIFY, next.justify)
  write(KEY_TRACKING, next.tracking)
}

/** 夹到合法区间：手改过 localStorage、或从旧版本升上来，都不至于把版面撑坏 */
export function clampWidth(px: number): number {
  const n = Number(px)
  if (!Number.isFinite(n)) return PROSE_DEFAULT.width
  return Math.min(PROSE_RANGE.maxWidth, Math.max(PROSE_RANGE.minWidth, Math.round(n)))
}

/** 首行缩进只认候选值（0 / 1 / 2 字），别的值一律退回默认 */
export function clampIndent(v: number): number {
  const n = Number(v)
  return PROSE_RANGE.indents.includes(n) ? n : PROSE_DEFAULT.indent
}

export function clampGap(v: number): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return PROSE_DEFAULT.gap
  return Math.min(PROSE_RANGE.maxGap, Math.max(PROSE_RANGE.minGap, n))
}

export function clampTracking(v: number): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return PROSE_DEFAULT.tracking
  return Math.min(PROSE_RANGE.maxTracking, Math.max(PROSE_RANGE.minTracking, n))
}

/** 已经插过 <link> 的字体，别重复插 */
const cdnLoaded = new Set<string>()

/** 需要联网的字体：插一张 stylesheet 就行，浏览器只下用到的那几个分片 */
export function ensureFont(id: string): void {
  const option = FONTS.find((f) => f.id === id)
  if (!option?.cdn || cdnLoaded.has(option.id)) return
  cdnLoaded.add(option.id)
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = option.cdn
  link.dataset.quillFont = option.id
  document.head.appendChild(link)
}

/**
 * 水墨两套主题的界面字体：思源宋体（可变字重版）**随应用打包**，不依赖网络。
 *
 * 做法：@fontsource-variable 的 index.css 里是 101 张按 unicode-range 切开的 woff2，
 * 一套字重轴 200~900 全包。动态 import 让 Vite 把它拆成独立的块 —— 不用水墨主题的人
 * 既不加载它、也不为它多等一帧；用了之后浏览器只取页面上出现过的字所在的那几片，
 * 都在本地，没有网络往返。
 *
 * 返回的 Promise 在样式表注入完成时落定；失败（理论上不会，除非打包缺文件）只是退回字体栈里的
 * 「系统自带思源宋体 / 宋体」，不抛错。
 */
let inkFontsLoading: Promise<void> | null = null
export function ensureInkFonts(): Promise<void> {
  inkFontsLoading ??= import('@fontsource-variable/noto-serif-sc/index.css').then(
    () => undefined,
    () => undefined,
  )
  return inkFontsLoading
}

/** 系统里到底有没有这个字体（有就不用联网拉） */
export function fontInstalled(option: FontOption): boolean {
  if (!option.probe) return true
  try {
    return document.fonts.check(`16px ${option.probe}`)
  } catch {
    return false
  }
}

/* ---- 用户导入的字体：运行时注册，进同一个下拉 ---- */
let customFonts: FontOption[] = []
export const FONTS_EVENT = 'quill-fonts-change'

/** 内置 + 导入的字体（导入的排在后面） */
export function allFonts(): FontOption[] {
  return customFonts.length ? [...FONTS, ...customFonts] : FONTS
}

export function setCustomFonts(list: FontOption[]): void {
  customFonts = list
  try {
    window.dispatchEvent(new Event(FONTS_EVENT))
  } catch {
    /* 非浏览器环境（测试）没有 window */
  }
}

export function fontOption(id: string): FontOption {
  return FONTS.find((f) => f.id === id) ?? customFonts.find((f) => f.id === id) ?? FONTS[0]
}

/** 把外观写进 CSS 变量；不传参数就用存下来的设置 */
export function applyProse(next?: ProseStyle): ProseStyle {
  const style = next ?? readProse()
  const option = fontOption(style.font)
  ensureFont(option.id)
  const root = document.documentElement.style
  root.setProperty('--font-prose', option.stack)
  root.setProperty('--prose-size', `${style.size}px`)
  root.setProperty('--prose-leading', String(style.leading))
  // 正文栏宽度也挂在这里：三种窗口共用一份前端产物，一处设置三处生效
  root.setProperty('--write-width', `${clampWidth(style.width)}px`)
  /*
   * 中文排版那几项。
   * 缩进和字间距都用 em —— 跟着字号走，主人调大字号的时侯不用重设一遍。
   * 段间距同理：写成 em 而不是 px，字号变了间距跟着长，不会突然显得挤。
   */
  root.setProperty('--prose-indent', `${clampIndent(style.indent)}em`)
  root.setProperty('--prose-gap', `${clampGap(style.gap)}em`)
  root.setProperty('--prose-tracking', `${clampTracking(style.tracking)}em`)
  root.setProperty('--prose-align', style.justify ? 'justify' : 'start')
  return style
}

/** 启动时调一次：主窗口和两个小窗口都在 main.tsx 里喊它 */
export function applyAppearance(): void {
  applyProse()
}
