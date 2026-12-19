// 打印文档：分栏 / 字号 / 行距 / 页边距 / 纸张选项与 @page 生成
import {
  DEFAULT_PRINT,
  PRINT_LIMITS,
  buildPagedDocument,
  buildPrintDocument,
  normalizePrintOptions,
  pageBox,
  printCss,
} from './src/core/print.ts'

let ok = 0
function eq(name, got, want) {
  if (got !== want) {
    console.error(`✗ ${name}\n  期望: ${want}\n  实际: ${got}`)
    process.exit(1)
  }
  ok++
}
const has = (name, text, part) => {
  if (!String(text).includes(part)) {
    console.error(`✗ ${name}：缺少 ${part}`)
    process.exit(1)
  }
  ok++
}

// normalize：越界值收进范围
const n = normalizePrintOptions({ columns: 9, fontSize: 99, lineHeight: 0.1, marginMm: 100, paper: 'B5' })
eq('分栏只认 1/2', n.columns, 1)
eq('字号上限', n.fontSize, PRINT_LIMITS.fontSize[1])
eq('行距下限', n.lineHeight, PRINT_LIMITS.lineHeight[0])
eq('边距上限', n.marginMm, PRINT_LIMITS.marginMm[1])
eq('未知纸张回 A4', n.paper, 'A4')

const two = normalizePrintOptions({ columns: 2, fontSize: 12, lineHeight: 1.6, marginMm: 12, paper: 'A5' })
eq('双栏保留', two.columns, 2)
eq('A5 保留', two.paper, 'A5')
eq('默认值', DEFAULT_PRINT.marginMm, 16)

// CSS：@page、分栏、字体
const css2 = printCss(two)
has('双栏 column-count', css2, 'column-count: 2')
has('@page 用 A5', css2, 'size: A5')
has('页边距 mm', css2, 'margin: 12mm')
has('字号 px', css2, 'font-size: 12px')
has('行高', css2, 'line-height: 1.6')

const css1 = printCss({ ...two, columns: 1 })
has('单栏 column-count', css1, 'column-count: 1')
has('单栏没有分栏线', css1, 'column-rule: none')

// 水墨外观：宣纸底色
has('水墨底色', printCss({ ...two, ink: true }), 'background: #f1ece0')
has('素净底色', printCss({ ...two, ink: false }), 'background: #ffffff')

// 完整文档：标题被转义、带 article、带样式
const doc = buildPrintDocument('我的 <标题> & 笔记', '<p>正文</p>', two)
has('转义标题', doc, '我的 &lt;标题&gt; &amp; 笔记')
has('标题节点', doc, 'class="print-title"')
has('标题节点', doc, 'class="print-title"')
has('样式在 head', doc, '<style>')
has('正文进去', doc, '<p>正文</p>')
has('不是空文档', doc.slice(0, 15), '<!doctype html>')

// 分页几何：A4 竖版，内容区 = 纸宽 - 2*边距，换成 px（96dpi）
const box = pageBox(two)
has('内容宽 ± 2px 余量', box.contentW.toFixed(0), String(Math.round((148 - 24) * 96 / 25.4 - 2)))
has('纸张宽 A5', box.paperW.toFixed(0), String(Math.round(148 * 96 / 25.4)))
has('内容高 < 纸高', box.contentH < box.paperH, true)

// 分页版式：固定页高 + 每页分栏 + 纸张壳
const paged = buildPagedDocument('<div class="print-sheets"><div class="print-sheet"><div class="print-page"><p>x</p></div></div></div>', two)
has('分页容器', paged, 'print-sheet')
has('每页一栏', css2, 'column-count: 2')
has('整版流固定页高', css2, 'height: ' + box.contentH.toFixed(2) + 'px')
has('整版流宽度 = 内容宽', css2, 'width: ' + box.contentW.toFixed(2) + 'px')
has('窗口按页平移', css2, 'translateX(var(--page-x, 0))')
has('窗口裁切', css2, 'overflow: hidden')
has('打印分页', paged, 'break-after: page')
has('预览纸张阴影', paged, 'box-shadow:')
has('打印时隐藏页码', paged, '.print-sheet-num { display: none !important; }')

console.log(`test-print: ${ok} 项断言通过`)
