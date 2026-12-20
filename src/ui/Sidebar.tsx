import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isTauri } from '../core/windows'
import { Glyph } from './Icon'
import type { JSONContent } from '@tiptap/core'
import { formatWhen, groupOf } from '../core/time'
import { storage } from '../core/storage'
import { TEMPLATES } from '../core/templates'
import Heatmap from './Heatmap'
import { useFlip } from './useFlip'
import Bookshelf3D from './Bookshelf3D'
import ShelfSorter from './ShelfSorter'
import { useSetting } from '../core/settings'
import { applyOrder, reorderVisible } from '../core/shelfOrder'
import { filterShelf, resolveGroup, shelfGroups } from '../core/shelfGroups'
import { STATUS_LIST, effectiveStatus, inStatusGroup, isStatusGroup, loadStatuses, saveStatuses, setStatus, statusGroups, type Status } from '../core/shelfStatus'
import { loadStats } from '../core/readStats'
import { usePerf } from '../core/perf'
import BrandMark from './BrandMark'
import { Icon } from './Icon'
import { activeDays, goalProgress, streakDays } from '../core/stats'
import type { DocMeta } from '../core/types'

interface Props {
  docs: DocMeta[]
  activeId: string | null
  hidden: boolean
  tags: string[]
  activeTag: string | null
  stats: Record<string, number>
  /** 每日写作目标（0 = 不设目标） */
  goal: number
  onSelect: (id: string) => void
  onCreate: (templateId: string) => void
  onDelete: (id: string) => void
  onStar: (id: string) => void
  onTagFilter: (tag: string | null) => void
  onOpenTrash: () => void
  /** 文档库：独立一页，用来浏览与筛选全部文档 */
  onOpenLibrary: () => void
  /** 右键 → 在新窗口中打开 */
  onOpenInNewWindow?: (id: string) => void
}

const ORDER = ['今天', '昨天', '七天内', '更早']

const SHELF_KEY = 'quill-sidebar-shelf'
function readShelfOpen(): boolean {
  try {
    return localStorage.getItem(SHELF_KEY) !== 'off'
  } catch {
    return true
  }
}

function plainOf(node: JSONContent | undefined): string {
  if (!node) return ''
  if (node.type === 'text') return node.text ?? ''
  return (node.content ?? []).map(plainOf).join('')
}

function snippetOf(text: string, kw: string): string {
  const idx = text.toLowerCase().indexOf(kw.toLowerCase())
  if (idx < 0) return ''
  const start = Math.max(0, idx - 14)
  const end = Math.min(text.length, idx + kw.length + 22)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

export default function Sidebar({
  docs,
  activeId,
  hidden,
  tags,
  activeTag,
  stats,
  goal,
  onSelect,
  onCreate,
  onDelete,
  onStar,
  onTagFilter,
  onOpenTrash,
  onOpenLibrary,
  onOpenInNewWindow,
}: Props) {
  const [q, setQ] = useState('')
  /** 文档右键菜单：对着哪一篇、在屏幕哪个位置 */
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null)
  useEffect(() => {
    if (!ctx) return
    const close = () => setCtx(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [ctx])
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [tplOpen, setTplOpen] = useState(false)
  const [hits, setHits] = useState<Record<string, string>>({})
  const [searching, setSearching] = useState(false)
  // 书架 ↔ 列表联动：focus 是「书架该转到哪一本」，centerId 是「书架现在正中的那本」
  const [shelfOpen, setShelfOpen] = useState(() => readShelfOpen())
  const perf = usePerf()
  const [focus, setFocus] = useState<{ id: string } | null>(activeId ? { id: activeId } : null)
  const [centerId, setCenterId] = useState<string | null>(null)
  const toggleShelf = () => {
    setShelfOpen((v) => {
      try {
        localStorage.setItem(SHELF_KEY, v ? 'off' : 'on')
      } catch {
        /* 记不住也不影响这次 */
      }
      return !v
    })
  }
  // 别处切了文档（命令面板、文档库、双链…），书架跟着转过去
  useEffect(() => {
    if (activeId) setFocus({ id: activeId })
  }, [activeId])

  const progress = goalProgress(stats, goal)
  const streak = streakDays(stats)
  const weekActive = activeDays(stats, 7)

  // 标题之外的正文搜索：防抖 260ms，逐篇扫内容
  useEffect(() => {
    const kw = q.trim()
    if (kw.length < 2) {
      setHits({})
      setSearching(false)
      return
    }
    let cancelled = false
    setSearching(true)
    const timer = window.setTimeout(async () => {
      const found: Record<string, string> = {}
      for (const d of docs) {
        if (d.title.toLowerCase().includes(kw.toLowerCase())) continue
        try {
          const doc = await storage.get(d.id)
          const text = plainOf(doc?.content)
          if (text.toLowerCase().includes(kw.toLowerCase())) {
            found[d.id] = snippetOf(text, kw)
          }
        } catch {
          /* 读不出来的跳过 */
        }
      }
      if (!cancelled) {
        setHits(found)
        setSearching(false)
      }
    }, 260)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [q, docs])

  const groups = useMemo(() => {
    const kw = q.trim().toLowerCase()
    let list = kw ? docs.filter((d) => d.title.toLowerCase().includes(kw) || hits[d.id]) : docs
    if (activeTag) list = list.filter((d) => (d.tags ?? []).includes(activeTag))
    const map = new Map<string, DocMeta[]>()
    for (const d of list) {
      const key = groupOf(d.updatedAt)
      const bucket = map.get(key)
      if (bucket) bucket.push(d)
      else map.set(key, [d])
    }
    return ORDER.filter((k) => map.has(k)).map((k) => ({ key: k, items: map.get(k)! }))
  }, [docs, q, hits, activeTag])

  const total = groups.reduce((n, g) => n + g.items.length, 0)
  // 书架上的顺序 = 列表从上到下的顺序，转书就是在列表里上下走
  const listDocs = useMemo(() => groups.flatMap((g) => g.items), [groups])
  const [groupPref, setGroupPref] = useSetting('shelfGroup', 'all')
  const [manualStatus, setManualStatus] = useState(loadStatuses)
  const statusOf = useMemo(() => {
    const books = loadStats().books
    return (id: string): Status | undefined => effectiveStatus(manualStatus[id], books[id])
    // 书架状态随文档列表刷新（读完一本后列表会更新）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualStatus, docs])
  const shelfGroupList = useMemo(
    () => [...shelfGroups(listDocs), ...statusGroups(listDocs.map((d) => d.id), statusOf)],
    [listDocs, statusOf],
  )
  const shelfGroup = resolveGroup(shelfGroupList, groupPref)
  const pickStatus = (id: string, s: Status | undefined) => {
    setManualStatus((m) => {
      const next = setStatus(m, id, s)
      saveStatuses(next)
      return next
    })
  }
  const [order, setOrder] = useSetting<string[]>('shelfOrder', [])
  const [sorting, setSorting] = useState(false)
  const shelfDocs = useMemo(() => applyOrder(isStatusGroup(shelfGroup) ? listDocs.filter((d) => inStatusGroup(shelfGroup, statusOf(d.id))) : filterShelf(listDocs, shelfGroup), order), [listDocs, shelfGroup, order, statusOf])

  // 书架正中换了一本：列表里对应那条滚进视野
  useEffect(() => {
    if (!centerId) return
    document
      .querySelector(`.doc-list [data-doc-id="${CSS.escape(centerId)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [centerId])
  const kw = q.trim()
  let stagger = 0
  const listRef = useRef<HTMLDivElement>(null)
  // 新建 / 删除 / 排序 / 换分组之后，其余文档滑过去补位
  useFlip(listRef, groups.map((g) => g.key + ':' + g.items.map((d) => d.id).join(',')).join('|'))

  return (
    <aside className={'sidebar' + (hidden ? ' hidden' : '')}>
      <div className="sidebar-head">
        <div className="new-wrap">
          <button className="btn primary" onClick={() => setTplOpen((v) => !v)}>
            ＋ 新建文档
          </button>
          {tplOpen && (
            <div className="menu tpl-menu">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  className="tpl"
                  onClick={() => {
                    setTplOpen(false)
                    onCreate(t.id)
                  }}
                >
                  <span className="glyph"><Glyph g={t.glyph} /></span>
                  <span>{t.name}</span>
                  <span className="tips">{t.hint}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="search">
          {searching ? (
            <span className="spinner" style={{ width: 11, height: 11 }} />
          ) : (
            <span style={{ color: 'var(--text-3)', fontSize: 'var(--fs-md)', display: 'inline-flex' }}><Glyph g="⌕" /></span>
          )}
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索标题或正文…"
            spellCheck={false}
          />
          {q && (
            <button className="btn ghost icon" onClick={() => setQ('')} title="清空">
              ×
            </button>
          )}
        </div>
        {tags.length > 0 && (
          <div className="tag-row">
            {activeTag && (
              <span className="tag on" onClick={() => onTagFilter(null)} title="清除筛选">
                {activeTag} ×
              </span>
            )}
            {tags
              .filter((t) => t !== activeTag)
              .map((t) => (
                <span key={t} className="tag" onClick={() => onTagFilter(t)}>
                  {t}
                </span>
              ))}
          </div>
        )}
      </div>

      {total > 0 && perf.shelf && (
        <div className={'side-shelf' + (shelfOpen ? '' : ' closed')}>
          <button className="side-shelf-head" onClick={toggleShelf} aria-expanded={shelfOpen}>
            <Icon name="shelf" />
            <span>书架</span>
            <i />
            <Icon name={shelfOpen ? 'chevup' : 'chevdown'} />
          </button>
          {shelfOpen && (
            <div className="shelf-groups" role="radiogroup" aria-label="书架分组">
              {shelfGroupList.length > 1 &&
                shelfGroupList.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    role="radio"
                    aria-checked={shelfGroup === g.id}
                    className={shelfGroup === g.id ? 'on' : ''}
                    onClick={() => setGroupPref(g.id)}
                  >
                    {g.name}
                    <em>{g.count}</em>
                  </button>
                ))}
              <button
                type="button"
                className={'shelf-sort-btn' + (sorting ? ' on' : '')}
                onClick={() => setSorting((v) => !v)}
                title="手动调整书架上书的顺序"
              >
                排序
              </button>
            </div>
          )}
          {shelfOpen && centerId && listDocs.some((d) => d.id === centerId) && (
            <div className="shelf-status" role="radiogroup" aria-label="这本书的阅读状态">
              <span className="shelf-status-name" title={listDocs.find((d) => d.id === centerId)?.title}>
                {listDocs.find((d) => d.id === centerId)?.title || '未命名'}
              </span>
              {STATUS_LIST.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  role="radio"
                  aria-checked={statusOf(centerId) === st.id}
                  className={statusOf(centerId) === st.id ? 'on' : ''}
                  title={manualStatus[centerId] === st.id ? '再点一次回到自动判断' : `标为「${st.name}」`}
                  onClick={() => pickStatus(centerId, manualStatus[centerId] === st.id ? undefined : st.id)}
                >
                  {st.name}
                </button>
              ))}
            </div>
          )}
          {shelfOpen && sorting && (
            <ShelfSorter
              docs={shelfDocs}
              onMove={(from, to) =>
                setOrder(
                  reorderVisible(
                    applyOrder(listDocs, order).map((d) => d.id),
                    shelfDocs.map((d) => d.id),
                    from,
                    to,
                  ),
                )
              }
              onReset={() => setOrder([])}
              customized={order.length > 0}
              onClose={() => setSorting(false)}
            />
          )}
          {shelfOpen && (
            <Bookshelf3D
              variant="side"
              docs={shelfDocs}
              currentId={activeId}
              focus={focus}
              onCenter={setCenterId}
              onOpen={onSelect}
              onStar={(id) => onStar(id)}
            />
          )}
        </div>
      )}

      <div className="doc-list" ref={listRef}>
        {total === 0 && (
          <div className="empty-hint">
            <div className="empty-mark">
              <BrandMark size={40} />
            </div>
            {kw ? '没搜到东西，杂鱼～' : '尚无文档 · 点上方「＋」新建一篇'}
          </div>
        )}

        {groups.map((g) => (
          <div key={g.key}>
            <div className="group-label">{g.key}</div>
            {g.items.map((d) => {
              const delay = `${Math.min(stagger++ * 22, 260)}ms`
              return (
                <div
                  key={d.id}
                  className={
                    'doc-item' + (d.id === activeId ? ' active' : '') + (shelfOpen && d.id === centerId && d.id !== activeId ? ' shelf-focus' : '')
                  }
                  data-doc-id={d.id}
                  data-flip-id={d.id}
                  style={{ animationDelay: delay }}
                  onClick={() => {
                    setConfirmId(null)
                    setFocus({ id: d.id })
                    onSelect(d.id)
                  }}
                  onContextMenu={(e) => {
                    if (!onOpenInNewWindow || !isTauri()) return
                    e.preventDefault()
                    setCtx({ id: d.id, x: e.clientX, y: e.clientY })
                  }}
                >
                  <div className="row">
                    {d.starred && <span className="star"><Glyph g="★" filled /></span>}
                    <span className="t">{d.title || '无标题'}</span>
                    {statusOf(d.id) && (
                      <span className={'doc-status ' + statusOf(d.id)} title="阅读状态">
                        {STATUS_LIST.find((x) => x.id === statusOf(d.id))?.name}
                      </span>
                    )}
                  </div>
                  <div className="sub">{hits[d.id] ? hits[d.id] : formatWhen(d.updatedAt)}</div>
                  {(d.tags?.length ?? 0) > 0 && (
                    <div className="tag-row">
                      {d.tags!.map((t) => (
                        <span
                          key={t}
                          className={'tag' + (activeTag === t ? ' on' : '')}
                          onClick={(e) => {
                            e.stopPropagation()
                            onTagFilter(activeTag === t ? null : t)
                          }}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="tools" onClick={(e) => e.stopPropagation()}>
                    <button title={d.starred ? '取消收藏' : '收藏'} onClick={() => onStar(d.id)}>
                      <Glyph g="★" filled={d.starred} />
                    </button>
                    {confirmId === d.id ? (
                      <button
                        title="再点一次确认删除"
                        style={{ color: 'var(--accent-3)' }}
                        onClick={() => {
                          setConfirmId(null)
                          onDelete(d.id)
                        }}
                      >
                        确认?
                      </button>
                    ) : (
                      <button title="删除" onClick={() => setConfirmId(d.id)}>
                        <Glyph g="✕" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        ))}
      </div>

      {ctx &&
        onOpenInNewWindow &&
        createPortal(
          <div
            className="tab-menu"
            style={{ left: ctx.x, top: ctx.y }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <button
              onClick={() => {
                onSelect(ctx.id)
                setCtx(null)
              }}
            >
              打开
            </button>
            <button
              onClick={() => {
                onOpenInNewWindow(ctx.id)
                setCtx(null)
              }}
            >
              在新窗口中打开
            </button>
          </div>,
          document.body,
        )}

      <div className="side-foot">
        <div className="row">
          <span>文档</span>
          <span className="grow" />
          <button
            className="btn ghost icon"
            title="文档库 · 浏览与筛选全部文档"
            onClick={onOpenLibrary}
          >
            <Glyph g="▤" />
          </button>
          <button className="btn ghost icon" title="回收站" onClick={onOpenTrash}>
            <Glyph g="♻" />
          </button>
        </div>

        {/* 今日进度 + 连续天数：热力图光看图没数，这儿给两个具体数字 */}
        <div className="goal">
          <div className="goal-line">
            <span className="goal-today">
              今天 <b>{progress.today}</b> 字
            </span>
            <span className="grow" />
            {progress.goal > 0 ? (
              <span className={'goal-rest' + (progress.done ? ' done' : '')}>
                {progress.done ? '已达标 ✓' : `还差 ${progress.remain}`}
              </span>
            ) : (
              <span className="goal-rest">未设目标</span>
            )}
          </div>
          {progress.goal > 0 && (
            <div className="goal-bar">
              <span style={{ width: `${Math.round(progress.ratio * 100)}%` }} />
            </div>
          )}
          <div className="goal-line">
            <span className="goal-streak">
              {streak > 0 ? `连续写作 ${streak} 天` : '今天开个头吧'}
            </span>
            <span className="grow" />
            <span className="goal-rest">近 7 天写了 {weekActive} 天</span>
          </div>
        </div>

        <Heatmap stats={stats} weeks={12} />
      </div>
    </aside>
  )
}
