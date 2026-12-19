import { useCallback, type RefObject } from 'react'
import type { JSONContent, Editor } from '@tiptap/core'
import { toast } from '../ui/toast'
import { importMarkdown, isDesktop, readMarkdownFolder, readPathsAsDocs } from '../core/desktop'
import { docToMarkdown, safeFileName } from '../core/markdown'
import { checkImports } from '../core/fingerprint'
import { chapterFiles } from '../core/splitExport'
import { makeZip, safeName } from '../core/zip'
import type { Doc } from '../core/types'
import { docToDocx } from '../core/docx'
import { download, downloadBytes, buildStandaloneHtml } from './exportUtils'
import { isInk, readTheme } from '../core/theme'

/**
 * 导出（Markdown / HTML / PDF / JSON / 富文本）与导入（文件夹 / 文本文件 / 拖入路径）。
 */
export function useExportImport(opts: {
  docRef: RefObject<Doc | null>
  liveRef: RefObject<{ title: string; content: JSONContent } | null>
  editorRef: RefObject<Editor | null>
  refreshDocs: () => Promise<void>
  /** 打开打印预览对话框；没传就退回旧的直接打印 */
  onPrint?: () => void
}) {
  const { docRef, liveRef, editorRef, refreshDocs, onPrint } = opts

  /** 复制为富文本：保留标题、列表与强调格式，可直接粘贴到 Word / 公众号 */
  const copyRichText = useCallback(async () => {
    const ed = editorRef.current
    if (!ed || ed.isDestroyed) {
      toast.info('请先打开一篇文档')
      return
    }
    try {
      const html = ed.getHTML()
      const text = ed.getText()
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ])
      toast.success('已复制为富文本', '粘贴到 Word、公众号等编辑器仍保留格式')
    } catch (err) {
      toast.error('复制失败', String(err).slice(0, 120))
    }
  }, [])

  const exportMd = useCallback(() => {
    const live = liveRef.current
    if (!live) return
    download(
      `${safeFileName(live.title)}.md`,
      docToMarkdown(live.content, live.title),
      'text/markdown',
    )
    toast.success('已导出 Markdown', `${safeFileName(live.title)}.md`)
  }, [])

  const exportJson = useCallback(() => {
    const live = liveRef.current
    if (!live || !docRef.current) return
    const payload = { ...docRef.current, title: live.title, content: live.content }
    download(`${safeFileName(live.title)}.json`, JSON.stringify(payload, null, 2), 'application/json')
  }, [])

  /** 导出单文件 HTML：样式全内联，直接发出去别人也能看 */
  const exportHtml = useCallback(() => {
    const ed = editorRef.current
    const live = liveRef.current
    if (!ed || ed.isDestroyed || !live) return
    const name = `${safeFileName(live.title)}.html`
    // 导出的外观跟着当前主题走：在水墨下写，导出的也是宣纸 / 墨夜（读者系统深色时自动换墨夜）
    const look = isInk(readTheme()) ? 'ink' : 'plain'
    download(name, buildStandaloneHtml(live.title, ed.getHTML(), look), 'text/html')
    toast.success('已导出 HTML', name)
  }, [])

  /** 导出 Word：自己拼的 .docx（zip + XML），不引依赖。图片以占位符代替，见 core/docx.ts */
  const exportDocx = useCallback(() => {
    const live = liveRef.current
    if (!live) return
    try {
      const name = `${safeFileName(live.title)}.docx`
      downloadBytes(
        name,
        docToDocx(live.content, live.title),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      )
      toast.success('已导出 Word', `${name} · 图片以占位符代替`)
    } catch (err) {
      toast.error('导出 Word 失败', String(err).slice(0, 120))
    }
  }, [])

  /**
   * 导出 PDF：走系统打印，在打印机列表里选「Microsoft Print to PDF」。
   * 不引 jsPDF 那一类库 —— 它们是截图拼的，中文和排版都会糊；
   * 系统打印出的是矢量文本，还能选中复制。
   */
  const exportPdf = useCallback(() => {
    if (!docRef.current) return
    if (onPrint) {
      onPrint()
      return
    }
    toast.info('在系统打印窗口中选择「Microsoft Print to PDF」', '导出 PDF')
    window.setTimeout(() => window.print(), 120)
  }, [onPrint])

  /** 按章拆分导出：一章一个 .md，打成 zip（往投稿平台逐章粘贴用） */
  const exportChapters = useCallback(() => {
    const live = liveRef.current
    if (!live) return void toast.info('请先打开一篇文档')
    const files = chapterFiles(live.content, live.title)
    if (files.length < 2) return void toast.info('没认出章节', '需要用标题（# / ##）或「第N章」分出至少两章')
    const enc = new TextEncoder()
    const zip = makeZip(files.map((f) => ({ name: f.name, data: enc.encode(f.markdown) })))
    const url = URL.createObjectURL(new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${safeName(live.title, 30)}-分章.zip`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 4000)
    toast.success('已按章导出', `共 ${files.length} 个文件`)
  }, [])

  /** 把选出来的文件真正导进去 —— .txt 在读的时候就已经转成 Markdown 了 */
  const runImport = useCallback(
    async (files: FileList | File[] | null) => {
      if (!files || !files.length) return
      try {
        const items = await readMarkdownFolder(files)
        if (!items.length) {
          toast.info('未找到可导入的文本文件', '支持 .md / .markdown / .txt / .epub')
          return
        }
        const n = await importMarkdown(items)
        await refreshDocs()
        let dups: ReturnType<typeof checkImports> = []
        try {
          dups = checkImports(items)
        } catch {
          /* 查重只是提醒，出错不影响导入 */
        }
        if (dups.length) {
          const d = dups[0]
          toast.info(
            `《${d.title}》和《${d.like}》很像（${Math.round(d.score * 100)}%）`,
            dups.length > 1 ? `另外还有 ${dups.length - 1} 本疑似重复，可以去书架看看是不是导重了` : '可能是同一本书的不同版本，导重了的话删掉一份就好',
          )
        }
        toast.success(`已导入 ${n} 篇文档`, '同名文件自动加序号，不会覆盖；EPUB 按整本书导入，每章一个二级标题')
      } catch (err) {
        toast.error('导入失败', String(err).slice(0, 120))
      }
    },
    [refreshDocs],
  )

  /**
   * 打开系统的文件选择框。
   * dir = true 选整个文件夹（搬 Obsidian / Notion 的库），false 挑几个文件。
   */
  const pickFiles = useCallback(
    (dir: boolean) => {
      if (!isDesktop()) {
        toast.info('导入功能仅在桌面版可用')
        return
      }
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      if (dir) {
        input.setAttribute('webkitdirectory', '')
        input.setAttribute('directory', '')
      } else {
        input.accept = '.txt,.text,.md,.markdown,.epub,text/plain,application/epub+zip'
      }
      input.onchange = () => void runImport(input.files)
      input.click()
    },
    [runImport],
  )

  /** 选一个文件夹，把里面的 Markdown 全搬进来（Obsidian / Notion 导出的就是这种） */
  const importFolder = useCallback(() => pickFiles(true), [pickFiles])

  /** 挑几个文本文件导进来；.txt 会自动识别编码并转成 Markdown */
  const importFiles = useCallback(() => pickFiles(false), [pickFiles])

  /**
   * 拖进来的文件路径 → 导入成新文档。
   *
   * 桌面版拖拽走的是 Tauri 原生事件，给的是磁盘路径（不是 File 对象），
   * 所以这条和上面那几个入口不是一回事，得单独接。
   */
  const importPaths = useCallback(
    async (paths: string[]): Promise<boolean> => {
      try {
        const items = await readPathsAsDocs(paths)
        if (!items.length) {
          toast.info('不支持的文件类型', '仅支持 .md / .markdown / .txt / .epub')
          return false
        }
        const n = await importMarkdown(items)
        await refreshDocs()
        toast.success(`已导入 ${n} 篇文档`, '同名文件自动加序号，不会覆盖；EPUB 按整本书导入，每章一个二级标题')
        return true
      } catch (err) {
        toast.error('导入失败', String(err).slice(0, 120))
        return false
      }
    },
    [refreshDocs],
  )

  return {
    copyRichText,
    exportMd,
    exportJson,
    exportHtml,
    exportDocx,
    exportPdf,
    runImport,
    importFolder,
    importFiles,
    exportChapters,
    importPaths,
  }
}
