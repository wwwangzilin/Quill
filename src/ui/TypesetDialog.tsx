import { useEffect, useMemo, useState } from 'react'
import type { Editor } from '@tiptap/react'
import {
  RULE_LABEL,
  loadOptions,
  saveOptions,
  typesetDoc,
  type BlankMode,
  type QuoteStyle,
  type RuleId,
  type TypesetOptions,
} from '../core/typeset'
import { toast } from './toast'

interface Props {
  editor: Editor | null
  onClose: () => void
}

const BOOL_RULES: RuleId[] = ['fullwidth', 'ellipsis', 'dash', 'trimEnd', 'stripIndent', 'spaceCjk']

/**
 * 排版整理：先告诉你每条规则会改多少处，确认后一次改完。
 * 改完是一步编辑，Ctrl+Z 能整体撤回。
 */
export default function TypesetDialog({ editor, onClose }: Props) {
  const [opts, setOpts] = useState<TypesetOptions>(() => loadOptions())

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // 预览：对当前内容试算一遍（选项一变就重算；文章很长时也只是遍历一次文字）
  const preview = useMemo(
    () => (editor && !editor.isDestroyed ? typesetDoc(editor.getJSON(), opts) : null),
    [editor, opts],
  )

  const set = <K extends keyof TypesetOptions>(k: K, v: TypesetOptions[K]) => {
    const next = { ...opts, [k]: v }
    setOpts(next)
    saveOptions(next)
  }

  const apply = () => {
    if (!editor || editor.isDestroyed || !preview || preview.total === 0) return
    editor.chain().focus().setContent(preview.doc, { emitUpdate: true }).run()
    toast.success('排版整理完成', `共改了 ${preview.total} 处，Ctrl+Z 可以撤回`)
    onClose()
  }

  const n = (k: RuleId) => preview?.stats[k] ?? 0
  const badge = (k: RuleId) => (n(k) > 0 ? <span className="ts-n">{n(k)} 处</span> : <span className="ts-n zero">无</span>)

  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ts" role="dialog" aria-label="排版整理">
        <h3>排版整理</h3>
        <p className="rk-hint">勾上想要的规则，右边是这篇会改多少处。代码块和行内代码不会动。</p>

        {BOOL_RULES.map((k) => (
          <label className="ts-row" key={k}>
            <input type="checkbox" checked={opts[k] as boolean} onChange={(e) => set(k, e.target.checked as never)} />
            <span className="ts-name">{RULE_LABEL[k]}</span>
            {opts[k] && badge(k)}
          </label>
        ))}

        <div className="ts-row">
          <span className="ts-name">引号</span>
          <select value={opts.quotes} onChange={(e) => set('quotes', e.target.value as QuoteStyle)}>
            <option value="off">不动</option>
            <option value="curly">直引号 → “ ”</option>
            <option value="corner">全部改成 「 」『 』</option>
          </select>
          {opts.quotes !== 'off' && badge('quotes')}
        </div>
        <div className="ts-row">
          <span className="ts-name">空段落</span>
          <select value={opts.blank} onChange={(e) => set('blank', e.target.value as BlankMode)}>
            <option value="off">不动</option>
            <option value="collapse">连续的只留一个</option>
            <option value="remove">全部删掉</option>
          </select>
          {opts.blank !== 'off' && badge('blank')}
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={!preview || preview.total === 0} onClick={apply}>
            {preview && preview.total > 0 ? `整理（共 ${preview.total} 处）` : '没有需要整理的'}
          </button>
        </div>
      </div>
    </div>
  )
}
