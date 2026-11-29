/**
 * 按行的文本差异，给「写作回放」用：把上一版变成这一版，哪些行是新写的、哪些被删了、
 * 哪些只是改了几个字。
 *
 * 中文写作里一行就是一段，所以以行为单位；改动不大的「一行换一行」再做一次
 * 公共前后缀裁剪，只把中间变了的那截标出来（不做逐字 LCS，免得拼出半句话的高亮）。
 */

export type DiffOp =
  | { t: 'eq'; s: string }
  | { t: 'add'; s: string }
  | { t: 'del'; s: string }
  /** 一行改了几个字：pre / post 不变，中间 del → add */
  | { t: 'mod'; pre: string; del: string; add: string; post: string }
  /** 折叠掉的 n 行没变的内容 */
  | { t: 'skip'; n: number }

/** 裁掉公共前后缀后，剩下的两段行数乘积超过这个就不做 LCS，退回「整段替换」 */
const MAX_CELLS = 4_000_000

/** 一行换一行时，公共部分占较长那行的比例达到这个，才按「改了几个字」显示 */
const MOD_SIMILARITY = 0.4

function lcsOps(a: string[], b: string[]): DiffOp[] {
  const A = a.length
  const B = b.length
  if (!A) return b.map((s) => ({ t: 'add', s }))
  if (!B) return a.map((s) => ({ t: 'del', s }))
  if (A * B > MAX_CELLS) return [...a.map((s): DiffOp => ({ t: 'del', s })), ...b.map((s): DiffOp => ({ t: 'add', s }))]

  // dp[i][j] = a[i..] 与 b[j..] 的 LCS 长度（用 Uint32Array 压内存）
  const w = B + 1
  const dp = new Uint32Array((A + 1) * w)
  for (let i = A - 1; i >= 0; i -= 1) {
    for (let j = B - 1; j >= 0; j -= 1) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
    }
  }
  const out: DiffOp[] = []
  let i = 0
  let j = 0
  while (i < A && j < B) {
    if (a[i] === b[j]) {
      out.push({ t: 'eq', s: a[i] })
      i += 1
      j += 1
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      out.push({ t: 'del', s: a[i] })
      i += 1
    } else {
      out.push({ t: 'add', s: b[j] })
      j += 1
    }
  }
  while (i < A) out.push({ t: 'del', s: a[i++] })
  while (j < B) out.push({ t: 'add', s: b[j++] })
  return out
}

/** 把「紧挨着的一批 del 和一批 add」里一对一配得上的行，合成 mod */
function pairMods(ops: DiffOp[]): DiffOp[] {
  const out: DiffOp[] = []
  let k = 0
  while (k < ops.length) {
    if (ops[k].t !== 'del') {
      out.push(ops[k++])
      continue
    }
    const dels: string[] = []
    while (k < ops.length && ops[k].t === 'del') dels.push((ops[k++] as { s: string }).s)
    const adds: string[] = []
    while (k < ops.length && ops[k].t === 'add') adds.push((ops[k++] as { s: string }).s)
    const n = Math.min(dels.length, adds.length)
    for (let p = 0; p < n; p += 1) {
      const m = modOf(dels[p], adds[p])
      out.push(m ?? { t: 'del', s: dels[p] })
      if (!m) out.push({ t: 'add', s: adds[p] })
    }
    for (let p = n; p < dels.length; p += 1) out.push({ t: 'del', s: dels[p] })
    for (let p = n; p < adds.length; p += 1) out.push({ t: 'add', s: adds[p] })
  }
  return out
}

function modOf(oldLine: string, newLine: string): DiffOp | null {
  let pre = 0
  const max = Math.min(oldLine.length, newLine.length)
  while (pre < max && oldLine[pre] === newLine[pre]) pre += 1
  let post = 0
  while (post < max - pre && oldLine[oldLine.length - 1 - post] === newLine[newLine.length - 1 - post]) post += 1
  const longer = Math.max(oldLine.length, newLine.length)
  if (!longer || (pre + post) / longer < MOD_SIMILARITY) return null
  return {
    t: 'mod',
    pre: oldLine.slice(0, pre),
    del: oldLine.slice(pre, oldLine.length - post),
    add: newLine.slice(pre, newLine.length - post),
    post: oldLine.slice(oldLine.length - post),
  }
}

export function diffLines(oldText: string, newText: string): DiffOp[] {
  // 一边是空文档：另一边整篇都是新增 / 删除（别把 ''.split 出来的那个空行当成一行去配对）
  if (!oldText) return newText ? newText.split('\n').map((s): DiffOp => ({ t: 'add', s })) : []
  if (!newText) return oldText.split('\n').map((s): DiffOp => ({ t: 'del', s }))
  const a = oldText.split('\n')
  const b = newText.split('\n')
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1

  const ops: DiffOp[] = []
  for (let i = 0; i < head; i += 1) ops.push({ t: 'eq', s: a[i] })
  ops.push(...pairMods(lcsOps(a.slice(head, a.length - tail), b.slice(head, b.length - tail))))
  for (let i = a.length - tail; i < a.length; i += 1) ops.push({ t: 'eq', s: a[i] })
  return ops
}

const visible = (s: string) => s.replace(/\s/g, '').length

/** 这一版比上一版多写了 / 删了多少字（空白不算） */
export function diffStats(ops: DiffOp[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const o of ops) {
    if (o.t === 'add') added += visible(o.s)
    else if (o.t === 'del') removed += visible(o.s)
    else if (o.t === 'mod') {
      added += visible(o.add)
      removed += visible(o.del)
    }
  }
  return { added, removed }
}

/**
 * 把没变的大段内容折成「省略 n 行」，只留每处改动前后各 `ctx` 行。
 * 整篇几千行每帧都全画出来太慢，也看不清改了哪儿。
 */
export function collapseContext(ops: DiffOp[], ctx = 3): DiffOp[] {
  const keep = new Array<boolean>(ops.length).fill(false)
  ops.forEach((o, i) => {
    if (o.t === 'eq') return
    for (let k = Math.max(0, i - ctx); k <= Math.min(ops.length - 1, i + ctx); k += 1) keep[k] = true
  })
  const out: DiffOp[] = []
  let skipped = 0
  ops.forEach((o, i) => {
    if (keep[i]) {
      if (skipped) {
        out.push({ t: 'skip', n: skipped })
        skipped = 0
      }
      out.push(o)
    } else {
      skipped += 1
    }
  })
  if (skipped) out.push({ t: 'skip', n: skipped })
  return out
}
