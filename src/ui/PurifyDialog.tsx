import { useEffect, useMemo, useState } from 'react'
import {
  PRESETS,
  compileRule,
  countHits,
  newRuleId,
  ruleFromPreset,
  validateRule,
  type PurifyMode,
  type PurifyRule,
} from '../core/purify'

interface Props {
  open: boolean
  docId: string
  rules: PurifyRule[]
  /** 用来试效果的原文（没经过任何规则）：普通文档是全文，超大文档是当前这一章 */
  sample: string
  onChange: (rules: PurifyRule[]) => void
  onClose: () => void
}

interface Draft {
  id: string | null
  find: string
  replace: string
  regex: boolean
  mode: PurifyMode
  scope: 'all' | 'book'
}

const EMPTY: Draft = { id: null, find: '', replace: '', regex: false, mode: 'dropLine', scope: 'all' }

/** 最多扫这么多行来找示例 / 统计，免得超长文档每敲一个字都卡 */
const SCAN_LINES = 30_000

const cut = (s: string, n = 46) => (s.length > n ? s.slice(0, n) + '…' : s)

/**
 * 净化规则：阅读时去掉正文里的广告 / 水印 / 错别字。只改「显示出来的」，原文一个字不动，
 * 关掉规则就恢复原样。边写边看在这本书里命中几处、命中的是哪些行 —— 写错了一眼就能看出来。
 */
export default function PurifyDialog({ open, docId, rules, sample, onChange, onClose }: Props) {
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [lazy, setLazy] = useState(draft)
  useEffect(() => {
    // 敲字停 250ms 再去扫文本
    const id = window.setTimeout(() => setLazy(draft), 250)
    return () => window.clearTimeout(id)
  }, [draft])
  useEffect(() => {
    if (open) setDraft(EMPTY)
  }, [open])

  const lines = useMemo(() => (open ? sample.split('\n', SCAN_LINES) : []), [open, sample])

  const err = draft.find ? validateRule(draft) : null
  const probe = useMemo(() => {
    if (!lazy.find || validateRule(lazy)) return null
    const c = compileRule({ ...lazy, id: 'probe', name: '', on: true, book: docId })
    if (!c) return null
    const text = lines.join('\n')
    const hits = countHits(text, [c])
    // 示例：前两条命中的行
    const ex: string[] = []
    for (const line of lines) {
      c.re.lastIndex = 0
      if (c.re.test(line)) ex.push(line.trim())
      c.re.lastIndex = 0
      if (ex.length >= 2) break
    }
    return { n: c.mode === 'dropLine' ? hits.dropped : hits.replaced, ex }
  }, [lazy, lines, docId])

  if (!open) return null

  const save = () => {
    if (!draft.find || validateRule(draft)) return
    const rule: PurifyRule = {
      id: draft.id ?? newRuleId(),
      name: '',
      find: draft.find,
      replace: draft.mode === 'dropLine' ? '' : draft.replace,
      regex: draft.regex,
      mode: draft.mode,
      scope: draft.scope,
      book: draft.scope === 'book' ? docId : undefined,
      on: draft.id ? (rules.find((r) => r.id === draft.id)?.on ?? true) : true,
    }
    onChange(draft.id ? rules.map((r) => (r.id === draft.id ? { ...rule, name: r.name } : r)) : [...rules, rule])
    setDraft(EMPTY)
  }

  const visible = rules.filter((r) => r.scope === 'all' || r.book === docId)
  const others = rules.length - visible.length

  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal pf" role="dialog" aria-label="净化规则" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="chap-rule-title">净化规则</div>
        <p className="chap-rule-help">
          阅读时去掉正文里的广告、水印、错别字。<b>只改显示出来的，原文一个字不动</b>；关掉规则就恢复原样。朗读和全书搜索也按净化后的文字走。
        </p>

        <div className="pf-list">
          {visible.length === 0 && <div className="pf-empty">还没有规则。可以从下面的常用规则里加一条，或者自己写。</div>}
          {visible.map((r) => {
            const c = compileRule({ ...r, on: true })
            const n = c ? (c.mode === 'dropLine' ? countHits(lines.join('\n'), [c]).dropped : countHits(lines.join('\n'), [c]).replaced) : 0
            return (
              <div key={r.id} className={'pf-row' + (r.on ? '' : ' off')}>
                <input
                  type="checkbox"
                  checked={r.on}
                  aria-label="启用这条规则"
                  onChange={(e) => onChange(rules.map((x) => (x.id === r.id ? { ...x, on: e.target.checked } : x)))}
                />
                <div className="pf-main">
                  <div className="pf-name">{r.name || cut(r.find)}</div>
                  <div className="pf-meta">
                    <span>{r.mode === 'dropLine' ? '删除整行' : r.replace ? `替换为「${cut(r.replace, 12)}」` : '删除文字'}</span>
                    <span>{r.scope === 'book' ? '仅本书' : '所有书'}</span>
                    {r.regex && <span>正则</span>}
                    {!c && <span className="pf-bad">规则无效</span>}
                    {c && <span>当前内容命中 {n}</span>}
                  </div>
                </div>
                <button
                  className="btn ghost mini"
                  onClick={() =>
                    setDraft({ id: r.id, find: r.find, replace: r.replace, regex: r.regex, mode: r.mode, scope: r.scope })
                  }
                >
                  编辑
                </button>
                <button className="btn ghost mini" onClick={() => onChange(rules.filter((x) => x.id !== r.id))}>
                  删除
                </button>
              </div>
            )
          })}
          {others > 0 && <div className="pf-empty">另有 {others} 条只针对别的书的规则，这里不显示。</div>}
        </div>

        <div className="pf-form">
          <div className="pf-form-title">{draft.id ? '编辑规则' : '新增规则'}</div>
          <div className="pf-grid">
            <select value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as PurifyMode })} aria-label="规则类型">
              <option value="dropLine">删除整行（含有它的那一段不显示）</option>
              <option value="replace">替换文字</option>
            </select>
            <select value={draft.scope} onChange={(e) => setDraft({ ...draft, scope: e.target.value as 'all' | 'book' })} aria-label="生效范围">
              <option value="all">对所有书生效</option>
              <option value="book">只对这本书生效</option>
            </select>
          </div>
          <input
            className={'chap-rule-input' + (err ? ' bad' : '')}
            value={draft.find}
            placeholder={draft.regex ? '要查找的正则，如 (https?://|www\\.)\\S+' : '要查找的文字，如 请记住本站网址'}
            onChange={(e) => setDraft({ ...draft, find: e.target.value })}
            spellCheck={false}
          />
          {draft.mode === 'replace' && (
            <input
              className="chap-rule-input"
              value={draft.replace}
              placeholder={draft.regex ? '替换为（留空 = 删掉；可用 $1 引用括号里的内容）' : '替换为（留空 = 删掉）'}
              onChange={(e) => setDraft({ ...draft, replace: e.target.value })}
              spellCheck={false}
            />
          )}
          <label className="pf-check">
            <input type="checkbox" checked={draft.regex} onChange={(e) => setDraft({ ...draft, regex: e.target.checked })} />
            <span>用正则表达式</span>
          </label>
          {err && <div className="chap-rule-warn">{err}</div>}
          {!err && probe && (
            <div className="pf-probe">
              <div>
                在当前内容里命中 <b>{probe.n}</b> {draft.mode === 'dropLine' ? '行' : '处'}
                {probe.n === 0 && '（没有命中，检查一下写法）'}
                {probe.n > 200 && <span className="chap-rule-warn"> · 命中很多，小心误伤正文</span>}
              </div>
              {probe.ex.map((l, i) => (
                <div key={i} className="pf-ex">{cut(l, 60)}</div>
              ))}
            </div>
          )}
          <div className="pf-actions">
            <button className="btn primary" disabled={!draft.find || Boolean(err)} onClick={save}>
              {draft.id ? '保存修改' : '添加规则'}
            </button>
            {draft.id && (
              <button className="btn ghost" onClick={() => setDraft(EMPTY)}>
                取消编辑
              </button>
            )}
          </div>
        </div>

        <div className="pf-presets">
          <div className="pf-form-title">常用规则（点一下添加）</div>
          {PRESETS.map((p) => (
            <button
              key={p.name}
              className="btn ghost mini"
              title={p.hint}
              disabled={rules.some((r) => r.find === p.find && r.mode === p.mode)}
              onClick={() => onChange([...rules, ruleFromPreset(p, 'all')])}
            >
              ＋ {p.name}
            </button>
          ))}
        </div>

        <div className="chap-rule-actions">
          <span className="grow" />
          <button className="btn ghost" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
