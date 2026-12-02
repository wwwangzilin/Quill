import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { storage, type CommitInfo } from '../core/storage'
import { formatWhen } from '../core/time'
import { toast } from './toast'
import HistoryReplay from './HistoryReplay'
import { cleanName, loadMilestones, saveMilestones, setMilestone, type MilestoneMap } from '../core/milestones'

interface Props {
  file: string
  onClose: () => void
  onRestored: () => void
}

export default function HistoryDrawer({ file, onClose, onRestored }: Props) {
  const [commits, setCommits] = useState<CommitInfo[]>([])
  const [names, setNames] = useState<MilestoneMap>(() => loadMilestones(file))
  const [naming, setNaming] = useState('')
  const [onlyMarked, setOnlyMarked] = useState(false)
  useEffect(() => {
    setNames(loadMilestones(file))
  }, [file])
  const rename = (hash: string, name: string) => {
    const next = setMilestone(names, hash, name)
    setNames(next)
    saveMilestones(file, next)
  }
  const [loading, setLoading] = useState(true)
  const [active, setActive] = useState<CommitInfo | null>(null)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [replay, setReplay] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setCommits(await storage.history(120))
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const openCommit = useCallback(
    async (commit: CommitInfo) => {
      setActive(commit)
      setNaming('')
      setConfirming(false)
      setPreview('')
      try {
        setPreview(await storage.fileAt(commit.hash, file))
      } catch {
        setPreview('')
      }
    },
    [file],
  )

  const doRestore = useCallback(async () => {
    if (!active) return
    setBusy(true)
    try {
      await storage.restore(active.hash, file)
      await load()
      toast.success('已回滚', `${file} → ${active.short}`)
      setActive(null)
      setConfirming(false)
      onRestored()
    } catch (err) {
      setError(String(err))
      toast.error('回滚失败', String(err))
    } finally {
      setBusy(false)
    }
  }, [active, file, load, onRestored])

  return (
    <aside className="drawer">
      <div className="drawer-head">
        <div style={{ minWidth: 0 }}>
          <div className="drawer-title">版本历史</div>
          <div className="drawer-sub" title={file}>
            {file}
          </div>
        </div>
        <button className="btn ghost" onClick={() => setReplay(true)} title="把这一篇的每次保存按时间回放：看它是怎么一步步写出来的">
          回放
        </button>
        <button className="btn ghost icon" onClick={onClose} title="关闭">
          ×
        </button>
      </div>

      <div className="drawer-list">
        {Object.keys(names).length > 0 && (
          <label className="ms-only">
            <input type="checkbox" checked={onlyMarked} onChange={(e) => setOnlyMarked(e.target.checked)} /> 只看里程碑
          </label>
        )}
        {loading && <div className="empty-hint">读取 git 历史…</div>}
        {!loading && error && <div className="empty-hint" style={{ color: 'var(--accent-3)' }}>{error}</div>}
        {!loading && !error && !commits.length && (
          <div className="empty-hint">
            暂无提交记录。
            <br />
            每次保存都会自动 commit 一次。
          </div>
        )}
        {commits.filter((c) => !onlyMarked || names[c.hash]).map((c) => {
          const mine = c.files.includes(file)
          return (
            <button
              key={c.hash}
              className={
                'commit' + (active?.hash === c.hash ? ' on' : '') + (mine ? ' mine' : '')
              }
              onClick={() => void openCommit(c)}
            >
              <div className="row">
                <span className="hash">{c.short}</span>
                {names[c.hash] && <span className="ms-chip">★ {names[c.hash]}</span>}
                <span className="when">{formatWhen(c.time * 1000)}</span>
              </div>
              <div className="msg">{c.message}</div>
              {c.files.length > 0 && (
                <div className="files">
                  {c.files.slice(0, 3).join(' · ')}
                  {c.files.length > 3 ? ` +${c.files.length - 3}` : ''}
                </div>
              )}
            </button>
          )
        })}
      </div>

      {active && (
        <div className="drawer-detail">
          <div className="detail-head">
            <span>
              {active.short} 时的内容
            </span>
            {confirming ? (
              <span style={{ display: 'flex', gap: 6 }}>
                <button className="btn" disabled={busy} onClick={() => void doRestore()}>
                  {busy ? '恢复中…' : '确定恢复'}
                </button>
                <button className="btn ghost" onClick={() => setConfirming(false)}>
                  取消
                </button>
              </span>
            ) : (
              <button className="btn" onClick={() => setConfirming(true)} disabled={!preview}>
                恢复此版本
              </button>
            )}
          </div>
          <div className="ms-edit">
            <input
              value={naming}
              maxLength={20}
              placeholder={names[active.hash] ? `里程碑：${names[active.hash]}（改名或清空）` : '给这个版本起个名，如「初稿完成」'}
              onChange={(e) => setNaming(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  rename(active.hash, naming)
                  setNaming('')
                }
              }}
            />
            <button
              className="btn ghost mini"
              disabled={!naming.trim() && !names[active.hash]}
              onClick={() => {
                rename(active.hash, cleanName(naming))
                setNaming('')
              }}
            >
              {naming.trim() ? '标记' : '清除标记'}
            </button>
          </div>
          <pre className="preview">{preview || '该版本中不存在此文件'}</pre>
        </div>
      )}
      {/* 挂到 body 上：抽屉自己有定位 / 动画，fixed 的遮罩放里面会被它框住 */}
      {replay &&
        createPortal(
          <HistoryReplay
            file={file}
            onClose={() => setReplay(false)}
            onRestored={() => {
              void load()
              onRestored()
            }}
          />,
          document.body,
        )}
    </aside>
  )
}
