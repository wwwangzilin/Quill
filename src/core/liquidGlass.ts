/**
 * 液态玻璃（实验性，默认关）。
 *
 * 和普通毛玻璃的区别：普通毛玻璃只是把背后的内容模糊掉；液态玻璃会让背后的内容
 * 在玻璃**边缘**发生折射（SVG 位移滤镜，见 ui/LiquidGlassDefs.tsx）。
 *
 * 状态贴在 <html> 的 class `liquid-glass` 上，样式见 styles/41-liquid.css。
 * 和主题、性能设置一样，所有窗口渲染前都要调 initLiquid()。
 *
 * 为什么要先判断支持：`backdrop-filter: url(#svg)` 只有 Chromium 内核会真画
 * （Windows 版的 WebView2 就是）。Safari / Firefox 会把这条声明整个吞掉，
 * 结果是玻璃既不模糊也不折射，字压在花背景上读不了 —— 所以不支持就根本不贴 class。
 */
import { useEffect, useState } from 'react'

const KEY = 'quill-liquid'
const EVENT = 'quill-liquid-change'
const CLASS = 'liquid-glass'

/** 这个环境画不画得出 SVG 背景滤镜：Chromium 内核（含 WebView2 的 Edg/）才行 */
export function liquidSupported(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Chrome\/|Edg\//.test(navigator.userAgent)
}

/** 系统要求减少透明效果时，不该再加戏 */
function reducedTransparency(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-transparency: reduce)').matches
  } catch {
    return false
  }
}

/** 用户选没选开（不管环境支不支持） */
export function readLiquid(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

function paint(on: boolean): void {
  const effective = on && liquidSupported() && !reducedTransparency()
  document.documentElement.classList.toggle(CLASS, effective)
}

export function applyLiquid(on: boolean): void {
  paint(on)
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* 写不进去只是记不住 */
  }
  window.dispatchEvent(new Event(EVENT))
}

export function initLiquid(): void {
  paint(readLiquid())
}

/** 订阅开关状态（设置页改了，其他窗口里的 hook 也跟着变） */
export function useLiquid(): boolean {
  const [on, setOn] = useState(readLiquid)
  useEffect(() => {
    const sync = () => setOn(readLiquid())
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [])
  return on
}
