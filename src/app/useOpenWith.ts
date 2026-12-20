import { useEffect, useRef } from 'react'
import { storage } from '../core/storage'

/**
 * 「用 Quill 打开」：双击 .md / .txt / .epub、命令行带文件、已经开着时再双击另一个文件。
 *
 * Rust 侧把系统交来的路径存进队列（冷启动时前端还没挂好，直接发事件会丢），
 * 前端挂好后来取，之后每收到一次 `quill:open-files` 通知再取一次。
 *
 * 打开 = 导入一份进文档库再切过去（外部文件不会被改动）。
 * 同一个文件再次双击，直接回到上次导入的那一篇，不会每次都复制出一份「xxx 2」。
 */

const MAP_KEY = 'quill:opened-files'

function readMap(): Record<string, string> {
  try {
    const j = JSON.parse(localStorage.getItem(MAP_KEY) ?? '{}')
    return j && typeof j === 'object' ? (j as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function writeMap(map: Record<string, string>): void {
  try {
    // 只留最近 200 条，免得无限长
    const entries = Object.entries(map).slice(-200)
    localStorage.setItem(MAP_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    /* 记不住只是下次会再导入一份 */
  }
}

/** Windows 路径大小写不敏感，统一一下再当 key */
const keyOf = (p: string) => p.replace(/\\/g, '/').toLowerCase()

export function useOpenWith(opts: {
  /** 导入这些路径，成功返回 true（已自带提示 toast） */
  importPaths: (paths: string[]) => Promise<boolean>
  openDoc: (id: string) => Promise<void>
  /** 只有主窗口处理「用 Quill 打开」；新开的文档窗口不要抢这份队列 */
  enabled?: boolean
}) {
  const optsRef = useRef(opts)
  optsRef.current = opts

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
    if (optsRef.current.enabled === false) return
    let alive = true
    let unlisten: (() => void) | undefined
    let busy = false
    let rerun = false

    const openPaths = async (paths: string[]) => {
      const { importPaths, openDoc } = optsRef.current
      const map = readMap()
      const before = await storage.list()
      const ids = new Set(before.map((d) => d.id))

      // 已经导入过的文件：直接回到那一篇
      const known = paths.map((p) => map[keyOf(p)]).filter((id): id is string => !!id && ids.has(id))
      const fresh = paths.filter((p) => {
        const id = map[keyOf(p)]
        return !id || !ids.has(id)
      })

      let target = known[0]
      if (fresh.length) {
        if (!(await importPaths(fresh))) return
        const added = (await storage.list()).filter((d) => !ids.has(d.id))
        // 一次只开一个文件（双击的常见情况）才记对应关系；多选时顺序对不上，宁可不记
        if (fresh.length === 1 && added.length === 1) {
          map[keyOf(fresh[0])] = added[0].id
          writeMap(map)
        }
        target ??= added[0]?.id
      }
      if (target) await openDoc(target)
    }

    const drain = async () => {
      // 导入进行中又来了新文件：做完这一轮再取一次，不并发
      if (busy) {
        rerun = true
        return
      }
      busy = true
      try {
        const { invoke } = await import('@tauri-apps/api/core')
        do {
          rerun = false
          const paths = await invoke<string[]>('take_pending_open')
          if (alive && paths.length) await openPaths(paths)
        } while (alive && rerun)
      } catch {
        /* 取不到就当没有 */
      } finally {
        busy = false
      }
    }

    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event')
        const un = await listen('quill:open-files', () => void drain())
        if (alive) unlisten = un
        else un()
      } catch {
        /* 浏览器模式没有 Tauri API */
      }
      // 冷启动：事件发出时我们可能还没挂好，挂好后主动取一次
      void drain()
    })()

    return () => {
      alive = false
      unlisten?.()
    }
  }, [])
}
