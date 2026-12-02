import { useEffect, useMemo, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { download } from '../app/exportUtils'
import { safeFileName } from '../core/markdown'
import {
  loadPublishOptions,
  publishChars,
  savePublishOptions,
  toPublishText,
  type PublishOptions,
} from '../core/publishText'
import { toast } from './toast'

interface Props {
  editor: Editor | null
  title: string
  onClose: () => void
}

/**
 * 网文发布格式：贴进起点 / 晋江 / 番茄这类作者后台用的纯文本。
 * 去掉 Markdown 标记、每段两个全角空格缩进、段间空不空行随平台选。
 */
export default function PublishDialog({ editor, title, onClose }: Props) {
  const [opts, setOpts] = useState<PublishOptions>(() => loadPublishOptions())

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const text = useMemo(
    () => (editor && !editor.isDestroyed ? toPublishText(editor.getJSON(), title, opts) : ''),
    [editor, title, opts],
  )
  const chars = publishChars(text)

  const set = <K extends keyof PublishOptions>(k: K, v: boolean) => {
    const next = { ...opts, [k]: v }
    setOpts(next)
    savePublishOptions(next)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('已复制', `${chars} 字，可以直接贴进作者后台`)
      onClose()
    } catch (err) {
      toast.error('复制失败', String(err).slice(0, 120))
    }
  }

  const save = () => {
    const name = `${safeFileName(title || '未命名')}.txt`
    download(name, text, 'text/plain')
    toast.success('已保存', name)
    onClose()
  }

  const rows: { k: keyof PublishOptions; label: string }[] = [
    { k: 'withTitle', label: '第一行放标题（当章节名）' },
    { k: 'indent', label: '每段首行缩进两个全角空格' },
    { k: 'blankLine', label: '段与段之间空一行' },
    { k: 'normalize', label: '顺手规范标点（全角、省略号、破折号、引号）' },
  ]

  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal pb" role="dialog" aria-label="网文发布格式">
        <h3>网文发布格式</h3>
        {rows.map((r) => (
          <label className="ts-row" key={r.k}>
            <input type="checkbox" checked={opts[r.k]} onChange={(e) => set(r.k, e.target.checked)} />
            <span className="ts-name">{r.label}</span>
          </label>
        ))}
        <textarea className="pb-preview" readOnly value={text} spellCheck={false} />
        <div className="rk-hint">共 {chars} 字（不含空白）。原文不会被改动。</div>
        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn" onClick={save} disabled={!text}>
            保存为 .txt
          </button>
          <button className="btn primary" onClick={() => void copy()} disabled={!text}>
            复制
          </button>
        </div>
      </div>
    </div>
  )
}
