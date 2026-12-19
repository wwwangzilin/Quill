import { useEffect, useMemo, useState } from 'react'
import type { Editor } from '@tiptap/react'
import {
  DEFAULT_PRINT,
  PRINT_LIMITS,
  buildPagedDocument,
  normalizePrintOptions,
  pageBox,
  printCss,
  type PrintOptions,
  type PrintPaper,
} from '../core/print'
import { isInk, readTheme } from '../core/theme'
import { paginatePrint } from './printPaginate'

interface Props {
  title: string
  editor: Editor | null
  onClose: () => void
}

const KEY = 'quill-print-options'

function loadOptions(ink: boolean): PrintOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null')
    return normalizePrintOptions({ ...(raw || {}), ink })
  } catch {
    return { ...DEFAULT_PRINT, ink }
  }
}

/**
 * 打印预览（导出 PDF）。
 *
 * 以前直接 `window.print()`：侧栏、设置栏、toast 全被一起打印出来。
 * 现在先在这里看到「纸面」的样子，确认无误再交给系统打印 ——
 * 只打印正文，能调分栏 / 字号 / 行距 / 页边距 / 纸张。
 */
export default function PrintDialog({ title, editor, onClose }: Props) {
  const ink = isInk(readTheme())
  const [opts, setOpts] = useState<PrintOptions>(() => loadOptions(ink))
  const body = useMemo(() => (editor && !editor.isDestroyed ? editor.getHTML() : ''), [editor])
  // 分页在屏幕上要自己量：页数、每页放哪些块都由 paginatePrint 算好
  const paged = useMemo(() => paginatePrint(title, body, opts), [title, body, opts])
  const doc = useMemo(() => buildPagedDocument(paged.sheetsHtml, opts), [paged, opts])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // 只改 @page 的 size 需要知道纸张；这里把选项存起来下次接着用
  const set = <K extends keyof PrintOptions>(k: K, v: PrintOptions[K]) => {
    const next = normalizePrintOptions({ ...opts, [k]: v })
    setOpts(next)
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...next, ink: undefined }))
    } catch {
      /* 忽略存储失败 */
    }
  }

  const print = () => {
    // 把预览用的那份完整文档里的 <style> 与 <article> 塞进当前页面的 #quill-print，
    // 打印时用 @media print 把应用外壳全部藏掉（见 CSS 47-print.css）。
    const host = document.createElement('div')
    host.id = 'quill-print'
    // 打印用与预览同一份分页结果：预览里几页、每页排在哪，打出来就一样
    host.innerHTML =
      `<style>${printCss(opts)}\n@media screen { #quill-print { display: none } }</style>` +
      paged.sheetsHtml
    document.body.appendChild(host)

    const cleanup = () => {
      host.remove()
      window.removeEventListener('afterprint', cleanup)
    }
    window.addEventListener('afterprint', cleanup)
    // 少部分 Print 实现不触发 afterprint，兜底 30 秒后删
    window.setTimeout(cleanup, 30000)
    window.setTimeout(() => window.print(), 80)
  }

  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal pd" role="dialog" aria-label="打印预览">
        <div className="pd-head">
          <h3>打印预览</h3>
          <button className="btn ghost icon" onClick={onClose} title="关闭 (Esc)">
            ✕
          </button>
        </div>
        <p className="rk-hint">只打印正文，不含侧栏、设置栏与提示。选好版式后点「打印」。</p>

        <div className="pd-body">
          <div className="pd-paper">
            <iframe
              className="pd-frame"
              title="打印预览"
              srcDoc={doc}
              onLoad={(e) => {
                // 纸比预览框宽时等比缩小，不用横向滚动看「半页」
                const fr = e.currentTarget
                const d = fr.contentDocument
                const sheets = d?.querySelector('.print-sheets') as HTMLElement | null
                if (!sheets) return
                // 留 20px 给滚动条，免得差几像素出横向滚动
                const need = pageBox(opts).paperW + 24
                sheets.style.zoom = String(Math.min(1, Math.max(0.4, (fr.clientWidth - 20) / need)))
              }}
            />
            <div className="pd-pages">{paged.pages} 页</div>
          </div>

          <div className="pd-controls">
            <label className="pd-row">
              <span>分栏</span>
              <div className="pd-seg">
                <button className={opts.columns === 1 ? 'on' : ''} onClick={() => set('columns', 1)}>
                  单栏
                </button>
                <button className={opts.columns === 2 ? 'on' : ''} onClick={() => set('columns', 2)}>
                  双栏
                </button>
              </div>
            </label>

            <label className="pd-row">
              <span>
                字号 <i>{opts.fontSize}px</i>
              </span>
              <input
                type="range"
                min={PRINT_LIMITS.fontSize[0]}
                max={PRINT_LIMITS.fontSize[1]}
                step={1}
                value={opts.fontSize}
                onChange={(e) => set('fontSize', Number(e.target.value))}
              />
            </label>

            <label className="pd-row">
              <span>
                行距 <i>{opts.lineHeight.toFixed(2)}</i>
              </span>
              <input
                type="range"
                min={PRINT_LIMITS.lineHeight[0]}
                max={PRINT_LIMITS.lineHeight[1]}
                step={0.05}
                value={opts.lineHeight}
                onChange={(e) => set('lineHeight', Number(e.target.value))}
              />
            </label>

            <label className="pd-row">
              <span>
                页边距 <i>{opts.marginMm}mm</i>
              </span>
              <input
                type="range"
                min={PRINT_LIMITS.marginMm[0]}
                max={PRINT_LIMITS.marginMm[1]}
                step={1}
                value={opts.marginMm}
                onChange={(e) => set('marginMm', Number(e.target.value))}
              />
            </label>

            <label className="pd-row">
              <span>纸张</span>
              <select value={opts.paper} onChange={(e) => set('paper', e.target.value as PrintPaper)}>
                <option value="A4">A4</option>
                <option value="A5">A5</option>
                <option value="Letter">Letter</option>
              </select>
            </label>

            <p className="pd-note">
              要在系统窗口里选「Microsoft Print to PDF」才能得到 PDF 文件。分栏在窄纸上会比较挤，可把字号调小。
            </p>
          </div>
        </div>

        <div className="pd-actions">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={print} disabled={!editor || editor.isDestroyed}>
            打印
          </button>
        </div>
      </div>
    </div>
  )
}
