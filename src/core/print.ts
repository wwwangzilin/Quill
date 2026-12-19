/**
 * 打印（导出 PDF）的纯逻辑：把正文 + 选项拼成一份独立的打印文档。
 *
 * 以前直接 `window.print()` 打印整个应用页面：侧栏、设置栏、toast、快捷键条全在纸上，
 * 而且没法调分栏 / 字号。现在先弹一个「打印预览」对话框，确认后把正文渲染进
 * `#quill-print` 容器、用 `@media print` 把应用外壳整个盖掉，只留这一个容器。
 *
 * 纯函数，方便测试：输入标题、正文 HTML、选项，输出完整的独立 HTML。
 */

export type PrintPaper = 'A4' | 'A5' | 'Letter'

export interface PrintOptions {
  /** 分栏：1 或 2 */
  columns: 1 | 2
  /** 正文字号（px） */
  fontSize: number
  /** 行高倍数 */
  lineHeight: number
  /** 页边距（mm） */
  marginMm: number
  /** 纸张 */
  paper: PrintPaper
  /** 是否用水墨外观（和水墨主题保持一致） */
  ink?: boolean
}

export const DEFAULT_PRINT: PrintOptions = {
  columns: 1,
  fontSize: 14,
  lineHeight: 1.8,
  marginMm: 16,
  paper: 'A4',
  ink: false,
}

export const PRINT_LIMITS = {
  fontSize: [10, 22] as const,
  lineHeight: [1.2, 2.6] as const,
  marginMm: [6, 35] as const,
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** 把一堆选项收进合法范围，坏数据不会把纸面撑爆 */
export function normalizePrintOptions(raw: Partial<PrintOptions> | null | undefined): PrintOptions {
  const r = raw ?? {}
  const ink = Boolean(r.ink)
  return {
    columns: r.columns === 2 ? 2 : 1,
    fontSize: clamp(Math.round(Number(r.fontSize) || DEFAULT_PRINT.fontSize), ...PRINT_LIMITS.fontSize),
    lineHeight: clamp(Number(r.lineHeight) || DEFAULT_PRINT.lineHeight, ...PRINT_LIMITS.lineHeight),
    marginMm: clamp(Math.round(Number(r.marginMm) || DEFAULT_PRINT.marginMm), ...PRINT_LIMITS.marginMm),
    paper: r.paper === 'A5' || r.paper === 'Letter' ? r.paper : 'A4',
    ink,
  }
}

/** 纸张尺寸（mm） */
const PAPER_MM: Record<PrintPaper, [number, number]> = {
  A4: [210, 297],
  A5: [148, 210],
  Letter: [215.9, 279.4],
}

/** 一页的几何（CSS px，按 96dpi 换算）—— 分页与预览都用它 */
export function pageBox(o: PrintOptions): {
  paperW: number
  paperH: number
  marginPx: number
  contentW: number
  contentH: number
} {
  const [w, h] = PAPER_MM[o.paper]
  const mm = 96 / 25.4
  const marginPx = o.marginMm * mm
  return {
    paperW: w * mm,
    paperH: h * mm,
    marginPx,
    // 留 2px 余量：打印时四舍五入不能让最后一页多出一行
    contentW: (w - o.marginMm * 2) * mm - 2,
    contentH: (h - o.marginMm * 2) * mm - 2,
  }
}

/** 只生成 CSS（不含 @page 以外的容器样式）—— 预览与打印共用同一份 */
export function printCss(o: PrintOptions): string {
  const ink = Boolean(o.ink)
  const box = pageBox(o)
  const boxW = box.contentW.toFixed(2)
  const boxH = box.contentH.toFixed(2)
  const gap = o.columns === 2 ? Math.round(o.fontSize * 2.4) : 0
  const bg = ink ? '#f1ece0' : '#ffffff'
  const fg = ink ? '#23201d' : '#111111'
  const muted = ink ? '#5f584f' : '#555555'
  const rule = ink ? '#c9bfae' : '#d8d2c8'
  return `
@page {
  size: ${o.paper};
  margin: ${o.marginMm}mm;
}
html, body {
  margin: 0;
  padding: 0;
  background: ${bg};
  color: ${fg};
}
body {
  font-family: "Noto Serif SC Variable", "Noto Serif SC", "Source Han Serif SC", "Songti SC", SimSun, Georgia, serif;
  font-size: ${o.fontSize}px;
  line-height: ${o.lineHeight};
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
/* 一条整版流：固定高度、固定分栏，浏览器自己排；排不下的列会溢到右边。
   预览/打印时每一页只是一扇「窗口」（.print-page）盖在这条流上，按页宽平移，
   这样跨栏、跨页的段落会被正常拆开，一页能填满，不会为了保住整段空出大半页。 */
.print-flow {
  column-count: ${o.columns};
  column-gap: ${gap}px;
  column-rule: ${o.columns === 2 ? `1px solid ${rule}` : 'none'};
  column-fill: auto;
  height: ${boxH}px;
  width: ${boxW}px;
  orphans: 3;
  widows: 3;
}
.print-flow h1, .print-flow h2, .print-flow h3, .print-flow h4 {
  line-height: 1.35;
  break-after: avoid-column;
  page-break-after: avoid;
}
.print-flow h1 { font-size: 1.7em; margin: 0 0 1em; }
.print-flow h2 { font-size: 1.35em; margin: 1.4em 0 .5em; }
.print-flow h3 { font-size: 1.15em; margin: 1.2em 0 .4em; }
.print-flow p { margin: 0 0 .75em; text-indent: 0; }
.print-flow blockquote {
  margin: .8em 0; padding: .1em 0 .1em 1em;
  border-left: 3px solid ${rule}; color: ${muted};
}
.print-flow code { background: ${ink ? '#e8e1d2' : '#f2efe9'}; padding: .1em .3em; border-radius: 3px; font-size: .92em; }
.print-flow pre {
  background: ${ink ? '#e8e1d2' : '#f5f3ef'};
  padding: 10px 12px; border-radius: 6px; white-space: pre-wrap; word-break: break-word;
}
.print-flow pre code { background: none; padding: 0; }
.print-flow table { border-collapse: collapse; width: 100%; }
.print-flow th, .print-flow td { border: 1px solid ${rule}; padding: 6px 8px; text-align: left; }
.print-flow img, .print-flow video { max-width: 100%; height: auto; }
.print-flow hr { border: none; border-top: 1px solid ${rule}; margin: 1.5em 0; }
.print-flow a { color: inherit; text-decoration: none; }
.print-flow ul, .print-flow ol { margin: 0 0 .75em; padding-left: 1.6em; }
.print-flow .print-title {
  font-size: 1.9em; font-weight: 700; line-height: 1.3; margin: 0 0 1em;
  break-after: avoid; page-break-after: avoid;
}

/* 一页的窗口：只露出当前这一页宽的列 */
.print-page {
  width: ${boxW}px;
  height: ${boxH}px;
  overflow: hidden;
  position: relative;
}
.print-page > .print-flow { transform: translateX(var(--page-x, 0)); }

/* ---- 纸页外壳：预览时是一张张白纸，打印时只留内容（@page 管边距） ---- */
.print-sheets { background: #e8e5dd; padding: 22px 12px; }
.print-sheet {
  width: ${pageBox(o).paperW.toFixed(2)}px;
  min-height: ${pageBox(o).paperH.toFixed(2)}px;
  padding: ${pageBox(o).marginPx.toFixed(2)}px;
  margin: 0 auto 18px;
  box-sizing: border-box;
  background: ${bg};
  box-shadow: 0 1px 5px rgba(0, 0, 0, .22);
  position: relative;
}
.print-sheet-num {
  position: absolute; left: 0; right: 0; bottom: 8px;
  text-align: center; font-size: 11px; color: ${muted};
}
@media print {
  html, body { background: ${bg} !important; }
  .print-sheets { background: none !important; padding: 0 !important; }
  .print-sheet {
    width: auto !important;
    min-height: 0 !important;
    padding: 0 !important;
    margin: 0 !important;
    box-shadow: none !important;
    break-after: page;
  }
  .print-sheet:last-child { break-after: auto; }
  /* 打印时不要页码：纸页高度是按内容区算死的，页码多出这一行会把每张纸挤成两页
     （3 页变 6 页）；系统打印窗口自己会打页码 / 页眉 */
  .print-sheet-num { display: none !important; }
}
`
}

/** 打印/预览里的正文部分（标题 + 正文 HTML），打印宿主与 iframe 预览共用 */
export function printArticleHtml(title: string, bodyHtml: string): string {
  const safeTitle = escapeHtml(title || '未命名')
  return `<h1 class="print-title">${safeTitle}</h1>
${bodyHtml}`
}

/** 生成完整可打印文档（预览 iframe 用） */
export function buildPrintDocument(title: string, bodyHtml: string, rawOptions?: Partial<PrintOptions>): string {
  const o = normalizePrintOptions(rawOptions)
  const safeTitle = escapeHtml(title || '未命名')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>${printCss(o)}</style>
</head>
<body>
${printArticleHtml(title, bodyHtml)}
</body>
</html>
`
}

/** 分好页的完整文档：预览 iframe 与打印都用它，保证「预览什么样、打印就什么样」 */
export function buildPagedDocument(sheetsHtml: string, rawOptions?: Partial<PrintOptions>): string {
  const o = normalizePrintOptions(rawOptions)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Quill 打印</title>
<style>${printCss(o)}</style>
</head>
<body>
${sheetsHtml}
</body>
</html>
`
}

function escapeHtml(s: string): string {
  return s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] ?? c)
}
