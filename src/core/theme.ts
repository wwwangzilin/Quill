/**
 * 主题的唯一来源。
 *
 * 主题是靠 `<html data-theme="...">` 生效的，一份前端产物同时服务三种窗口：
 * 主窗口、快捷便签、桌面磁贴。以前只有主窗口的 App 组件会写这个属性，
 * 于是便签和磁贴没人管，只能跟着系统偏好走 —— 主窗口手动选了暗色，
 * 它们却还是浅色，看起来就像两套软件。
 *
 * 所以：读、写、初始化都收在这里，谁开窗谁先调 initTheme()。
 *
 * 一套主题 = style.css 里的一段变量覆盖（颜色 + 圆角 + 阴影）。
 * **正文字体不归主题管** —— 那是「设置 → 外观」里的排版项，用户选了就得算数。
 * 唯一的例外是界面字体：四套主题（玻璃两套、水墨两套）都把 --font-ui 换成宋体，所以正文选「界面字体」时会跟着变宋体；
 * 用户明确选了别的字体（霞鹜文楷、思源黑体……）照样算数，主题不去碰。
 */

import { applyAccent } from './accent'
import { ensureInkFonts } from './fonts'

export type Theme = 'glass' | 'glass-night' | 'ink' | 'ink-night'

export interface ThemeInfo {
  id: Theme
  label: string
  hint: string
  /** 深色底。导图导出、代码高亮之类需要自己配色的地方靠它判断 */
  dark: boolean
  /** 选择器上的小色块，免得只能靠名字猜 */
  swatch: [string, string]
  /** 标题栏与菜单里用的图标 */
  icon: string
}

export const THEMES: ThemeInfo[] = [
  {
    id: 'glass',
    label: '玻璃奶白',
    hint: '月白底带一点天青，烟雨青山，宋体衬线，栏位浮成玻璃纸条，黛青一点',
    dark: false,
    swatch: ['#eef2f1', '#24616a'],
    icon: '◇',
  },
  {
    id: 'glass-night',
    label: '玻璃夜墨',
    hint: '青黑底、月白字，同样的玻璃纸条与烟雨青山，夜里写不刺眼',
    dark: true,
    swatch: ['#0e1415', '#6bbcc4'],
    icon: '◆',
  },
  {
    id: 'ink',
    label: '水墨宣纸',
    hint: '宣纸暖白底、焦墨字、朱砂一点红，宋体衬线，远山淡墨',
    dark: false,
    swatch: ['#f1ece0', '#a8372b'],
    icon: '墨',
  },
  {
    id: 'ink-night',
    label: '水墨墨夜',
    hint: '焦墨黑底、月白字，宋体衬线，远山与一轮淡月，夜里写不刺眼',
    dark: true,
    swatch: ['#121110', '#d9695a'],
    icon: '夜',
  },
]

/** 按当前主题循环到下一个 —— 标题栏那个按钮与命令面板共用 */
export function nextTheme(current: Theme): Theme {
  const i = THEMES.findIndex((t) => t.id === current)
  return THEMES[(i + 1) % THEMES.length].id
}

const THEME_KEY = 'quill-theme'
const DEFAULT_THEME: Theme = 'glass'

/**
 * 旧版本有 6 套老主题，现在收成了两套玻璃主题。
 * 存档里还是旧 id 的，按明暗各自落到对应的新主题上，别让人一升级就掉回默认。
 */
const LEGACY_THEME: Record<string, Theme> = {
  dark: 'glass-night',
  night: 'glass-night',
  light: 'glass',
  // 'ink' 以前是旧主题 id，现在是新的「水墨宣纸」，已经是合法 id，不再走迁移
  paper: 'glass',
  sakura: 'glass',
}

/** 这个 id 认不认识（存坏了、存了旧版本的值都要能兜住） */
export function isTheme(v: unknown): v is Theme {
  return typeof v === 'string' && THEMES.some((t) => t.id === v)
}

export function themeInfo(id: Theme): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]
}

/** 当前这套是不是深色底 —— 给它一个 id 就按它算，不给就按当前主题算 */
export function isDarkTheme(id?: Theme): boolean {
  return themeInfo(id ?? readTheme()).dark
}

/** 取当前主题。取不到（首次启动、隐私模式写不进）就默认玻璃奶白；旧 id 按 LEGACY_THEME 迁移。 */
export function readTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY)
    if (isTheme(v)) return v
    return (v && LEGACY_THEME[v]) || DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

/** 是不是水墨两套之一（宣纸 / 墨夜） */
export const isInk = (t: string | undefined): boolean => t === 'ink' || t === 'ink-night'

/**
 * 最近一次按下的位置 —— 水墨主题切换时，墨色从这里晕开。
 * 切换多半是点标题栏按钮或设置里的主题卡片触发的；键盘 / 命令面板触发的就没有「最近的点击」，用屏幕上方居中。
 */
let lastPointer = { x: 0, y: 0, t: 0 }
let pointerHooked = false
function hookPointer(): void {
  if (pointerHooked) return
  pointerHooked = true
  window.addEventListener(
    'pointerdown',
    (e) => {
      lastPointer = { x: e.clientX, y: e.clientY, t: Date.now() }
    },
    true,
  )
}

/** 浏览器支持 View Transition、且没有被「减少动态效果 / 性能模式」关掉动画 */
function canSpread(): boolean {
  const c = document.documentElement.classList
  if (typeof document.startViewTransition !== 'function') return false
  if (c.contains('perf-no-motion')) return false
  if (c.contains('respect-motion') && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  return true
}

/**
 * 墨晕过渡：新主题从点击处像墨滴在宣纸上那样晕开（边缘是渐隐的，不是硬圆）。
 * 做法：View Transition 把旧界面截成图，新界面在上面用一个会长大的径向蒙版显出来。
 * 蒙版的位置随尺寸一起动，使圆心始终钉在点击处。动画挂在 ::view-transition-new(root) 上，
 * 样式见 styles/45-theme-ink.css 的 html.ink-spreading。
 */
function inkSpread(apply: () => void): void {
  const root = document.documentElement
  const fresh = Date.now() - lastPointer.t < 4000
  const x = fresh ? lastPointer.x : window.innerWidth / 2
  const y = fresh ? lastPointer.y : window.innerHeight * 0.3
  // 蒙版直径：要让渐隐边缘也越过最远的角，所以比到最远角的距离再放大一些
  const reach = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  const d = Math.ceil(reach * 2 * 1.25)
  root.classList.add('ink-spreading')
  const vt = document.startViewTransition(apply)
  vt.ready
    .then(() => {
      root.animate(
        {
          maskSize: ['0px 0px', `${d}px ${d}px`],
          maskPosition: [`${x}px ${y}px`, `${x - d / 2}px ${y - d / 2}px`],
        },
        { duration: 1000, easing: 'cubic-bezier(0.4, 0.1, 0.3, 1)', fill: 'forwards', pseudoElement: '::view-transition-new(root)' },
      )
    })
    .catch(() => {
      /* 过渡被打断（连点两次）：新的一次会接手，不用处理 */
    })
  vt.finished.finally(() => root.classList.remove('ink-spreading'))
}

/** 应用并记住主题 */
let fadeTimer: number | undefined

export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  const prev = root.dataset.theme
  const switching = !!prev && prev !== theme
  const apply = (): void => {
    root.dataset.theme = theme
    // 自选的强调色要按新主题的明暗重新推一遍（深底要偏亮，浅底要偏深）
    applyAccent(themeInfo(theme).dark)
  }
  ensureInkFonts() // 四套主题都用宋体界面字体
  if (switching && (isInk(theme) || isInk(prev)) && canSpread()) {
    // 换进 / 换出水墨：走墨晕过渡，不再叠颜色渐变（两个动画会打架）
    inkSpread(apply)
  } else {
    // 真换了主题（不是启动时首次贴上）才做颜色渐变：先挂 .theme-fading 再改，样式见 styles/35-motion-polish.css
    if (switching) {
      root.classList.add('theme-fading')
      window.clearTimeout(fadeTimer)
      fadeTimer = window.setTimeout(() => root.classList.remove('theme-fading'), 520)
    }
    apply()
  }
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    /* 写不进去也不影响这次显示 */
  }
}

/**
 * 窗口启动时调用：把已保存的主题贴到 <html> 上。
 * 三种窗口都必须在渲染前调它，否则界面会先按系统偏好闪一下。
 */
export function initTheme(): Theme {
  const theme = readTheme()
  hookPointer()
  document.documentElement.dataset.theme = theme
  ensureInkFonts() // 四套主题都用宋体界面字体
  applyAccent(themeInfo(theme).dark)
  return theme
}
