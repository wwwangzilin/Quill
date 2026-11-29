import { useEffect, useState } from 'react'
import {
  READ_KEY_ACTIONS,
  addKey,
  effectiveKeys,
  isReserved,
  keyId,
  keyLabel,
  removeKey,
  resetAction,
  type ReadKeyAction,
  type ReadKeyConfig,
} from '../core/readKeys'

interface Props {
  open: boolean
  cfg: ReadKeyConfig
  vert: boolean
  onChange: (cfg: ReadKeyConfig) => void
  onClose: () => void
}

/** 翻页键位：点「+ 添加」后按下想用的键即可；一个键只做一件事，抢占时会提示 */
export default function ReadKeysDialog({ open, cfg, vert, onChange, onClose }: Props) {
  const [listening, setListening] = useState<ReadKeyAction | null>(null)
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!open) {
      setListening(null)
      setNote('')
    }
  }, [open])

  useEffect(() => {
    if (!listening) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.key === 'Escape') {
        setListening(null)
        return
      }
      const id = keyId(e)
      if (!id) return
      if (isReserved(id)) {
        setNote(`「${keyLabel(id)}」是保留键，换一个吧`)
        return
      }
      const r = addKey(cfg, listening, id, vert)
      onChange(r.cfg)
      const from = r.stolenFrom && READ_KEY_ACTIONS.find((a) => a.id === r.stolenFrom)?.label
      setNote(from ? `已从「${from}」挪过来` : '')
      setListening(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [listening, cfg, vert, onChange])

  if (!open) return null
  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal rk" role="dialog" aria-label="翻页键位">
        <h3>翻页键位</h3>
        <p className="rk-hint">点「＋」再按下想用的键。竖排时默认的左右键会自动对调。</p>
        {READ_KEY_ACTIONS.map((a) => {
          const keys = effectiveKeys(cfg, a.id, vert)
          return (
            <div className="rk-row" key={a.id}>
              <span className="rk-name">{a.label}</span>
              <span className="rk-keys">
                {keys.map((k) => (
                  <button
                    key={k}
                    className="rk-key"
                    title="点击移除"
                    onClick={() => onChange(removeKey(cfg, a.id, k, vert))}
                  >
                    {keyLabel(k)}
                  </button>
                ))}
                <button
                  className={'rk-key add' + (listening === a.id ? ' on' : '')}
                  onClick={() => {
                    setNote('')
                    setListening(listening === a.id ? null : a.id)
                  }}
                >
                  {listening === a.id ? '请按键…' : '＋'}
                </button>
              </span>
              {cfg[a.id] && (
                <button className="btn ghost" onClick={() => onChange(resetAction(cfg, a.id))}>
                  恢复默认
                </button>
              )}
            </div>
          )
        })}
        {note && <div className="rk-note">{note}</div>}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
