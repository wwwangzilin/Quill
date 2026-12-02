import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { collectParagraphs } from '../app/editorText'
import { cardTerms, mergeTerms, type Card } from '../core/cards'
import {
  LINT_LABEL,
  lintDoc,
  loadBannedText,
  loadTermsText,
  parseBanned,
  parseTerms,
  saveBannedText,
  saveTermsText,
  summarize,
  type LintIssue,
  type LintKind,
} from '../core/lint'

interface Props {
  editor: Editor | null
  /** 设定卡里「容易写错的写法」并进词表（手写词表优先） */
  cards?: Card[]
  onClose: () => void
}

interface Row extends LintIssue {
  /** 在编辑器里的绝对位置 */
  from: number
  to: number
}

function scan(ed: Editor, terms: Record<string, string>, banned: string[]): Row[] {
  const { texts, starts } = collectParagraphs(ed)
  return lintDoc(texts, terms, banned).map((i) => ({ ...i, from: starts[i.para] + i.start, to: starts[i.para] + i.end }))
}

/**
 * 文稿体检：全在本机算。点一条跳到那里，有建议的可以一键改。
 * 文档一改就（稍等一下）重新扫，所以改完一条，列表会自己更新。
 */
export default function LintPanel({ editor, cards, onClose }: Props) {
  const [rows, setRows] = useState<Row[]>([])
  const [only, setOnly] = useState<LintKind | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const [termsText, setTermsText] = useState(() => loadTermsText())
  const [termsOpen, setTermsOpen] = useState(false)
  const terms = useMemo(() => mergeTerms(parseTerms(termsText), cardTerms(cards ?? [])), [termsText, cards])
  const [bannedText, setBannedText] = useState(() => loadBannedText())
  const [bannedOpen, setBannedOpen] = useState(false)
  const banned = useMemo(() => parseBanned(bannedText), [bannedText])

  const refresh = useCallback(() => {
    if (editor && !editor.isDestroyed) setRows(scan(editor, terms, banned))
  }, [editor, terms, banned])

  useEffect(() => {
    refresh()
    if (!editor) return
    const onUpdate = () => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(refresh, 500)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      window.clearTimeout(timer.current)
    }
  }, [editor, refresh])

  const sum = useMemo(() => summarize(rows), [rows])
  const shown = only ? rows.filter((r) => r.kind === only) : rows

  const jump = (r: Row) => {
    if (!editor || editor.isDestroyed) return
    editor.chain().focus().setTextSelection({ from: r.from, to: r.to }).scrollIntoView().run()
  }

  const fixOne = (r: Row) => {
    if (!editor || editor.isDestroyed || r.fix === undefined) return
    // 文档可能在列表刷新前又变了：改之前确认那里还是原来那几个字
    if (editor.state.doc.textBetween(r.from, r.to, undefined, '￼') !== r.text) {
      refresh()
      return
    }
    editor.chain().focus().insertContentAt({ from: r.from, to: r.to }, r.fix).run()
  }

  return (
    <aside className="drawer">
      <div className="drawer-head">
        <div style={{ minWidth: 0 }}>
          <div className="drawer-title">文稿体检</div>
          <div className="drawer-sub">{rows.length ? `发现 ${rows.length} 处` : '没发现问题'}</div>
        </div>
        <button className="btn ghost icon" onClick={onClose} title="关闭">
          ×
        </button>
      </div>

      {rows.length > 0 && (
        <div className="lint-chips">
          <button className={'lint-chip' + (only === null ? ' on' : '')} onClick={() => setOnly(null)}>
            全部 {rows.length}
          </button>
          {(Object.keys(sum) as LintKind[]).map((k) => (
            <button key={k} className={'lint-chip' + (only === k ? ' on' : '')} onClick={() => setOnly(only === k ? null : k)}>
              {LINT_LABEL[k]} {sum[k]}
            </button>
          ))}
        </div>
      )}

      <div className="lint-terms">
        <button className="lint-chip" onClick={() => setTermsOpen((v) => !v)}>
          我的词表 {Object.keys(parseTerms(termsText)).length || ''} {termsOpen ? '▴' : '▾'}
        </button>
        {termsOpen && (
          <>
            <textarea
              className="lint-terms-box"
              value={termsText}
              placeholder={'一行一条：错写=正写\n张三峰=张三丰\n李铭=李明'}
              onChange={(e) => {
                setTermsText(e.target.value)
                saveTermsText(e.target.value)
              }}
              spellCheck={false}
            />
            <div className="rk-hint">人名、地名、专有名词写错时提醒你。支持 = 或 →，# 开头是注释。</div>
          </>
        )}
      </div>

      <div className="lint-terms">
        <button className="lint-chip" onClick={() => setBannedOpen((v) => !v)}>
          屏蔽词 {banned.length || ''} {bannedOpen ? '▴' : '▾'}
        </button>
        {bannedOpen && (
          <>
            <textarea
              className="lint-terms-box"
              value={bannedText}
              placeholder={'一行一个（或用逗号分隔）\n平台会卡的词写在这里'}
              onChange={(e) => {
                setBannedText(e.target.value)
                saveBannedText(e.target.value)
              }}
              spellCheck={false}
            />
            <div className="rk-hint">发布前扫一遍，命中的只提醒、不会自动替换；词表由你自己维护，只存在本机。</div>
          </>
        )}
      </div>

      <div className="drawer-list">
        {!rows.length && (
          <div className="empty-hint">
            重复字、标点、引号括号、常见错别字、超长句，
            <br />
            都在这里检查，不会发给任何服务。
          </div>
        )}
        {shown.map((r, i) => (
          <div key={`${r.from}-${r.kind}-${i}`} className="commit lint-item">
            <button className="dr-hit" onClick={() => jump(r)}>
              <div className="row">
                <span className="hash lint-kind">{LINT_LABEL[r.kind]}</span>
                <span className="lint-text">{r.text.replace(/￼/g, '↵')}</span>
              </div>
              <div className="msg">{r.message}</div>
            </button>
            {r.fix !== undefined && (
              <button className="btn ghost lint-fix" onClick={() => fixOne(r)} title={`改成「${r.fix}」`}>
                改成「{r.fix}」
              </button>
            )}
          </div>
        ))}
      </div>
    </aside>
  )
}
