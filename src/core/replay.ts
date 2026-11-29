/**
 * 写作回放：把一篇文档的提交历史变成一串「帧」，按时间从旧到新。
 *
 * 自动保存每隔几秒就 commit 一次，相邻两次内容完全一样的很常见（只是重存了一遍），
 * 回放里留着只会出现「什么都没变」的空帧，所以连续相同的合并掉，留最早那一帧。
 */

export interface RawVersion {
  hash: string
  short: string
  time: number
  message: string
  /** 那次提交时这一篇的路径（改过标题的文档文件名会变） */
  path: string
}

export interface Frame extends RawVersion {
  text: string
  /** 字数（空白不算） */
  chars: number
}

export const countVisible = (s: string): number => s.replace(/\s/g, '').length

/**
 * @param versions 新→旧（git log 的顺序）
 * @param texts    与 versions 一一对应的内容；那时没有这个文件的给 null，跳过
 * @returns 旧→新的帧
 */
export function buildFrames(versions: RawVersion[], texts: (string | null)[]): Frame[] {
  const out: Frame[] = []
  for (let i = versions.length - 1; i >= 0; i -= 1) {
    const text = texts[i]
    if (text == null) continue
    if (out.length && out[out.length - 1].text === text) continue
    out.push({ ...versions[i], text, chars: countVisible(text) })
  }
  return out
}

/** 单帧超过这么多字就不做回放：整篇逐版本取回来 + 逐版本 diff，大文档会卡死 */
export const MAX_REPLAY_CHARS = 400_000

/** 折线图坐标：把每一帧的字数映射到 w×h 的框里，留 pad 边距 */
export function sparkPoints(chars: number[], w: number, h: number, pad = 4): { x: number; y: number }[] {
  if (!chars.length) return []
  const max = Math.max(...chars, 1)
  const min = Math.min(...chars, 0)
  const span = Math.max(1, max - min)
  return chars.map((c, i) => ({
    x: chars.length === 1 ? w / 2 : pad + (i / (chars.length - 1)) * (w - 2 * pad),
    y: h - pad - ((c - min) / span) * (h - 2 * pad),
  }))
}

/** 点在折线图上的横坐标 → 最近的帧下标 */
export function frameAtX(x: number, n: number, w: number, pad = 4): number {
  if (n <= 1) return 0
  const t = (x - pad) / (w - 2 * pad)
  return Math.max(0, Math.min(n - 1, Math.round(t * (n - 1))))
}
