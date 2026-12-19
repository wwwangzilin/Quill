import { isDarkTheme, isInk, readTheme } from '../core/theme'
import { toast } from './toast'
import type { Rect } from './MindMapSvg'

/**
 * 导图导出成 SVG / PNG 的共用部分（主导图和内嵌导图都用）。
 *
 * 导出的 SVG 要能脱离应用打开，所以样式全部写成内联的 <style>，不能引用应用的 CSS 变量。
 */

/** 当前是不是水墨主题 —— 导出的图跟着应用主题的样子走 */
export const exportIsInk = (): boolean => isInk(readTheme())

/** 导出图的底色 */
export function exportBg(dark: boolean, ink = false): string {
  if (ink) return dark ? '#121110' : '#f1ece0'
  return dark ? '#0f0e0d' : '#faf7f2'
}

/** 导出图里用的样式（按当前主题深浅取色；ink 为水墨：方正的墨框、朱砂根节点、毛边连线） */
export function exportCss(dark: boolean, ink = false): string {
  if (ink) {
    const c = dark
      ? { text: '#ebe5d6', box: '#1a1815', line: 'rgba(236,228,210,0.3)', link: 'rgba(236,228,210,0.5)', seal: '#d9695a', onSeal: '#1d0e0a' }
      : { text: '#1b1915', box: '#f8f4ea', line: 'rgba(52,44,34,0.32)', link: 'rgba(52,44,34,0.55)', seal: '#a8372b', onSeal: '#fbf6ec' }
    return `
      .mm-node text { font-family: "Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif; font-size: 13px; fill: ${c.text}; dominant-baseline: middle; }
      .mm-node.root text { font-size: 15px; font-weight: 700; fill: ${c.onSeal}; letter-spacing: 0.08em; }
      .mm-node .box { fill: ${c.box}; stroke: ${c.line}; stroke-width: 1; rx: 2px; }
      .mm-node.root .box { fill: ${c.seal}; stroke: none; }
      .mm-node.heading .box { stroke: ${c.seal}; stroke-width: 1.3; }
      .mm-node.sel .box { stroke: ${c.seal}; stroke-width: 1.8; }
      .mm-link { fill: none; stroke: ${c.link}; stroke-width: 1.7; stroke-linecap: round; filter: url(#mm-ink-rough); }
      .mm-link.root { stroke: ${c.seal}; stroke-width: 2.1; }
      .mm-node text.tail { font-size: 11px; fill-opacity: 0.55; }
      .mm-node .fold-hit { display: none; }
      .mm-node rect, .mm-node text { opacity: 1 !important; animation: none !important; }
    `
  }
  return `
      .mm-node text { font-family: "HarmonyOS Sans SC","PingFang SC","Microsoft YaHei",sans-serif; font-size: 12.5px; fill: ${dark ? '#e8e4dc' : '#221f1b'}; dominant-baseline: middle; }
      .mm-node.root text { font-size: 14px; font-weight: 700; }
      .mm-node .box { fill: ${dark ? '#171614' : '#fffdf9'}; stroke: ${dark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.18)'}; stroke-width: 1; }
      .mm-node.root .box { stroke: #cba56b; stroke-width: 1.6; }
      .mm-node.sel .box { stroke: #cba56b; stroke-width: 1.8; }
      .mm-link { fill: none; stroke: ${dark ? 'rgba(180,170,155,0.4)' : 'rgba(120,112,100,0.5)'}; stroke-width: 1.4; }
      .mm-node text.tail { font-size: 10.5px; fill-opacity: 0.55; }
      .mm-node .fold-hit { display: none; }
      .mm-node rect, .mm-node text { opacity: 1 !important; animation: none !important; }
  `
}

/**
 * 把页面上的导图 SVG 克隆成一份可独立保存的 SVG 文本：
 * 取景框用 `view`（内嵌导图导出时取「整张图」，不管当前缩放到了哪），
 * 去掉编辑框 / 拖动插入线 / 选中、入场之类的临时状态，内联样式，铺上主题底色。
 */
export function buildExportSvg(svg: SVGSVGElement, view: Rect, dark: boolean, ink = false): string {
  const NS = 'http://www.w3.org/2000/svg'
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', NS)
  clone.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`)
  clone.setAttribute('width', String(Math.round(view.w)))
  clone.setAttribute('height', String(Math.round(view.h)))
  clone.removeAttribute('class')
  clone.removeAttribute('style')
  clone.querySelectorAll('.mm-edit, .mm-drop-line, title').forEach((el) => el.remove())
  // 内联 style（CSS transform / d 属性）只是为了页面上的过渡动画；
  // 属性上已经有同样的 transform / d，留着内联样式在别的软件里可能被重复应用
  clone.querySelectorAll('[style]').forEach((el) => el.removeAttribute('style'))
  clone.querySelectorAll('.mm-node').forEach((el) => {
    el.setAttribute('class', [...el.classList].filter((c) => c === 'mm-node' || c === 'root' || c === 'heading').join(' '))
  })
  clone.querySelectorAll('.mm-link').forEach((el) => {
    el.setAttribute('class', 'mm-link')
    el.removeAttribute('pathLength')
  })

  const style = document.createElementNS(NS, 'style')
  style.textContent = exportCss(dark, ink)
  const bg = document.createElementNS(NS, 'rect')
  bg.setAttribute('x', String(view.x))
  bg.setAttribute('y', String(view.y))
  bg.setAttribute('width', String(view.w))
  bg.setAttribute('height', String(view.h))
  bg.setAttribute('fill', exportBg(dark, ink))
  clone.insertBefore(style, clone.firstChild)
  clone.insertBefore(bg, clone.firstChild)
  return new XMLSerializer().serializeToString(clone)
}

const safeName = (title: string) => title.trim().replace(/[\\/:*?"<>|]/g, '_') || '导图'

/** 导出图片：svg 直接存；png 画到 2 倍的 canvas 上 */
export async function exportMapImage(
  svg: SVGSVGElement,
  view: Rect,
  title: string,
  format: 'png' | 'svg',
): Promise<void> {
  const xml = buildExportSvg(svg, view, isDarkTheme(), exportIsInk())
  const safe = safeName(title)

  if (format === 'svg') {
    const href = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = href
    a.download = `${safe}.svg`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(href), 2000)
    toast.success('已导出 SVG', `${safe}.svg`)
    return
  }

  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('SVG 转图片失败'))
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml)
    })
    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(view.w * scale)
    canvas.height = Math.round(view.h * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(scale, scale)
    ctx.drawImage(img, 0, 0, view.w, view.h)
    const a = document.createElement('a')
    a.href = canvas.toDataURL('image/png')
    a.download = `${safe}.png`
    a.click()
    toast.success('已导出 PNG', `${safe}.png @2x`)
  } catch (err) {
    toast.error('导出失败', String(err))
  }
}
