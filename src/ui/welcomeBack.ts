import type { DocPos } from '../core/lastPos'

/**
 * 「欢迎回来」：打开一篇读过的文档时，问一句要不要回到上次读到的地方。
 *
 * 做成全局单例（和 toast 同一个思路，但**同一时刻只有一张**）：
 * 新的 show 直接顶掉旧的，所以不会像以前用 toast.ask 那样，
 * 重复挂载 / 重复触发时一张叠一张、还都不会自己消失。
 */
export interface WelcomeBackItem {
  docId: string
  pos: DocPos
  /** 点卡片：真的跳过去 */
  resume: () => void
  /** 卡片贴着哪块区域的右下角（编辑区）；不给就贴窗口右下角 */
  anchor?: () => HTMLElement | null
}

type Listener = (item: WelcomeBackItem | null) => void

let current: WelcomeBackItem | null = null
const listeners = new Set<Listener>()

function emit() {
  for (const l of listeners) l(current)
}

export const welcomeBack = {
  show(item: WelcomeBackItem) {
    current = item
    emit()
  },
  /** 不传 docId 就无条件收掉；传了只收这一篇的（别把别人的卡片误关了） */
  dismiss(docId?: string) {
    if (!current) return
    if (docId !== undefined && current.docId !== docId) return
    current = null
    emit()
  },
  subscribe(listener: Listener) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}
