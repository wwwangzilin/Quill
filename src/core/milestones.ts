/**
 * 版本里程碑：给某个历史版本起个名字（「初稿完成」「交稿版」），翻历史时一眼认出来。
 * 名字存在本机浏览器存储里（按文件分开），不写进 git，也不会随同步出去 —— 是你自己的书签。
 */
export type MilestoneMap = Record<string, string>

export const MAX_NAME = 20
export const MAX_PER_FILE = 100

/** 清理输入：去首尾空白、压缩内部空白、限长；空串返回 '' */
export function cleanName(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)
}

/** 设置或清除（空名 = 清除）；超过上限丢最早加的 */
export function setMilestone(m: MilestoneMap, hash: string, name: string): MilestoneMap {
  const n = cleanName(name)
  const { [hash]: _old, ...rest } = m
  if (!n) return rest
  const next = { ...rest, [hash]: n }
  const keys = Object.keys(next)
  if (keys.length > MAX_PER_FILE) for (const k of keys.slice(0, keys.length - MAX_PER_FILE)) delete next[k]
  return next
}

/** 只留当前历史里还存在的 hash（版本被整理掉了，名字也该走） */
export function pruneMilestones(m: MilestoneMap, alive: Iterable<string>): MilestoneMap {
  const ok = new Set(alive)
  return Object.fromEntries(Object.entries(m).filter(([h]) => ok.has(h)))
}

const KEY = (file: string) => `quill:milestones:${file}`

export function loadMilestones(file: string): MilestoneMap {
  try {
    const j = JSON.parse(localStorage.getItem(KEY(file)) ?? '{}')
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {}
    return Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === 'string' && v)) as MilestoneMap
  } catch {
    return {}
  }
}

export function saveMilestones(file: string, m: MilestoneMap): void {
  try {
    if (Object.keys(m).length) localStorage.setItem(KEY(file), JSON.stringify(m))
    else localStorage.removeItem(KEY(file))
  } catch {
    /* 存不下就算了 */
  }
}
