import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { collectParagraphs } from '../app/editorText'
import { jumpToNth } from '../app/docUtils'
import { download } from '../app/exportUtils'
import { storage } from '../core/storage'
import {
  CARD_KINDS,
  MAX_CARDS,
  cardsToMarkdown,
  cleanCard,
  filterCards,
  mentionCounts,
  newCardId,
  parseList,
  type Card,
} from '../core/cards'
import { toast } from './toast'

interface Props {
  editor: Editor | null
  /** 卡片有变动时通知外面（悬停提示 / 体检要用最新的） */
  onChange: (cards: Card[]) => void
  onClose: () => void
}

const EMPTY = { id: '', name: '', kind: '人物', aliases: '', wrongs: '', note: '' }

/**
 * 设定集：整个文档库共用的人物 / 地点 / 物品卡片。
 * 写到名字时鼠标停上去就能看到卡片；「容易写错的写法」会并进文稿体检。
 */
export default function CardsPanel({ editor, onChange, onClose }: Props) {
  const [cards, setCards] = useState<Card[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const [onlyHere, setOnlyHere] = useState(false)
  const [form, setForm] = useState<typeof EMPTY | null>(null)
  const [here, setHere] = useState<Map<string, number>>(new Map())

  useEffect(() => {
    let alive = true
    void (storage.cards?.() ?? Promise.resolve([])).then((l) => {
      if (!alive) return
      setCards(l)
      setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [])

  // 本篇里出现了哪些卡（几次）
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const compute = () => {
      if (editor.isDestroyed) return
      const { texts } = collectParagraphs(editor)
      setHere(new Map(mentionCounts(texts, cards).map((x) => [x.card.id, x.count])))
    }
    compute()
    let t: number | undefined
    const onUpdate = () => {
      window.clearTimeout(t)
      t = window.setTimeout(compute, 900)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      window.clearTimeout(t)
    }
  }, [editor, cards])

  const persist = useCallback(
    async (next: Card[]) => {
      await storage.setCards?.(next)
      setCards(next)
      onChange(next)
    },
    [onChange],
  )

  const save = async () => {
    if (!form) return
    const cleaned = cleanCard({
      id: form.id || newCardId(),
      name: form.name,
      kind: form.kind,
      aliases: parseList(form.aliases, form.name.trim()),
      wrongs: parseList(form.wrongs, form.name.trim()),
      note: form.note,
      created: cards.find((c) => c.id === form.id)?.created ?? Date.now(),
    })
    if (!cleaned) {
      toast.error('名字不能为空')
      return
    }
    if (!form.id && cards.length >= MAX_CARDS) {
      toast.error('卡片太多了', `最多 ${MAX_CARDS} 张`)
      return
    }
    if (cards.some((c) => c.id !== cleaned.id && c.name === cleaned.name)) {
      toast.error('已经有同名的卡片了', cleaned.name)
      return
    }
    try {
      await persist(form.id ? cards.map((c) => (c.id === cleaned.id ? cleaned : c)) : [...cards, cleaned])
      setForm(null)
    } catch (err) {
      toast.error('保存失败', String(err).slice(0, 120))
    }
  }

  const remove = async (c: Card) => {
    try {
      await persist(cards.filter((x) => x.id !== c.id))
      setForm(null)
    } catch (err) {
      toast.error('删除失败', String(err).slice(0, 120))
    }
  }

  const shown = useMemo(() => {
    let l = filterCards(cards, q, kind)
    if (onlyHere) l = l.filter((c) => here.has(c.id))
    return l
  }, [cards, q, kind, onlyHere, here])

  return (
    <aside className="drawer">
      <div className="drawer-head">
        <div style={{ minWidth: 0 }}>
          <div className="drawer-title">设定集</div>
          <div className="drawer-sub">{cards.length} 张 · 写到名字时鼠标停上去就能看</div>
        </div>
        <button className="btn ghost icon" onClick={onClose} title="关闭">
          ×
        </button>
      </div>

      {form ? (
        <div className="cd-form">
          <input className="dr-input" placeholder="名字" value={form.name} maxLength={30} autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <div className="cd-kinds">
            {CARD_KINDS.map((k) => (
              <button key={k} className={'lint-chip' + (form.kind === k ? ' on' : '')} onClick={() => setForm({ ...form, kind: k })}>
                {k}
              </button>
            ))}
          </div>
          <input className="dr-input" placeholder="别称（逗号分隔，如：张真人、老张）" value={form.aliases} onChange={(e) => setForm({ ...form, aliases: e.target.value })} />
          <input className="dr-input" placeholder="容易写错的写法（逗号分隔，体检会提醒）" value={form.wrongs} onChange={(e) => setForm({ ...form, wrongs: e.target.value })} />
          <textarea className="lint-terms-box" placeholder="一句话设定：外貌、性格、身份、和谁什么关系……" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          <div className="dr-actions">
            <button className="btn primary" onClick={() => void save()}>
              保存
            </button>
            <button className="btn ghost" onClick={() => setForm(null)}>
              取消
            </button>
            {form.id && (
              <button className="btn ghost" onClick={() => void remove(cards.find((c) => c.id === form.id)!)}>
                删除
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="dr-new">
            <input className="dr-input" placeholder="搜名字 / 别称 / 设定" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="btn" onClick={() => setForm({ ...EMPTY })}>
              ＋ 新卡
            </button>
          </div>
          <div className="lint-chips">
            {['all', ...CARD_KINDS].map((k) => (
              <button key={k} className={'lint-chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>
                {k === 'all' ? '全部' : k}
              </button>
            ))}
            <button className={'lint-chip' + (onlyHere ? ' on' : '')} onClick={() => setOnlyHere((v) => !v)} title="只看这一篇里出现的">
              本篇出现 {here.size}
            </button>
          </div>
          <div className="drawer-list">
            {loading && <div className="empty-hint">读取中…</div>}
            {!loading && !cards.length && (
              <div className="empty-hint">
                还没有设定卡。
                <br />
                给主角、配角、地名建几张，
                <br />
                写到时鼠标停在名字上就能看。
              </div>
            )}
            {shown.map((c) => (
              <div key={c.id} className="commit dr-item">
                <button
                  className="dr-hit"
                  onClick={() => editor && !editor.isDestroyed && jumpToNth(editor, c.name, 0)}
                  title="跳到本篇里第一次出现的地方"
                >
                  <div className="row">
                    <span className="hash lint-kind">{c.kind}</span>
                    <span className="lint-text">{c.name}</span>
                    {here.has(c.id) && <span className="when">本篇 ×{here.get(c.id)}</span>}
                  </div>
                  <div className="msg">
                    {c.aliases.length ? `又称 ${c.aliases.join('、')} · ` : ''}
                    {c.note || '（还没写设定）'}
                  </div>
                </button>
                <button
                  className="btn ghost lint-fix"
                  onClick={() =>
                    setForm({ id: c.id, name: c.name, kind: c.kind, aliases: c.aliases.join('、'), wrongs: c.wrongs.join('、'), note: c.note })
                  }
                >
                  编辑
                </button>
              </div>
            ))}
          </div>
          {cards.length > 0 && (
            <div className="dr-actions">
              <button
                className="btn ghost"
                onClick={() => {
                  download('设定集.md', cardsToMarkdown(cards), 'text/markdown')
                  toast.success('已导出', '设定集.md')
                }}
              >
                导出 Markdown
              </button>
            </div>
          )}
        </>
      )}
    </aside>
  )
}
