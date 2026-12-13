import { isDarkTheme } from '../core/theme'
import { toast } from './toast'
import type { Rect } from './MindMapSvg'

/**
 * 导图导出成 SVG / PNG 的共用部分（主导图和内嵌导图都用）。
 *
 * 导出的 SVG 要能脱离应用打开，所以样式全部写成内联的 <style>，不能引用应用的 CSS 变量。
 */

/** 导出图里用的样式（按当前主题深浅取色） */
export function exportCss(dark: boolean): string {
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
export function buildExportSvg(svg: SVGSVGElement, view: Rect, dark: boolean): string {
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
  style.textContent = exportCss(dark)
  const bg = document.createElementNS(NS, 'rect')
  bg.setAttribute('x', String(view.x))
  bg.setAttribute('y', String(view.y))
  bg.setAttribute('width', String(view.w))
  bg.setAttribute('height', String(view.h))
  bg.setAttribute('fill', dark ? '#0f0e0d' : '#faf7f2')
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
  const xml = buildExportSvg(svg, view, isDarkTheme())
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
