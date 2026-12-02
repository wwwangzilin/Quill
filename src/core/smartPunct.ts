/**
 * 智能标点（输入时）的开关。默认关：它会改你正在打的字，该由你决定要不要。
 * 规则本身在 core/zhPunct.ts，输入规则在 editor/smartPunct.ts。
 *
 * 编辑器的输入规则每次按键都读这个开关，所以设置里一改立刻生效，不用重建编辑器。
 */
import { useEffect, useState } from 'react'

const KEY = 'quill-smart-punct'
const EVENT = 'quill-smart-punct-change'

export function isSmartPunctOn(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setSmartPunct(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* 写不进去只是记不住 */
  }
  window.dispatchEvent(new Event(EVENT))
}

export function useSmartPunct(): boolean {
  const [on, setOn] = useState(isSmartPunctOn)
  useEffect(() => {
    const sync = () => setOn(isSmartPunctOn())
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [])
  return on
}
