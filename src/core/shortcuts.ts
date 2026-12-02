/**
 * 快捷键的**唯一清单**。
 *
 * 以前快捷键散在三四个组件里，提示文案各自手写：改了键位忘了改提示、
 * 或者提示写着 Ctrl+W 其实没人监听 —— 用户按下去没反应，比没有提示更伤。
 * 现在新增一个快捷键只改这里；界面上的提示统一问 `hintOf()`。
 *
 * 平台差异只在**显示**上做：Windows/Linux 用 Ctrl+Shift+字母，
 * macOS 显示成 ⌘⇧字母（实际匹配时 meta 与 ctrl 等价）。
 */

import { useEffect, useState } from 'react'

export type ShortcutId =
  | 'save'
  | 'closeTab'
  | 'nextTab'
  | 'prevTab'
  | 'tab1'
  | 'tab2'
  | 'tab3'
  | 'tab4'
  | 'tab5'
  | 'tab6'
  | 'tab7'
  | 'tab8'
  | 'tab9'
  | 'palette'
  | 'newDoc'
  | 'daily'
  | 'find'
  | 'searchAll'
  | 'askAi'
  | 'shortcuts'
  | 'sidebar'
  | 'prevDoc'
  | 'reading'
  | 'zen'

export interface Def {
  label: string
  /** 主键（小写；Tab/Enter 这种首字母大写） */
  key: string
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
}

export const SHORTCUTS: Record<ShortcutId, Def> = {
  save: { label: '保存当前文档', key: 's', ctrl: true },
  closeTab: { label: '关闭当前标签页', key: 'w', ctrl: true },
  nextTab: { label: '下一个标签页', key: 'tab', ctrl: true },
  prevTab: { label: '上一个标签页', key: 'tab', ctrl: true, shift: true },
  tab1: { label: '切换到第 1 个标签页', key: '1', ctrl: true },
  tab2: { label: '切换到第 2 个标签页', key: '2', ctrl: true },
  tab3: { label: '切换到第 3 个标签页', key: '3', ctrl: true },
  tab4: { label: '切换到第 4 个标签页', key: '4', ctrl: true },
  tab5: { label: '切换到第 5 个标签页', key: '5', ctrl: true },
  tab6: { label: '切换到第 6 个标签页', key: '6', ctrl: true },
  tab7: { label: '切换到第 7 个标签页', key: '7', ctrl: true },
  tab8: { label: '切换到第 8 个标签页', key: '8', ctrl: true },
  tab9: { label: '切换到第 9 个标签页', key: '9', ctrl: true },
  palette: { label: '命令面板 / 全局搜索', key: 'p', ctrl: true },
  newDoc: { label: '新建文档', key: 'n', ctrl: true },
  daily: { label: '今天的日记', key: 'd', ctrl: true },
  find: { label: '在当前文档里查找', key: 'f', ctrl: true },
  searchAll: { label: '全库搜索', key: 'f', ctrl: true, shift: true },
  askAi: { label: '问这篇文档', key: 'a', ctrl: true, shift: true },
  shortcuts: { label: '快捷键一览', key: '/', ctrl: true },
  sidebar: { label: '收起 / 展开侧栏', key: '\\', ctrl: true },
  prevDoc: { label: '回到上一个用过的文档', key: 'p', ctrl: true, alt: true },
  reading: { label: '阅读模式', key: 'f9' },
  zen: { label: '禅模式', key: 'f11' },
}

export const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')

/** 组合键的展示文本：Windows 用 Ctrl+Shift+S，macOS 用 ⌘⇧S */
export function hintOf(id: ShortcutId): string {
  const d = binding(id)
  const mac = isMac()
  const parts: string[] = []
  if (d.ctrl) parts.push(mac ? '⌘' : 'Ctrl')
  if (d.shift) parts.push(mac ? '⇧' : 'Shift')
  if (d.alt) parts.push(mac ? '⌥' : 'Alt')
  const key = d.key.length === 1 ? d.key.toUpperCase() : d.key.toUpperCase()
  if (mac && parts.length) return parts.join('') + key
  return [...parts, key].join('+')
}

function normKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key.toLowerCase()
}

/**
 * 这个键盘事件是不是这条快捷键。
 *
 * 规则：macOS 上 meta 与 ctrl 等价（用户按 ⌘S 或 Ctrl+S 都算）；
 * shift / alt 必须**精确**匹配 —— 否则 Ctrl+Shift+F 会被 Ctrl+F 抢走。
 */
export function matches(e: KeyboardEvent, id: ShortcutId): boolean {
  const d = binding(id)
  const mod = e.ctrlKey || e.metaKey
  if (Boolean(d.ctrl) !== mod) return false
  if (Boolean(d.shift) !== e.shiftKey) return false
  if (Boolean(d.alt) !== e.altKey) return false
  return normKey(e.key) === d.key
}

/** 输入法组词中、或者焦点在输入框里时的兜底判断交给调用方 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable
}

/* ==========================================================================
   自定义键位
   只开放 useAppShortcuts 统一分发的那一批。命令面板 / 查找 / 全库搜索 / 禅模式
   由各自组件在自己的焦点范围里处理（要接方向键、Esc 等），改了键位那边不会跟着变，
   所以不放进来 —— 「设置里改了、按下去没反应」比不能改更伤。
   覆盖值只存键位本身（key / ctrl / shift / alt），名称永远取清单里的。
   ========================================================================== */

export const REBINDABLE: ShortcutId[] = [
  'save',
  'closeTab',
  'nextTab',
  'prevTab',
  'newDoc',
  'daily',
  'askAi',
  'shortcuts',
  'sidebar',
  'prevDoc',
  'reading',
]

/** 不在清单里、但编辑器 / 系统已经占用的组合，不许改键改到它们头上 */
const RESERVED: { combo: Pick<Def, 'key' | 'ctrl' | 'shift' | 'alt'>; label: string }[] = [
  ...['b', 'i', 'e', 'z', 'y', 'c', 'v', 'x', 'a'].map((key) => ({
    combo: { key, ctrl: true },
    label: key === 'z' || key === 'y' ? '撤销 / 重做' : '编辑器内置快捷键',
  })),
  { combo: { key: 'x', ctrl: true, shift: true }, label: '删除线' },
  { combo: { key: 'z', ctrl: true, shift: true }, label: '重做' },
  { combo: { key: ' ', ctrl: true }, label: '快捷便签' },
  { combo: { key: 'f4', alt: true }, label: '关闭窗口（系统）' },
]

type Combo = Pick<Def, 'key' | 'ctrl' | 'shift' | 'alt'>
type Overrides = Partial<Record<ShortcutId, Combo>>

const STORE_KEY = 'quill-shortcuts'
const CHANGE_EVENT = 'quill-shortcuts-change'
let cache: Overrides | null = null

function isCombo(v: unknown): v is Combo {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  const flag = (x: unknown) => x === undefined || typeof x === 'boolean'
  return typeof o.key === 'string' && o.key.length > 0 && flag(o.ctrl) && flag(o.shift) && flag(o.alt)
}

function readOverrides(): Overrides {
  if (cache) return cache
  const out: Overrides = {}
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORE_KEY) : null
    const o = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    for (const id of REBINDABLE) {
      const v = o[id]
      if (isCombo(v)) out[id] = { key: v.key.toLowerCase(), ctrl: !!v.ctrl, shift: !!v.shift, alt: !!v.alt }
    }
  } catch {
    /* 存坏了就当没改过 */
  }
  cache = out
  return out
}

function writeOverrides(next: Overrides): void {
  cache = next
  try {
    if (Object.keys(next).length) localStorage.setItem(STORE_KEY, JSON.stringify(next))
    else localStorage.removeItem(STORE_KEY)
  } catch {
    /* 写不进去只是这次有效，重启后回默认 */
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE_EVENT))
}

/** 这条快捷键此刻的实际键位（用户改过取用户的，否则取清单默认） */
export function binding(id: ShortcutId): Def {
  const base = SHORTCUTS[id]
  const o = readOverrides()[id]
  return o ? { label: base.label, key: o.key, ctrl: o.ctrl, shift: o.shift, alt: o.alt } : base
}

export function isRebound(id: ShortcutId): boolean {
  return Boolean(readOverrides()[id])
}

export function hasOverrides(): boolean {
  return Object.keys(readOverrides()).length > 0
}

/** 设成新键位；传 null 恢复这一条的默认 */
export function setBinding(id: ShortcutId, combo: Combo | null): void {
  if (!REBINDABLE.includes(id)) return
  const next = { ...readOverrides() }
  if (combo) next[id] = { key: combo.key.toLowerCase(), ctrl: !!combo.ctrl, shift: !!combo.shift, alt: !!combo.alt }
  else delete next[id]
  writeOverrides(next)
}

export function resetBindings(): void {
  writeOverrides({})
}

const same = (a: Combo, b: Combo) =>
  a.key.toLowerCase() === b.key.toLowerCase() &&
  Boolean(a.ctrl) === Boolean(b.ctrl) &&
  Boolean(a.shift) === Boolean(b.shift) &&
  Boolean(a.alt) === Boolean(b.alt)

/** 这个组合已经被谁用了：返回占用者的名字（没人用返回 null）。exceptId 是正在改的那条自己 */
export function conflictOf(combo: Combo, exceptId?: ShortcutId): string | null {
  for (const id of Object.keys(SHORTCUTS) as ShortcutId[]) {
    if (id === exceptId) continue
    if (same(binding(id), combo)) return SHORTCUTS[id].label
  }
  for (const r of RESERVED) if (same(r.combo, combo)) return r.label
  return null
}

/**
 * 把按键事件翻译成可存的键位；不能当全局快捷键的返回 null。
 * 规则：必须带 Ctrl(⌘) 或 Alt，或者是 F1–F12 —— 光秃秃的字母当快捷键，
 * 会把打字吞掉；单独按下修饰键本身也不算。
 */
export function defFromEvent(e: KeyboardEvent): Combo | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead', 'Process', 'Unidentified'].includes(e.key)) return null
  const key = normKey(e.key)
  const mod = e.ctrlKey || e.metaKey
  const isF = /^f([1-9]|1[0-2])$/.test(key)
  if (!mod && !e.altKey && !isF) return null
  return { key, ctrl: mod, shift: e.shiftKey, alt: e.altKey }
}

/** 订阅键位变化（设置 / 面板里改了，其他地方的提示跟着刷新；多窗口靠 storage 事件同步） */
export function useShortcutVersion(): number {
  const [v, setV] = useState(0)
  useEffect(() => {
    const bump = () => setV((n) => n + 1)
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORE_KEY) return
      cache = null
      bump()
    }
    window.addEventListener(CHANGE_EVENT, bump)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CHANGE_EVENT, bump)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return v
}
