/**
 * 防剧透「前情提要」：隔了几天再接着读，忘了前面讲到哪儿 —— 让 AI 只依据
 * **你已经读过的章节**，概括最近几章发生了什么、哪些人物在场。
 *
 * 防剧透是硬约束，不靠提示词自觉：喂给模型的只有「当前章之前」的章节正文，
 * 当前章和后面的一个字都不会发出去（见 recapRange）。
 *
 * 做法是两步，且第一步按章缓存：
 *   1. 每章 → 一条小笔记（概括 + 出场人物）。只和这一章的文字有关，所以能缓存，
 *      下次读到后面几章，前面的笔记不用重新生成；
 *   2. 最近 N 章的笔记 → 一份前情提要 + 人物现状。
 *
 * 本文件只有纯逻辑（提示词、解析、缓存键、读写），不依赖 Tauri，node 下可测；
 * 真正调模型在 ui/reader/Recap.tsx。
 */
import { fnv1a32 } from './chapterOrigin.ts'

/** 回看几章可选项 */
export const RECAP_WINDOWS = [5, 10, 20] as const
export const DEFAULT_WINDOW = 10

/** 单章喂给模型的字数上限：超长章节取头尾，免得一章吃掉一大笔 token */
export const MAX_CHAPTER_CHARS = 6000

/** 笔记里的人物：名字 + 这一章里他做了什么 / 处境 */
export interface NoteChar {
  n: string
  d: string
}
export interface ChapterNote {
  /** 本章概括 */
  s: string
  c: NoteChar[]
}
export interface Recap {
  recap: string
  characters: NoteChar[]
}

/** 请求体的形状（和 core/ai.ts 的 AiRequest 结构一致，这里不 import 它以便 node 下可测） */
export interface PromptReq {
  system: string
  prompt: string
  maxTokens: number
  temperature: number
}

/**
 * 要回看的章节下标区间（含两端）：当前章**之前**的最近 `win` 章。
 * 当前章（ci）和之后的章节永远不在里面 —— 这就是防剧透的边界。
 * 在第一章（没有「之前」）返回 null。
 */
export function recapRange(ci: number, win: number): { from: number; to: number } | null {
  if (!(ci > 0) || !(win > 0)) return null
  return { from: Math.max(0, ci - Math.floor(win)), to: ci - 1 }
}

/** 超长章节取头 60% + 尾 40%：开头交代场景，结尾往往是这一章的结果 */
export function clipChapter(text: string, max = MAX_CHAPTER_CHARS): string {
  const t = text.trim()
  if (t.length <= max) return t
  const head = Math.floor(max * 0.6)
  const tail = max - head
  return `${t.slice(0, head)}\n……（中间省略）……\n${t.slice(t.length - tail)}`
}

/** 缓存键：章名 + 正文摘要。书被改过（正文变了）键就变，旧笔记自然作废 */
export function chapterKey(title: string, text: string): string {
  return `${fnv1a32(title)}-${text.length}-${fnv1a32(text.slice(0, 2000))}`
}

const NOTE_SYSTEM =
  '你是小说阅读助手。只依据用户给出的这一章文字作答，严禁推测、补充或透露后续剧情。' +
  '只输出 JSON，不要任何别的文字。'

export function buildNotePrompt(title: string, text: string): PromptReq {
  return {
    system: NOTE_SYSTEM,
    prompt:
      `章名：${title}\n\n正文：\n${clipChapter(text)}\n\n` +
      '请输出 JSON：{"s":"本章发生了什么，80~150 字，只写事实",' +
      '"c":[{"n":"人物名","d":"他在本章做了什么 / 处境，不超过 25 字"}]}。' +
      '人物最多 8 个，只列本章实际出场的；没有明确人物就给空数组。',
    maxTokens: 700,
    temperature: 0.2,
  }
}

/** 从模型回复里抠出 JSON 对象：容忍 ```json 围栏和前后多余的话 */
export function extractJson(raw: string): unknown {
  const t = raw.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t)
  const body = fenced ? fenced[1] : t
  const a = body.indexOf('{')
  const b = body.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    return JSON.parse(body.slice(a, b + 1))
  } catch {
    return null
  }
}

function cleanChars(v: unknown, max: number): NoteChar[] {
  if (!Array.isArray(v)) return []
  const out: NoteChar[] = []
  for (const x of v) {
    if (!x || typeof x !== 'object') continue
    const n = String((x as { n?: unknown }).n ?? '').trim()
    const d = String((x as { d?: unknown }).d ?? '').trim()
    if (n) out.push({ n: n.slice(0, 20), d: d.slice(0, 60) })
    if (out.length >= max) break
  }
  return out
}

/** 解析单章笔记。解析不了 JSON 就把整段回复当概括，不让一次格式失误白花一次调用 */
export function parseNote(raw: string): ChapterNote {
  const j = extractJson(raw) as { s?: unknown; c?: unknown } | null
  if (j && typeof j === 'object' && typeof j.s === 'string' && j.s.trim()) {
    return { s: j.s.trim().slice(0, 400), c: cleanChars(j.c, 8) }
  }
  return { s: raw.trim().slice(0, 400), c: [] }
}

export function buildRecapPrompt(notes: { title: string; note: ChapterNote }[]): PromptReq {
  const lines = notes
    .map((x, i) => {
      const who = x.note.c.map((c) => `${c.n}（${c.d}）`).join('、')
      return `${i + 1}. 《${x.title}》${x.note.s}${who ? `\n   人物：${who}` : ''}`
    })
    .join('\n')
  return {
    system:
      '你是小说阅读助手，帮读者在隔了几天后接上剧情。只依据给出的各章笔记，严禁推测或透露之后的剧情。' +
      '只输出 JSON，不要任何别的文字。',
    prompt:
      `下面是读者刚读过的最近 ${notes.length} 章的笔记（按先后顺序）：\n${lines}\n\n` +
      '请输出 JSON：{"recap":"前情提要，把这几章串成连贯的几句话，200 字以内，写到最后一章结束时的局面为止",' +
      '"characters":[{"n":"人物名","d":"截至最后一章，他的处境 / 与主角的关系，不超过 30 字"}]}。' +
      '人物最多 10 个，同一人物的不同称呼合并成一个。',
    maxTokens: 900,
    temperature: 0.3,
  }
}

export function parseRecap(raw: string): Recap {
  const j = extractJson(raw) as { recap?: unknown; characters?: unknown } | null
  if (j && typeof j === 'object' && typeof j.recap === 'string' && j.recap.trim()) {
    return { recap: j.recap.trim().slice(0, 800), characters: cleanChars(j.characters, 10) }
  }
  return { recap: raw.trim().slice(0, 800), characters: [] }
}

/* ---------------- 本机缓存 ---------------- */

/** 每本书最多留这么多条章笔记，超了丢最早存的（localStorage 总共才几 MB） */
export const MAX_CACHED_NOTES = 300

type NoteMap = Record<string, ChapterNote>

const cacheKey = (docId: string) => `quill:recap-notes:${docId}`

/**
 * 笔记存 localStorage，不进文档仓库 —— 理由同阅读位置：这是「这台机器上的衍生数据」，
 * 写进仓库每次都会触发一次自动提交。换机器就重新生成，代价只是几次调用。
 */
export function loadNotes(docId: string): NoteMap {
  try {
    const j = JSON.parse(localStorage.getItem(cacheKey(docId)) ?? '{}')
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as NoteMap) : {}
  } catch {
    return {}
  }
}

export function saveNotes(docId: string, map: NoteMap): void {
  try {
    const entries = Object.entries(map)
    // 对象键按插入顺序：后存的在后面，裁掉前面最早的
    const kept = entries.length > MAX_CACHED_NOTES ? entries.slice(entries.length - MAX_CACHED_NOTES) : entries
    localStorage.setItem(cacheKey(docId), JSON.stringify(Object.fromEntries(kept)))
  } catch {
    /* 存不下就下次重新生成 */
  }
}

export function clearNotes(docId: string): void {
  try {
    localStorage.removeItem(cacheKey(docId))
  } catch {
    /* ignore */
  }
}

/** 隔了几天没读，值得主动问一句「要不要看前情」 */
export const AWAY_DAYS = 3
export function awayDays(lastReadAt: number | undefined, now: number): number {
  if (!lastReadAt || lastReadAt > now) return 0
  return Math.floor((now - lastReadAt) / 86_400_000)
}

/* ---------------- 生成流程（可注入，便于测试） ---------------- */

export interface GenerateDeps {
  docId: string
  /** 当前章下标；只会取它**之前**的章节 */
  ci: number
  win: number
  titles: string[]
  loadText: (i: number) => Promise<string>
  /** 调一次模型，返回完整回复 */
  complete: (req: PromptReq) => Promise<string>
  onProgress?: (text: string) => void
  /** 返回 true 表示这一轮已作废（换书 / 重新生成），尽快收手 */
  isStale?: () => boolean
  /** 同时在途的章笔记请求数 */
  pool?: number
}

export interface GenerateResult {
  recap: Recap
  from: number
  to: number
  /** 这一轮实际调了几次模型生成章笔记（命中缓存的不算），给界面 / 测试看 */
  noteCalls: number
}

export interface CollectResult {
  items: { title: string; note: ChapterNote }[]
  from: number
  to: number
  noteCalls: number
}

/**
 * 取「当前章之前最近 win 章」的章笔记：命中缓存的直接用，没有的才调模型。
 * 前情提要和人物关系图共用这一步，所以两边谁先点，另一个都不用重新读一遍。
 * 被作废或没有可回看的章节时返回 null。
 */
export async function collectNotes(d: GenerateDeps): Promise<CollectResult | null> {
  const r = recapRange(d.ci, d.win)
  if (!r) return null
  const stale = () => d.isStale?.() ?? false
  const total = r.to - r.from + 1
  const cache = loadNotes(d.docId)
  const items: { title: string; note: ChapterNote }[] = new Array(total)
  let done = 0
  let next = 0
  let noteCalls = 0

  const worker = async () => {
    while (!stale()) {
      const k = next++
      if (k >= total) return
      const i = r.from + k
      const title = d.titles[i] ?? `第 ${i + 1} 章`
      const text = await d.loadText(i)
      const key = chapterKey(title, text)
      let note = cache[key]
      if (note) {
        // 命中：挪到末尾，算作「最近用过」，裁剪时最后才轮到它
        delete cache[key]
      } else if (text.trim().length < 20) {
        note = { s: '（这一章几乎没有正文）', c: [] }
      } else {
        noteCalls += 1
        note = parseNote(await d.complete(buildNotePrompt(title, text)))
      }
      cache[key] = note
      items[k] = { title, note }
      done += 1
      if (!stale()) d.onProgress?.(`正在整理各章 ${done} / ${total}`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(d.pool ?? 3, total) }, worker))
  if (stale()) return null
  // 章笔记先存：后面一步失败了，重试时这些不用再花一遍钱
  saveNotes(d.docId, cache)
  return { items, from: r.from, to: r.to, noteCalls }
}

/** 生成前情提要；被作废或没有前情可回顾时返回 null */
export async function generateRecap(d: GenerateDeps): Promise<GenerateResult | null> {
  const stale = () => d.isStale?.() ?? false
  const got = await collectNotes(d)
  if (!got) return null

  d.onProgress?.('正在串联前情')
  const recap = parseRecap(await d.complete(buildRecapPrompt(got.items)))
  if (stale()) return null
  return { recap, from: got.from, to: got.to, noteCalls: got.noteCalls }
}
