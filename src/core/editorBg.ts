/**
 * 编辑器背景：纯色 / 纸张 / 渐变 / 动态渐变 / 自己的图片。
 *
 * 配置存 localStorage（跟着这台电脑走，和主题、强调色一个路数）；
 * 图片本身太大，放 IndexedDB。这个文件只放数据和换算，不碰 React——
 * 渲染在 ui/EditorBackdrop.tsx，设置界面在 ui/BackgroundPicker.tsx。
 */

import { inkBamboo, inkHills } from './inkArt.ts'

export type BgKind = 'none' | 'solid' | 'paper' | 'gradient' | 'flow' | 'image' | /** 仅阅读器：直接用编辑器的背景 */ 'follow'
/** 背景用在哪：编辑器，还是阅读器（两份配置、两张图，互不影响） */
export type BgSlot = 'editor' | 'reader'
export type Tone = 'light' | 'dark'
export type ImageFit = 'cover' | 'tile' | 'contain'
export type FlowStyle = 'drift' | 'aurora'

export interface EditorBg {
  kind: BgKind
  solid: string
  paper: string
  grad: { a: string; b: string; c: string | null; angle: number; radial: boolean }
  flow: { palette: string; style: FlowStyle; /** 一圈多少秒 */ seconds: number }
  image: { fit: ImageFit; blur: number; dim: number; /** 图片平均亮度 0~1 */ lum: number; /** 换图时 +1，用来触发重新读取 */ ver: number }
  /** 正文衬底：正文区垫一层半透明底色，0 = 不垫 */
  panel: number
  /** 文字配色：自动按背景明暗判断；dark = 深色字（背景偏亮），light = 浅色字（背景偏暗） */
  text: 'auto' | Tone
}

export const DEFAULT_BG: EditorBg = {
  kind: 'none',
  solid: '#f7f3ea',
  paper: 'cream',
  grad: { a: '#f6d5c5', b: '#c9d6f2', c: null, angle: 135, radial: false },
  flow: { palette: 'dawn', style: 'drift', seconds: 40 },
  image: { fit: 'cover', blur: 0, dim: 0.15, lum: 0.5, ver: 0 },
  panel: 0,
  text: 'auto',
}

const KEY: Record<BgSlot, string> = { editor: 'quill-editor-bg', reader: 'quill-reader-bg' }
const EVENT: Record<BgSlot, string> = { editor: 'quill-editor-bg-change', reader: 'quill-reader-bg-change' }

/* ----------------------------- 颜色小工具 ----------------------------- */

const HEX_RE = /^#[0-9a-f]{6}$/i
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX_RE.test(v)

/** 相对亮度 0~1（sRGB 近似即可，只用来判断「偏亮还是偏暗」） */
export function luminance(hex: string): number {
  if (!isHex(hex)) return 0.5
  const n = parseInt(hex.slice(1), 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0.5)
const toneOfLum = (l: number): Tone => (l > 0.5 ? 'light' : 'dark')

/* ------------------------------- 纸张 ------------------------------- */

export interface Paper {
  id: string
  label: string
  tone: Tone
  /** CSS background 简写（可以带 var(--grain)） */
  css: string
  size?: string
}

const lines = (c: string, step: number) =>
  `repeating-linear-gradient(180deg, transparent 0 ${step - 1}px, ${c} ${step - 1}px ${step}px)`
const gridCss = (c: string, step: number) =>
  `linear-gradient(${c} 1px, transparent 1px) 0 0 / ${step}px ${step}px, linear-gradient(90deg, ${c} 1px, transparent 1px) 0 0 / ${step}px ${step}px`

export const PAPERS: Paper[] = [
  { id: 'cream', label: '米黄纸', tone: 'light', css: 'var(--grain), #f4ecd8' },
  {
    id: 'xuan',
    label: '宣纸',
    tone: 'light',
    css: 'var(--grain), radial-gradient(900px 600px at 20% 10%, rgba(255,255,255,.55), transparent 70%), radial-gradient(700px 500px at 85% 90%, rgba(190,170,130,.14), transparent 70%), #f5f1e6',
  },
  { id: 'kraft', label: '牛皮纸', tone: 'light', css: 'var(--grain), var(--grain), #cbab7f' },
  { id: 'grid', label: '方格纸', tone: 'light', css: `${gridCss('rgba(70,110,150,.16)', 26)}, #fbfaf5` },
  { id: 'lined', label: '横线稿纸', tone: 'light', css: `${lines('rgba(70,110,150,.2)', 34)}, #fbf9f1` },
  {
    id: 'dots',
    label: '点阵',
    tone: 'light',
    css: 'radial-gradient(rgba(60,80,110,.28) 1.2px, transparent 1.4px) 0 0 / 22px 22px, #fbfaf6',
  },
  { id: 'manuscript', label: '稿纸', tone: 'light', css: `${gridCss('rgba(176,74,58,.2)', 30)}, #fbf6ea` },
  {
    id: 'blackboard',
    label: '黑板',
    tone: 'dark',
    css: 'var(--grain), radial-gradient(900px 600px at 30% 0%, rgba(255,255,255,.05), transparent 70%), #1f2b27',
  },
  { id: 'nightgrid', label: '夜间方格', tone: 'dark', css: `${gridCss('rgba(160,190,230,.09)', 26)}, #10151c` },
  { id: 'ink', label: '墨纸', tone: 'dark', css: 'var(--grain), var(--grain), #181a1e' },
  // 水墨三张：远山 / 夜山 / 竹影。素材在 core/inkArt.ts。尺寸用百分比（不用 vh），这样选择器里的小缩略图和整页是同一个比例
  {
    id: 'hills',
    label: '远山',
    tone: 'light',
    css: `${inkHills('day')} bottom / 100% 34% no-repeat, var(--grain), radial-gradient(900px 600px at 20% 6%, rgba(255,255,255,.5), transparent 70%), #f3eee2`,
  },
  {
    id: 'hills-night',
    label: '夜山',
    tone: 'dark',
    css: `${inkHills('night')} bottom / 100% 34% no-repeat, radial-gradient(circle 160px at 84% 14%, rgba(244,236,214,.1), transparent 72%), var(--grain), #141311`,
  },
  {
    id: 'bamboo',
    label: '竹影',
    tone: 'light',
    css: `${inkBamboo('day')} right top / auto 100% no-repeat, var(--grain), radial-gradient(800px 560px at 12% 8%, rgba(255,255,255,.45), transparent 70%), #f4efe3`,
  },
]

/* ------------------------------- 渐变 ------------------------------- */

export interface GradPreset {
  id: string
  label: string
  a: string
  b: string
  c: string | null
  angle: number
}

export const GRADS: GradPreset[] = [
  { id: 'dawn', label: '晨曦', a: '#f9d7c4', b: '#c9d6f2', c: null, angle: 135 },
  { id: 'mist', label: '海雾', a: '#dff1ef', b: '#b9d3e6', c: null, angle: 160 },
  { id: 'peach', label: '蜜桃', a: '#fde3d6', b: '#f7c1c9', c: '#e8d5f2', angle: 120 },
  { id: 'sage', label: '鼠尾草', a: '#e6efe0', b: '#c6dccd', c: null, angle: 180 },
  { id: 'dusk', label: '暮光', a: '#2d2a4a', b: '#6b4a73', c: '#c9707a', angle: 160 },
  { id: 'ocean', label: '深海', a: '#0b1d2e', b: '#154560', c: null, angle: 155 },
  { id: 'forest', label: '夜林', a: '#0f1f1a', b: '#26443a', c: null, angle: 145 },
  { id: 'ember', label: '余烬', a: '#1d1416', b: '#4a2630', c: '#7a3b2e', angle: 130 },
]

export function gradientCss(g: EditorBg['grad']): string {
  const stops = [g.a, g.b, ...(g.c ? [g.c] : [])].join(', ')
  return g.radial ? `radial-gradient(ellipse at 30% 20%, ${stops})` : `linear-gradient(${Math.round(g.angle)}deg, ${stops})`
}

/* ----------------------------- 动态渐变 ----------------------------- */

export interface FlowPalette {
  id: string
  label: string
  colors: [string, string, string, string]
}

export const FLOWS: FlowPalette[] = [
  { id: 'dawn', label: '晨曦', colors: ['#f9d7c4', '#c9d6f2', '#e6d4f2', '#d4ecdf'] },
  { id: 'lagoon', label: '潟湖', colors: ['#cfeef0', '#b5d5ee', '#c9ecd9', '#e3f1f4'] },
  { id: 'sunset', label: '落日', colors: ['#f6b79a', '#e98aa0', '#9b7fc2', '#f3d29a'] },
  { id: 'aurora', label: '极光', colors: ['#0e2a3a', '#1c6b6a', '#3a4f9e', '#2a8a6a'] },
  { id: 'nebula', label: '星云', colors: ['#1a1233', '#4a2a73', '#8a3a7a', '#23396b'] },
  { id: 'ember', label: '余烬', colors: ['#1d1214', '#5a2430', '#8a4a2a', '#2a1a2e'] },
]

export const flowPalette = (id: string): FlowPalette => FLOWS.find((f) => f.id === id) ?? FLOWS[0]

/* ------------------------------ 明暗判断 ------------------------------ */

/** 这个背景整体是偏亮还是偏暗；none 返回 null（跟主题走） */
export function bgTone(cfg: EditorBg): Tone | null {
  let t: Tone | null = null
  switch (cfg.kind) {
    case 'solid':
      t = toneOfLum(luminance(cfg.solid))
      break
    case 'paper':
      t = (PAPERS.find((p) => p.id === cfg.paper) ?? PAPERS[0]).tone
      break
    case 'gradient':
      t = toneOfLum(mean([cfg.grad.a, cfg.grad.b, ...(cfg.grad.c ? [cfg.grad.c] : [])].map(luminance)))
      break
    case 'flow':
      t = toneOfLum(mean(flowPalette(cfg.flow.palette).colors.map(luminance)))
      break
    case 'follow':
      return null // 调用方先用 resolveBg 换成编辑器的配置再算
    case 'image':
      // 压暗之后的亮度才是实际看到的
      t = toneOfLum(cfg.image.lum * (1 - cfg.image.dim))
      break
    default:
      return null
  }
  // 「文字配色」选的是字的颜色：选「深色字」= 背景按偏亮处理，反之亦然
  return cfg.text === 'auto' ? t : cfg.text === 'dark' ? 'light' : 'dark'
}

/* ------------------------------ 读写配置 ------------------------------ */

const clamp = (v: unknown, lo: number, hi: number, fb: number) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb
}

/** 把任何东西洗成合法配置：存档被改坏、版本旧了都不该让界面崩 */
export function cleanBg(raw: unknown, slot: BgSlot = 'editor'): EditorBg {
  const d = DEFAULT_BG
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const kinds: BgKind[] = ['none', 'solid', 'paper', 'gradient', 'flow', 'image', ...(slot === 'reader' ? (['follow'] as BgKind[]) : [])]
  const g = (o.grad && typeof o.grad === 'object' ? o.grad : {}) as Record<string, any>
  const f = (o.flow && typeof o.flow === 'object' ? o.flow : {}) as Record<string, any>
  const im = (o.image && typeof o.image === 'object' ? o.image : {}) as Record<string, any>
  return {
    kind: kinds.includes(o.kind) ? o.kind : d.kind,
    solid: isHex(o.solid) ? o.solid : d.solid,
    paper: PAPERS.some((p) => p.id === o.paper) ? o.paper : d.paper,
    grad: {
      a: isHex(g.a) ? g.a : d.grad.a,
      b: isHex(g.b) ? g.b : d.grad.b,
      c: isHex(g.c) ? g.c : null,
      angle: clamp(g.angle, 0, 360, d.grad.angle),
      radial: g.radial === true,
    },
    flow: {
      palette: FLOWS.some((p) => p.id === f.palette) ? f.palette : d.flow.palette,
      style: f.style === 'aurora' ? 'aurora' : 'drift',
      seconds: clamp(f.seconds, 10, 120, d.flow.seconds),
    },
    image: {
      fit: im.fit === 'tile' || im.fit === 'contain' ? im.fit : 'cover',
      blur: clamp(im.blur, 0, 30, d.image.blur),
      dim: clamp(im.dim, 0, 0.8, d.image.dim),
      lum: clamp(im.lum, 0, 1, d.image.lum),
      ver: Math.max(0, Math.floor(Number(im.ver) || 0)),
    },
    panel: clamp(o.panel, 0, 90, 0),
    text: o.text === 'light' || o.text === 'dark' ? o.text : 'auto',
  }
}

export function loadBg(slot: BgSlot = 'editor'): EditorBg {
  try {
    const raw = localStorage.getItem(KEY[slot])
    return raw ? cleanBg(JSON.parse(raw), slot) : { ...DEFAULT_BG }
  } catch {
    return { ...DEFAULT_BG }
  }
}

export function saveBg(cfg: EditorBg, slot: BgSlot = 'editor'): void {
  try {
    if (cfg.kind === 'none' && cfg.panel === 0) localStorage.removeItem(KEY[slot])
    else localStorage.setItem(KEY[slot], JSON.stringify(cfg))
  } catch {
    /* 存不了就只在本次生效 */
  }
  window.dispatchEvent(new CustomEvent(EVENT[slot], { detail: cfg }))
}

export function subscribeBg(cb: (cfg: EditorBg) => void, slot: BgSlot = 'editor'): () => void {
  const on = (e: Event) => cb((e as CustomEvent<EditorBg>).detail)
  window.addEventListener(EVENT[slot], on)
  return () => window.removeEventListener(EVENT[slot], on)
}

/**
 * 阅读器实际该画哪份：选「同编辑器」就用编辑器那份（连图片也是编辑器的），
 * 返回的 slot 告诉调用方图片去哪个槽里读。
 */
export function resolveBg(reader: EditorBg, editor: EditorBg): { cfg: EditorBg; slot: BgSlot } {
  return reader.kind === 'follow' ? { cfg: editor, slot: 'editor' } : { cfg: reader, slot: 'reader' }
}

/* ------------------------------ 图片存取 ------------------------------ */

const DB = 'quill-editor-bg'
const STORE = 'kv'
const IMG: Record<BgSlot, string> = { editor: 'image', reader: 'reader-image' }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

export const putBgImage = (b: Blob, slot: BgSlot = 'editor') => tx('readwrite', (s) => s.put(b, IMG[slot])).then(() => undefined)
export const getBgImage = (slot: BgSlot = 'editor') => tx<Blob | undefined>('readonly', (s) => s.get(IMG[slot]))
export const delBgImage = (slot: BgSlot = 'editor') => tx('readwrite', (s) => s.delete(IMG[slot])).then(() => undefined)

/** 最长边压到这么多像素：2K 屏够用，也不会把 IndexedDB 塞满 */
const MAX_SIDE = 2560
export const MAX_IMAGE_BYTES = 40 * 1024 * 1024

/** 压缩 + 取平均亮度（用来判断字该用深色还是浅色） */
export async function prepareImage(file: File): Promise<{ blob: Blob; lum: number }> {
  if (!file.type.startsWith('image/')) throw new Error('这不是一张图片')
  if (file.size > MAX_IMAGE_BYTES) throw new Error('图片太大了（上限 40MB）')
  const bmp = await createImageBitmap(file)
  try {
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    const w = Math.max(1, Math.round(bmp.width * k))
    const h = Math.max(1, Math.round(bmp.height * k))
    const cv = document.createElement('canvas')
    cv.width = w
    cv.height = h
    const ctx = cv.getContext('2d')
    if (!ctx) throw new Error('这个环境不能处理图片')
    ctx.drawImage(bmp, 0, 0, w, h)
    // 缩到 24×24 取平均，够判断明暗
    const sm = document.createElement('canvas')
    sm.width = 24
    sm.height = 24
    const sctx = sm.getContext('2d')!
    sctx.drawImage(cv, 0, 0, 24, 24)
    const px = sctx.getImageData(0, 0, 24, 24).data
    let sum = 0
    for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
    const lum = sum / (px.length / 4) / 255
    const blob = await new Promise<Blob>((resolve, reject) =>
      cv.toBlob((b) => (b ? resolve(b) : reject(new Error('图片编码失败'))), 'image/jpeg', 0.88),
    )
    return { blob, lum }
  } finally {
    bmp.close()
  }
}
