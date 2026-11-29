import { useCallback, useEffect, useMemo, useState } from 'react'
import { storage } from '../core/storage'
import type { Doc } from '../core/types'
import { docToMarkdown } from '../core/markdown'
import { parseDocument } from '../core/md-parse'
import { lineDiff } from '../core/lineDiff'
import {
  adopt,
  cleanName,
  countChars,
  defaultName,
  diffStat,
  newDraftId,
  whyNotAdd,
  type Draft,
} from '../core/drafts'
import { formatWhen } from '../core/time'
import { toast } from './toast'

interface Props {
  doc: Doc
  onClose: () => void
  /** 采纳后文件已经写好，调用方重新打开这一篇即可 */
  onAdopted: () => void
}

/**
 * 平行稿：想试另一种开头 / 另一个结局，又舍不得丢现在这一版。
 * 另存一份，随时对比（逐行）、采纳；采纳前会自动把当前版本留成一份，所以永远能回头。
 */
export default function DraftsDrawer({ doc, onClose, onAdopted }: Props) {
  const [list, setList] = useState<Draft[]>([])
  const [loading, setLoading] = useState(true)
  const [currentMd, setCurrentMd] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [busy, setBusy] = useState(false)

  /** 当前版本以磁盘上已保存的为准；没有原文接口（浏览器模式）就用编辑器里的内容转一份 */
  const readCurrent = useCallback(async (): Promise<string> => {
    try {
      const raw = await storage.raw?.(doc.id)
      if (typeof raw === 'string') return raw
    } catch {
      /* 退回下面那条 */
    }
    return docToMarkdown(doc.content, doc.title)
  }, [doc])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [l, cur] = await Promise.all([storage.drafts?.(doc.id) ?? Promise.resolve([]), readCurrent()])
      setList([...l].sort((a, b) => b.created - a.created))
      setCurrentMd(cur)
    } catch (err) {
      toast.error('读取平行稿失败', String(err))
    } finally {
      setLoading(false)
    }
  }, [doc.id, readCurrent])

  useEffect(() => {
    void load()
  }, [load])

  const persist = useCallback(
    async (next: Draft[]) => {
      await storage.setDrafts?.(doc.id, next)
      setList([...next].sort((a, b) => b.created - a.created))
    },
    [doc.id],
  )

  const fork = useCallback(async () => {
    setBusy(true)
    try {
      const md = await readCurrent()
      const why = whyNotAdd(md, list)
      if (why) {
        toast.error('不能新增', why)
        return
      }
      const d: Draft = { id: newDraftId(), name: cleanName(name, list), created: Date.now(), md }
      await persist([...list, d])
      setCurrentMd(md)
      setName('')
      setActiveId(d.id)
      toast.success('已另存为平行稿', d.name)
    } catch (err) {
      toast.error('另存失败', String(err))
    } finally {
      setBusy(false)
    }
  }, [list, name, persist, readCurrent])

  const active = list.find((d) => d.id === activeId) ?? null
  const rows = useMemo(() => (active ? lineDiff(currentMd, active.md) : []), [active, currentMd])

  const doAdopt = useCallback(async () => {
    if (!active) return
    setBusy(true)
    try {
      const cur = await readCurrent()
      const r = adopt(list, active.id, cur)
      if (!r) return
      await persist(r.list)
      // 标题沿用当前的：采纳的是「写法」，不该顺手把文件改名
      const parsed = parseDocument(r.md)
      await storage.put({ ...doc, content: parsed.doc })
      toast.success('已采纳', `「${active.name}」成了当前版本，原来的留在了列表里`)
      setConfirming(false)
      onAdopted()
    } catch (err) {
      toast.error('采纳失败', String(err))
    } finally {
      setBusy(false)
    }
  }, [active, doc, list, onAdopted, persist, readCurrent])

  const doRemove = useCallback(async () => {
    if (!active) return
    setBusy(true)
    try {
      await persist(list.filter((d) => d.id !== active.id))
      setActiveId(null)
      setConfirming(false)
    } catch (err) {
      toast.error('删除失败', String(err))
    } finally {
      setBusy(false)
    }
  }, [active, list, persist])

  const doRename = useCallback(async () => {
    if (!renaming) return
    const next = list.map((d) => (d.id === renaming ? { ...d, name: cleanName(renameText, list.filter((x) => x.id !== renaming)) } : d))
    setRenaming(null)
    try {
      await persist(next)
    } catch (err) {
      toast.error('改名失败', String(err))
    }
  }, [list, persist, renameText, renaming])

  return (
    <aside className="drawer">
      <div className="drawer-head">
        <div style={{ minWidth: 0 }}>
          <div className="drawer-title">平行稿</div>
          <div className="drawer-sub" title={doc.title}>
            {doc.title}
          </div>
        </div>
        <button className="btn ghost icon" onClick={onClose} title="关闭">
          ×
        </button>
      </div>

      <div className="dr-new">
        <input
          className="dr-input"
          value={name}
          maxLength={40}
          placeholder={defaultName(list)}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !busy && void fork()}
        />
        <button className="btn" disabled={busy} onClick={() => void fork()} title="把当前这一版存成一份平行稿，之后可以放心去改正文">
          ＋ 存当前版本
        </button>
      </div>

      <div className="drawer-list">
        {loading && <div className="empty-hint">读取中…</div>}
        {!loading && !list.length && (
          <div className="empty-hint">
            还没有平行稿。
            <br />
            想试另一种写法前，先把现在这一版存下来，
            <br />
            再放心去改；不满意随时采纳回来。
          </div>
        )}
        {list.map((d) => {
          const st = diffStat(currentMd, d.md)
          const on = d.id === activeId
          return (
            <div key={d.id} className={'commit dr-item' + (on ? ' on' : '')}>
              <button
                className="dr-hit"
                onClick={() => {
                  setActiveId(on ? null : d.id)
                  setConfirming(false)
                }}
              >
                <div className="row">
                  {renaming === d.id ? (
                    <input
                      className="dr-input"
                      autoFocus
                      value={renameText}
                      maxLength={40}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenameText(e.target.value)}
                      onKeyDown={(e) => {
                        e.stopPropagation()
                        if (e.key === 'Enter') void doRename()
                        if (e.key === 'Escape') setRenaming(null)
                      }}
                      onBlur={() => void doRename()}
                    />
                  ) : (
                    <span className="hash dr-name">{d.name}</span>
                  )}
                  <span className="when">{formatWhen(d.created)}</span>
                </div>
                <div className="msg">
                  {countChars(d.md)} 字 ·{' '}
                  {st.same ? '和当前一样' : `比当前 +${st.added} / −${st.removed} 行`}
                </div>
              </button>
            </div>
          )
        })}
      </div>

      {active && (
        <div className="drawer-detail dr-detail">
          <div className="dr-actions">
            {confirming ? (
              <>
                <span className="dr-warn">当前版本会先留成一份「采纳前」，确定？</span>
                <button className="btn primary" disabled={busy} onClick={() => void doAdopt()}>
                  确定采纳
                </button>
                <button className="btn ghost" onClick={() => setConfirming(false)}>
                  取消
                </button>
              </>
            ) : (
              <>
                <button className="btn primary" disabled={busy} onClick={() => setConfirming(true)}>
                  采纳为当前版本
                </button>
                <button
                  className="btn ghost"
                  onClick={() => {
                    setRenaming(active.id)
                    setRenameText(active.name)
                  }}
                >
                  改名
                </button>
                <button className="btn ghost" disabled={busy} onClick={() => void doRemove()}>
                  删除
                </button>
              </>
            )}
          </div>
          <div className="conflict-legend">
            <span className="lg mine">− 当前版本</span>
            <span className="lg disk">+ 这份平行稿</span>
          </div>
          <pre className="conflict-diff dr-diff">
            {rows.map((r, i) =>
              r.kind === 'cut' ? (
                <div key={i} className="dl cut">
                  {r.text}
                </div>
              ) : (
                <div key={i} className={`dl ${r.kind}`}>
                  <span className="dl-mark">{r.kind === 'mine' ? '−' : r.kind === 'disk' ? '+' : ' '}</span>
                  <span className="dl-text">{r.text || ' '}</span>
                </div>
              ),
            )}
          </pre>
        </div>
      )}
    </aside>
  )
}
