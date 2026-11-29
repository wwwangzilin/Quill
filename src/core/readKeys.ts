// 阅读器键位：哪个键做什么，用户可以改。纯逻辑，不碰界面。
//
// 键用一个字符串表示：单字符键（字母/符号）按小写，Space 写成 'Space'，
// 其它命名键（ArrowLeft、PageDown…）原样；带 Ctrl / Alt / ⌘ 时加前缀，命名键带 Shift 也加前缀。
// Esc 和 Ctrl+F 是系统保留的，不能绑。

export type ReadKeyAction = 'next' | 'prev' | 'nextCh' | 'prevCh' | 'immersive'

export const READ_KEY_ACTIONS: { id: ReadKeyAction; label: string }[] = [
  { id: 'next', label: '下一页' },
  { id: 'prev', label: '上一页' },
  { id: 'nextCh', label: '下一章' },
  { id: 'prevCh', label: '上一章' },
  { id: 'immersive', label: '沉浸模式' },
]

export const DEFAULT_KEYS: Record<ReadKeyAction, string[]> = {
  next: ['ArrowRight', 'PageDown', 'Space'],
  prev: ['ArrowLeft', 'PageUp'],
  nextCh: [']', 'ArrowDown'],
  prevCh: ['[', 'ArrowUp'],
  immersive: ['f'],
}

export type ReadKeyConfig = Partial<Record<ReadKeyAction, string[]>>

const KEY = 'quill:read-keys'

/** 把一次按键变成键串；纯修饰键（Shift/Ctrl…单独按）返回 null */
export function keyId(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }): string | null {
  const k = e.key
  if (!k || ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead'].includes(k)) return null
  const named = k === ' ' ? 'Space' : k.length === 1 ? k.toLowerCase() : k
  let p = ''
  if (e.ctrlKey || e.metaKey) p += 'Ctrl+'
  if (e.altKey) p += 'Alt+'
  if (e.shiftKey && named.length > 1) p += 'Shift+'
  return p + named
}

/** 能不能绑：Esc / Ctrl+F 保留，Tab 留给焦点切换 */
export function isReserved(id: string): boolean {
  return id === 'Escape' || id === 'Ctrl+f' || id === 'Tab'
}

const FLIP: Record<string, string> = { ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' }

/** 某个动作当前生效的键。没自定义过就用默认的；默认的左右方向键在竖排下对调（从右往左读） */
export function effectiveKeys(cfg: ReadKeyConfig, action: ReadKeyAction, vert: boolean): string[] {
  const custom = cfg[action]
  if (custom) return custom
  const d = DEFAULT_KEYS[action]
  return vert ? d.map((k) => FLIP[k] ?? k) : d
}

/** 这个键对应哪个动作；没绑返回 null */
export function resolveKey(cfg: ReadKeyConfig, id: string, vert: boolean): ReadKeyAction | null {
  for (const a of READ_KEY_ACTIONS) if (effectiveKeys(cfg, a.id, vert).includes(id)) return a.id
  return null
}

/**
 * 给动作加一个键。同一个键只能做一件事：已经被别的动作占着就从那边拿走，
 * 并把被拿走的动作名返回，界面好提示「已从『上一页』移除」。
 */
export function addKey(cfg: ReadKeyConfig, action: ReadKeyAction, id: string, vert: boolean): { cfg: ReadKeyConfig; stolenFrom: ReadKeyAction | null } {
  if (isReserved(id)) return { cfg, stolenFrom: null }
  const next: ReadKeyConfig = {}
  let stolenFrom: ReadKeyAction | null = null
  for (const a of READ_KEY_ACTIONS) {
    let keys = effectiveKeys(cfg, a.id, vert)
    if (a.id !== action && keys.includes(id)) {
      keys = keys.filter((k) => k !== id)
      stolenFrom = a.id
    }
    if (cfg[a.id] || keys !== effectiveKeys(cfg, a.id, vert)) next[a.id] = keys
  }
  const cur = next[action] ?? effectiveKeys(cfg, action, vert)
  if (!cur.includes(id)) next[action] = [...cur, id]
  return { cfg: next, stolenFrom }
}

export function removeKey(cfg: ReadKeyConfig, action: ReadKeyAction, id: string, vert: boolean): ReadKeyConfig {
  const keys = effectiveKeys(cfg, action, vert).filter((k) => k !== id)
  return { ...cfg, [action]: keys }
}

export function resetAction(cfg: ReadKeyConfig, action: ReadKeyAction): ReadKeyConfig {
  const n = { ...cfg }
  delete n[action]
  return n
}

/** 键串 → 给人看的文字 */
export function keyLabel(id: string): string {
  const map: Record<string, string> = {
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
    PageDown: 'PgDn', PageUp: 'PgUp', Space: '空格', Enter: '回车', Backspace: '退格',
  }
  return id.split('+').map((p) => map[p] ?? (p.length === 1 ? p.toUpperCase() : p)).join('+')
}

export function loadReadKeys(): ReadKeyConfig {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (!j || typeof j !== 'object') return {}
    const out: ReadKeyConfig = {}
    for (const a of READ_KEY_ACTIONS) {
      const v = (j as Record<string, unknown>)[a.id]
      if (Array.isArray(v) && v.every((x) => typeof x === 'string' && !isReserved(x))) out[a.id] = v as string[]
    }
    return out
  } catch {
    return {}
  }
}

export function saveReadKeys(cfg: ReadKeyConfig): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg))
  } catch {
    /* 存不下就下次再设 */
  }
}
