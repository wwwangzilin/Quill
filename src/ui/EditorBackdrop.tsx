import { useEffect, useState, type CSSProperties } from 'react'
import {
  PAPERS,
  bgTone,
  flowPalette,
  getBgImage,
  resolveBg,
  gradientCss,
  loadBg,
  subscribeBg,
  type BgSlot,
  type EditorBg,
} from '../core/editorBg'
import { isDarkTheme, type Theme } from '../core/theme'

/** 配置：谁改了（设置面板 / 别的窗口里的同一份）都能即时跟上 */
export function useEditorBg(slot: BgSlot = 'editor'): EditorBg {
  const [cfg, setCfg] = useState<EditorBg>(() => loadBg(slot))
  useEffect(() => subscribeBg(setCfg, slot), [slot])
  return cfg
}

/** 阅读器真正要画的背景（已经把「同编辑器」换成编辑器那份）+ 它的图片 URL */
export function useReaderBg(): { cfg: EditorBg; url: string | null; active: boolean } {
  const reader = useEditorBg('reader')
  const editor = useEditorBg('editor')
  const { cfg, slot } = resolveBg(reader, editor)
  const url = useBgImageUrl(cfg.kind === 'image', cfg.image.ver, slot)
  return { cfg, url, active: cfg.kind !== 'none' }
}

/** 把存在 IndexedDB 里的图片读出来变成可用的 URL；换图（ver 变）才重读 */
export function useBgImageUrl(enabled: boolean, ver: number, slot: BgSlot = 'editor'): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled) {
      setUrl(null)
      return
    }
    let alive = true
    let made: string | null = null
    void getBgImage(slot)
      .then((blob) => {
        if (!alive || !blob) return
        made = URL.createObjectURL(blob)
        setUrl(made)
      })
      .catch(() => {})
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [enabled, ver, slot])
  return url
}

/**
 * 背景本体：只画图层，不碰全局。
 * 编辑器里和设置面板的预览都用它，所以两边看到的一定是同一个东西。
 */
export function BackdropLayers({ cfg, imageUrl }: { cfg: EditorBg; imageUrl: string | null }) {
  switch (cfg.kind) {
    case 'solid':
      return <div className="ebg-base" style={{ background: cfg.solid }} />
    case 'paper': {
      const p = PAPERS.find((x) => x.id === cfg.paper) ?? PAPERS[0]
      return <div className="ebg-base" style={{ background: p.css }} />
    }
    case 'gradient':
      return <div className="ebg-base" style={{ background: gradientCss(cfg.grad) }} />
    case 'flow': {
      const [c0, c1, c2, c3] = flowPalette(cfg.flow.palette).colors
      const dur = `${cfg.flow.seconds}s`
      if (cfg.flow.style === 'aurora') {
        const blob = (c: string): CSSProperties => ({ background: `radial-gradient(circle at center, ${c}, transparent 68%)` })
        return (
          <div className="ebg-base" style={{ background: c3, ['--ebg-dur' as string]: dur }}>
            <div className="ebg-blob b1" style={blob(c0)} />
            <div className="ebg-blob b2" style={blob(c1)} />
            <div className="ebg-blob b3" style={blob(c2)} />
          </div>
        )
      }
      return (
        <div
          className="ebg-flow"
          style={{
            background: `linear-gradient(90deg, ${c0}, ${c1}, ${c2}, ${c3}, ${c0}) 0 0 / 50% 100% repeat-x`,
            ['--ebg-dur' as string]: dur,
          }}
        />
      )
    }
    case 'image': {
      if (!imageUrl) return null
      const im = cfg.image
      const fit: CSSProperties =
        im.fit === 'tile'
          ? { backgroundRepeat: 'repeat', backgroundSize: '360px auto' }
          : { backgroundRepeat: 'no-repeat', backgroundSize: im.fit }
      return (
        <>
          {/* 「完整」模式图片按比例缩放，会留空边；先垫一张放大虚化的同图，空边就是同色调的柔光，不是一条生硬的底 */}
          {im.fit === 'contain' && (
            <div
              className="ebg-img"
              style={{ backgroundImage: `url(${imageUrl})`, backgroundSize: 'cover', backgroundRepeat: 'no-repeat', filter: 'blur(40px)' }}
            />
          )}
          <div
            className="ebg-img"
            style={{
              backgroundImage: `url(${imageUrl})`,
              filter: im.blur ? `blur(${im.blur}px)` : undefined,
              ...fit,
            }}
          />
          {im.dim > 0 && <div className="ebg-dim" style={{ background: `rgba(0,0,0,${im.dim})` }} />}
        </>
      )
    }
    default:
      return null
  }
}

/**
 * 放在 `.main` 里（第一个子元素）。z-index:-1，垫在正文、标签栏、长文本层的后面；
 * 它们的底都是透明的，所以背景一换，普通模式和长文本模式一起变。
 */
export default function EditorBackdrop({ theme }: { theme: Theme }) {
  const cfg = useEditorBg()
  const url = useBgImageUrl(cfg.kind === 'image', cfg.image.ver)
  const active = cfg.kind !== 'none'
  const dark = isDarkTheme(theme)
  const tone = bgTone(cfg)
  // 背景和主题明暗不一致才需要改字色；一致时让主题自己的配色说话
  const flip = tone !== null && (tone === 'dark') !== dark

  useEffect(() => {
    const root = document.documentElement
    if (flip) root.dataset.ebgText = tone === 'dark' ? 'light' : 'dark'
    else delete root.dataset.ebgText
    if (cfg.panel > 0) {
      root.dataset.ebgPanel = ''
      const a = cfg.panel
      const base = !flip ? 'var(--bg)' : tone === 'dark' ? '#10151c' : '#ffffff'
      root.style.setProperty('--ebg-panel-color', `color-mix(in srgb, ${base} ${a}%, transparent)`)
    } else {
      delete root.dataset.ebgPanel
      root.style.removeProperty('--ebg-panel-color')
    }
    return () => {
      delete root.dataset.ebgText
      delete root.dataset.ebgPanel
      root.style.removeProperty('--ebg-panel-color')
    }
  }, [flip, tone, cfg.panel])

  if (!active) return null
  return (
    <div className="ebg" aria-hidden="true">
      <BackdropLayers cfg={cfg} imageUrl={url} />
    </div>
  )
}
