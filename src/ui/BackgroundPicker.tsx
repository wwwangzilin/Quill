import { useRef, useState } from 'react'
import {
  DEFAULT_BG,
  FLOWS,
  GRADS,
  PAPERS,
  delBgImage,
  isHex,
  prepareImage,
  putBgImage,
  saveBg,
  type BgKind,
  type BgSlot,
  type EditorBg,
} from '../core/editorBg'
import { BackdropLayers, useBgImageUrl, useEditorBg } from './EditorBackdrop'
import { toast } from './toast'

const KINDS: { id: BgKind; label: string }[] = [
  { id: 'none', label: '跟随主题' },
  { id: 'follow', label: '同编辑器' },
  { id: 'solid', label: '纯色' },
  { id: 'paper', label: '纸张' },
  { id: 'gradient', label: '渐变' },
  { id: 'flow', label: '动态' },
  { id: 'image', label: '图片' },
]

const SOLIDS = [
  '#ffffff',
  '#f7f3ea',
  '#e9ecef',
  '#e6f1ec',
  '#e8eff8',
  '#f3e8ee',
  '#1c1f24',
  '#121a26',
  '#14211c',
  '#0d0f12',
]

/** 预览小块：和编辑器里用同一套图层，所以所见即所得 */
function Thumb({ cfg, url, on, title, onClick, label }: { cfg: EditorBg; url?: string | null; on: boolean; title: string; onClick: () => void; label?: string }) {
  return (
    <button type="button" className={'bgp-thumb' + (on ? ' on' : '')} title={title} onClick={onClick} aria-pressed={on}>
      <span className="ebg bgp-ebg">
        <BackdropLayers cfg={cfg} imageUrl={url ?? null} />
      </span>
      {label && <span className="bgp-label">{label}</span>}
    </button>
  )
}

/**
 * 编辑器背景选择器。选了立刻生效、立刻存（和强调色一个手感）；
 * 状态在 core/editorBg.ts，这里只管摆。
 */
export default function BackgroundPicker({ slot = 'editor' }: { slot?: BgSlot }) {
  const reader = slot === 'reader'
  const cfg = useEditorBg(slot)
  const url = useBgImageUrl(cfg.kind === 'image', cfg.image.ver, slot)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const set = (patch: Partial<EditorBg>) => saveBg({ ...cfg, ...patch }, slot)
  const kindOf = (kind: BgKind): EditorBg => ({ ...cfg, kind })

  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const { blob, lum } = await prepareImage(file)
      await putBgImage(blob, slot)
      saveBg({ ...cfg, kind: 'image', image: { ...cfg.image, lum, ver: cfg.image.ver + 1 } }, slot)
    } catch (err) {
      toast.error('背景图设置失败', String(err instanceof Error ? err.message : err).slice(0, 120))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const removeImage = async () => {
    try {
      await delBgImage(slot)
    } catch {
      /* 删不掉也不影响切回去 */
    }
    saveBg({ ...cfg, kind: 'none', image: { ...DEFAULT_BG.image } }, slot)
  }

  const grad = cfg.grad
  const setGrad = (patch: Partial<EditorBg['grad']>) => set({ kind: 'gradient', grad: { ...grad, ...patch } })

  return (
    <div className="bgp">
      <div className="bgp-head">
        <span>{reader ? '阅读器背景' : '编辑器背景'}</span>
        <span className="bgp-cur">{KINDS.find((k) => k.id === cfg.kind)?.label}</span>
      </div>

      <div className="bgp-kinds" role="radiogroup" aria-label="背景类型">
        {KINDS.filter((k) => reader || k.id !== 'follow').map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={cfg.kind === k.id}
            className={'bgp-kind' + (cfg.kind === k.id ? ' on' : '')}
            onClick={() => (k.id === 'image' && !url ? fileRef.current?.click() : set({ kind: k.id }))}
          >
            {k.label}
          </button>
        ))}
      </div>

      {cfg.kind === 'solid' && (
        <div className="bgp-body">
          <div className="bgp-grid dots">
            {SOLIDS.map((c) => (
              <button
                key={c}
                type="button"
                className={'bgp-dot' + (cfg.solid.toLowerCase() === c ? ' on' : '')}
                style={{ background: c }}
                title={c.toUpperCase()}
                onClick={() => set({ solid: c })}
                aria-label={c}
              />
            ))}
            <label className="bgp-custom" title="自选颜色">
              <input type="color" value={cfg.solid} onChange={(e) => isHex(e.target.value) && set({ solid: e.target.value })} />
              <span>自选</span>
            </label>
          </div>
        </div>
      )}

      {cfg.kind === 'paper' && (
        <div className="bgp-body">
          <div className="bgp-grid">
            {PAPERS.map((p) => (
              <Thumb key={p.id} cfg={{ ...kindOf('paper'), paper: p.id }} on={cfg.paper === p.id} title={p.label} label={p.label} onClick={() => set({ paper: p.id })} />
            ))}
          </div>
        </div>
      )}

      {cfg.kind === 'gradient' && (
        <div className="bgp-body">
          <div className="bgp-grid">
            {GRADS.map((g) => (
              <Thumb
                key={g.id}
                cfg={{ ...kindOf('gradient'), grad: { a: g.a, b: g.b, c: g.c, angle: g.angle, radial: false } }}
                on={grad.a === g.a && grad.b === g.b && grad.c === g.c && !grad.radial && grad.angle === g.angle}
                title={g.label}
                label={g.label}
                onClick={() => set({ grad: { a: g.a, b: g.b, c: g.c, angle: g.angle, radial: false } })}
              />
            ))}
          </div>
          <div className="bgp-row">
            <span>自定义</span>
            <input type="color" value={grad.a} onChange={(e) => setGrad({ a: e.target.value })} aria-label="起点色" />
            <input type="color" value={grad.b} onChange={(e) => setGrad({ b: e.target.value })} aria-label="终点色" />
            <label className="bgp-check">
              <input
                type="checkbox"
                checked={grad.c !== null}
                onChange={(e) => setGrad({ c: e.target.checked ? '#e8d5f2' : null })}
              />
              三色
            </label>
            {grad.c !== null && (
              <input type="color" value={grad.c} onChange={(e) => setGrad({ c: e.target.value })} aria-label="第三色" />
            )}
          </div>
          <label className="bgp-row">
            <span>{grad.radial ? '形状' : '角度'}</span>
            {!grad.radial && (
              <input type="range" min={0} max={360} value={grad.angle} onChange={(e) => setGrad({ angle: Number(e.target.value) })} />
            )}
            <label className="bgp-check">
              <input type="checkbox" checked={grad.radial} onChange={(e) => setGrad({ radial: e.target.checked })} />
              径向
            </label>
          </label>
        </div>
      )}

      {cfg.kind === 'flow' && (
        <div className="bgp-body">
          <div className="bgp-grid">
            {FLOWS.map((f) => (
              <Thumb
                key={f.id}
                cfg={{ ...kindOf('flow'), flow: { ...cfg.flow, palette: f.id, seconds: 14 } }}
                on={cfg.flow.palette === f.id}
                title={f.label}
                label={f.label}
                onClick={() => set({ flow: { ...cfg.flow, palette: f.id } })}
              />
            ))}
          </div>
          <div className="bgp-row">
            <span>样式</span>
            {(['drift', 'aurora'] as const).map((s) => (
              <button
                key={s}
                type="button"
                className={'bgp-kind small' + (cfg.flow.style === s ? ' on' : '')}
                onClick={() => set({ flow: { ...cfg.flow, style: s } })}
              >
                {s === 'drift' ? '漂移' : '极光'}
              </button>
            ))}
          </div>
          <label className="bgp-row">
            <span>速度</span>
            <input
              type="range"
              min={10}
              max={120}
              /* 滑块往右 = 更快 = 一圈更短 */
              value={130 - cfg.flow.seconds}
              onChange={(e) => set({ flow: { ...cfg.flow, seconds: 130 - Number(e.target.value) } })}
            />
          </label>
          <p className="bgp-hint">跟随系统「减少动态效果」，也受「性能 → 减少动画」控制。</p>
        </div>
      )}

      {cfg.kind === 'image' && (
        <div className="bgp-body">
          <div className="bgp-image">
            <div className="bgp-preview ebg">
              <BackdropLayers cfg={cfg} imageUrl={url} />
            </div>
            <div className="bgp-image-actions">
              <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
                {busy ? '处理中…' : url ? '换一张' : '选择图片'}
              </button>
              {url && (
                <button type="button" className="btn ghost" onClick={() => void removeImage()}>
                  移除
                </button>
              )}
            </div>
          </div>
          <div className="bgp-row">
            <span>排布</span>
            {(
              [
                ['cover', '铺满'],
                ['contain', '完整'],
                ['tile', '平铺'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={'bgp-kind small' + (cfg.image.fit === id ? ' on' : '')}
                onClick={() => set({ image: { ...cfg.image, fit: id } })}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="bgp-row">
            <span>模糊</span>
            <input type="range" min={0} max={30} value={cfg.image.blur} onChange={(e) => set({ image: { ...cfg.image, blur: Number(e.target.value) } })} />
          </label>
          <label className="bgp-row">
            <span>压暗</span>
            <input
              type="range"
              min={0}
              max={80}
              value={Math.round(cfg.image.dim * 100)}
              onChange={(e) => set({ image: { ...cfg.image, dim: Number(e.target.value) / 100 } })}
            />
          </label>
          <p className="bgp-hint">图片只存在这台电脑上，会先压缩到 2560 像素以内。</p>
        </div>
      )}

      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />

      {cfg.kind === 'follow' && <p className="bgp-hint">阅读时用和编辑器一样的背景，在「设置 → 外观」里改。</p>}

      {cfg.kind !== 'none' && cfg.kind !== 'follow' && (
        <div className="bgp-body common">
          {!reader && (
            <label className="bgp-row">
              <span>正文衬底</span>
              <input type="range" min={0} max={90} value={cfg.panel} onChange={(e) => set({ panel: Number(e.target.value) })} />
              <em>{cfg.panel ? `${cfg.panel}%` : '关'}</em>
            </label>
          )}
          <label className="bgp-row">
            <span>文字颜色</span>
            <select value={cfg.text} onChange={(e) => set({ text: e.target.value as EditorBg['text'] })}>
              <option value="auto">自动</option>
              <option value="dark">深色字</option>
              <option value="light">浅色字</option>
            </select>
          </label>
        </div>
      )}
    </div>
  )
}
