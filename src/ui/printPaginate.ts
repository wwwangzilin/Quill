import {
  normalizePrintOptions,
  pageBox,
  printArticleHtml,
  printCss,
  type PrintOptions,
} from '../core/print'

/**
 * 把正文排成「一页一页」的 HTML。
 *
 * 浏览器在屏幕上不分页，只能自己量。早先的做法是「按块塞」：一个块放不下就整块挪到
 * 下一页 —— 遇到长段落、长列表，页面会被留出大片空白（利用率很低）。
 *
 * 现在的做法是**整版流 + 窗口**：
 *   1. 把全文放进一个固定高度、固定分栏的容器里，让浏览器自己排；排不下的列往右溢
 *   2. 量出总宽度 → 总页数 = ceil(总宽 / 每页宽)
 *   3. 每页复制一份这条流，用 `translateX(-i * 页宽)` 挪到对应的那一页位置，
 *      外面套一层 overflow:hidden 的窗口
 * 这样跨栏、跨页的段落会被正常拆开，页面基本填满，不会因为保住整段而空半页。
 *
 * 返回的 sheetsHtml 里每页是 `.print-sheet > .print-page`，
 * 预览时显示成一张张白纸，打印时每张纸 break-after: page。
 */
export function paginatePrint(
  title: string,
  bodyHtml: string,
  rawOptions?: Partial<PrintOptions>,
): { sheetsHtml: string; pages: number } {
  const o = normalizePrintOptions(rawOptions)
  const box = pageBox(o)
  const gap = o.columns === 2 ? Math.round(o.fontSize * 2.4) : 0
  const pageStep = box.contentW + gap

  const style = document.createElement('style')
  style.textContent = printCss(o)
  document.head.appendChild(style)

  const article = printArticleHtml(title, bodyHtml)

  // 量总宽度：同一条整版流，放在屏外
  const flow = document.createElement('div')
  flow.className = 'print-flow'
  flow.style.cssText = 'position:fixed;left:-99999px;top:0;visibility:hidden;'
  flow.innerHTML = article
  document.body.appendChild(flow)
  const total = flow.scrollWidth
  const pages = Math.max(1, Math.ceil((total + gap) / pageStep))
  flow.remove()
  style.remove()

  const sheets: string[] = []
  for (let i = 0; i < pages; i++) {
    sheets.push(
      `<div class="print-sheet"><div class="print-page" style="--page-x:${(-i * pageStep).toFixed(2)}px">` +
        `<div class="print-flow">${article}</div></div>` +
        `<div class="print-sheet-num">${i + 1} / ${pages}</div></div>`,
    )
  }
  return { sheetsHtml: `<div class="print-sheets">${sheets.join('')}</div>`, pages }
}
