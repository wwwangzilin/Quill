import { openDB, type IDBPDatabase } from 'idb'
import { createDoc, type Doc, type DocMeta } from './types'
import type { DocStamp } from './docGuard'
import { vaultStorage } from './storage-vault'
import type { Comment } from './comments'
import type { RawChapter } from './rawChapters'
import type { Draft } from './drafts'
import type { Card } from './cards'

/** 一次提交（文件模式才有） */
export interface CommitInfo {
  hash: string
  short: string
  message: string
  time: number
  files: string[]
}

/** 全库问答检索出来的一段材料 */
export interface ContextChunk {
  file: string
  title: string
  /** 命中位置所在章节标题，找不到就是空串 */
  chapter: string
  /** 1 基行号 */
  line: number
  text: string
}

/** 回收站条目 */
export interface TrashItem {
  name: string
  original: string
  deleted: number
  size: number
}

/** 远程备份状态（只有文件模式有） */
export interface RemoteInfo {
  url: string | null
  /** 还没推上去的提交数；没有上游时为 null */
  ahead: number | null
  hasToken: boolean
  sslCa: string | null
}

/**
 * 存储抽象。
 * - 浏览器调试：IndexedDB（标签/回收站/统计落到 localStorage）
 * - Tauri 桌面版：磁盘上的 .md 文件 + git 仓库
 * 两套实现的 id 语义不同：前者是内部生成的 doc id，后者就是文件名。
 */
export interface DocStorage {
  kind: 'browser' | 'vault'
  label: string
  init(): Promise<void>
  list(): Promise<DocMeta[]>
  get(id: string): Promise<Doc | undefined>
  /**
   * 只取原文 Markdown，**不解析**。
   * 几百万字的文档靠它绕开「JSONContent 化」那一步 —— 那是二十多万个块。
   */
  raw?(id: string): Promise<string>
  /**
   * 超大文档：**只要章节目录**，不搬正文。
   *
   * 700 万字的原文有 21MB，Tauri 的 IPC 还要 JSON 转义一遍 ——
   * 前端为了切一次章得先把这一大坨搬过来，不值。切章挪到 Rust 侧流式扫，
   * 只回几百个小对象。
   */
  outline?(id: string): Promise<{ marks: RawChapter[]; bytes: number }>
  /** 超大文档：只读 `[from, to)` 这一段（**字节**偏移） */
  readSlice?(id: string, from: number, to: number): Promise<string>
  /**
   * 把改好的一章写回原书（替换 `[from, to)` 那一段）。
   * `expectDigest` = 摘走时那一段的 FNV-1a 32，对不上就拒绝覆盖。
   */
  writeSlice?(id: string, from: number, to: number, text: string, expectDigest: number): Promise<number>
  create(title: string): Promise<Doc>
  /**
   * 保存；返回可能变化的新 id（文件模式按标题改名后会换文件名）。
   *
   * `baseDigest` = 打开/上次保存时磁盘内容的摘要。带上它就等于说「我是照着这一版改的」，
   * 文件模式会在写之前核对，对不上抛 `SaveConflictError` —— 别把外部改动盖掉。
   * 不带（或 `force`）就是「不管磁盘上是什么，按我的写」。
   */
  put(doc: Doc, opts?: { baseDigest?: number | null }): Promise<{
    id: string
    /** 这次落盘的正文摘要，存着当下次的 baseDigest（浏览器模式没有） */
    digest?: number
    /** 落盘后的字节数（找回改名用） */
    size?: number
  }>
  /** 磁盘上这一篇此刻的摘要（只有文件模式有） */
  stamp?(id: string): Promise<DocStamp>
  /** 按摘要 + 大小在仓库里找一篇（外部改名后认回它） */
  findByDigest?(digest: number, size: number): Promise<string | null>
  remove(id: string): Promise<void>
  star(id: string, starred: boolean): Promise<void>
  setTags(id: string, tags: string[]): Promise<void>
  allTags(): Promise<string[]>
  trash(): Promise<TrashItem[]>
  restoreTrash(name: string): Promise<string>
  purgeTrash(name: string): Promise<void>
  emptyTrash(): Promise<void>
  recordWriting(date: string, chars: number): Promise<void>
  writingStats(): Promise<Record<string, number>>
  history(limit?: number): Promise<CommitInfo[]>
  fileAt(hash: string, id: string): Promise<string>
  /** 只含这一篇的提交历史（新→旧）；每条 files[0] 是那次提交时的文件名。浏览器模式没有 */
  fileHistory?(id: string, limit?: number): Promise<CommitInfo[]>
  /** 批量取多个版本的内容，取不到（那时没这个文件）的是 null。浏览器模式没有 */
  filesAt?(items: { hash: string; path: string }[]): Promise<(string | null)[]>
  restore(hash: string, id: string): Promise<void>
  reveal(): Promise<void>
  /* ---- 远程备份（浏览器模式不提供） ---- */
  remoteInfo?(): Promise<RemoteInfo>
  saveGitSettings?(url: string, ca?: string, token?: string): Promise<void>
  pushNow?(): Promise<string>
  /** 全库问答：按关键词召回若干章节片段（只有文件模式有） */
  context?(query: string, limit?: number): Promise<ContextChunk[]>
  /** 把媒体写进仓库的 assets/，返回相对路径 */
  saveAsset?(name: string, data: string): Promise<string>
  /* ---- 批注（不写进 .md，存元数据） ---- */
  comments?(id: string): Promise<Comment[]>
  setComments?(id: string, list: Comment[]): Promise<void>
  /* ---- 平行稿（同一篇的另一个写法；存元数据，跟着 git 走） ---- */
  drafts?(id: string): Promise<Draft[]>
  setDrafts?(id: string, list: Draft[]): Promise<void>
  /* ---- 设定卡（整个文档库共用） ---- */
  cards?(): Promise<Card[]>
  setCards?(list: Card[]): Promise<void>
}

/* ------------------------- 浏览器：IndexedDB ------------------------- */

const DB_NAME = 'quill'
const STORE = 'docs'
const VERSION = 1
const TAGS_KEY = 'quill-set:tags'
const TRASH_KEY = 'quill-set:trash'
const STATS_KEY = 'quill-set:stats'
const COMMENTS_KEY = 'quill-set:comments'
const DRAFTS_KEY = 'quill-set:drafts'
const CARDS_KEY = 'quill-set:cards'

let handle: Promise<IDBPDatabase> | null = null

function db(): Promise<IDBPDatabase> {
  if (!handle) {
    handle = openDB(DB_NAME, VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains(STORE)) {
          const store = d.createObjectStore(STORE, { keyPath: 'id' })
          store.createIndex('updatedAt', 'updatedAt')
        }
      },
    })
  }
  return handle
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 忽略 */
  }
}

function toMeta(doc: Doc): DocMeta {
  return {
    id: doc.id,
    title: doc.title,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    starred: doc.starred,
  }
}

export const browserStorage: DocStorage = {
  kind: 'browser',
  label: '浏览器本地库（IndexedDB）',
  async init() {
    await db()
  },
  async list() {
    const all = (await (await db()).getAll(STORE)) as Doc[]
    const tags = readJson<Record<string, string[]>>(TAGS_KEY, {})
    return all
      .map((d) => ({ ...toMeta(d), tags: tags[d.id] ?? [] }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  },
  async get(id) {
    return (await (await db()).get(STORE, id)) as Doc | undefined
  },
  async create(title) {
    const doc = createDoc(title)
    await (await db()).put(STORE, doc)
    return doc
  },
  async put(doc) {
    await (await db()).put(STORE, doc)
    return { id: doc.id }
  },
  async remove(id) {
    const doc = (await (await db()).get(STORE, id)) as Doc | undefined
    if (doc) {
      const trash = readJson<TrashItem[]>(TRASH_KEY, [])
      trash.push({
        name: id,
        original: doc.title,
        deleted: Date.now(),
        size: JSON.stringify(doc.content).length,
      })
      writeJson(TRASH_KEY, trash)
    }
    await (await db()).delete(STORE, id)
  },
  async star(id, starred) {
    const doc = (await (await db()).get(STORE, id)) as Doc | undefined
    if (doc) await (await db()).put(STORE, { ...doc, starred })
  },
  async setTags(id, tags) {
    const all = readJson<Record<string, string[]>>(TAGS_KEY, {})
    if (tags.length) all[id] = tags
    else delete all[id]
    writeJson(TAGS_KEY, all)
  },
  async allTags() {
    const all = readJson<Record<string, string[]>>(TAGS_KEY, {})
    return [...new Set(Object.values(all).flat())].sort()
  },
  async trash() {
    return readJson<TrashItem[]>(TRASH_KEY, []).sort((a, b) => b.deleted - a.deleted)
  },
  async restoreTrash(name) {
    const trash = readJson<TrashItem[]>(TRASH_KEY, [])
    writeJson(
      TRASH_KEY,
      trash.filter((t) => t.name !== name),
    )
    return name
  },
  async purgeTrash(name) {
    const trash = readJson<TrashItem[]>(TRASH_KEY, [])
    writeJson(
      TRASH_KEY,
      trash.filter((t) => t.name !== name),
    )
  },
  async emptyTrash() {
    writeJson(TRASH_KEY, [])
  },
  async recordWriting(date, chars) {
    if (!chars) return
    const stats = readJson<Record<string, number>>(STATS_KEY, {})
    stats[date] = (stats[date] ?? 0) + chars
    writeJson(STATS_KEY, stats)
  },
  async writingStats() {
    return readJson<Record<string, number>>(STATS_KEY, {})
  },
  async history() {
    return []
  },
  async fileAt() {
    return ''
  },
  async restore() {
    /* 浏览器模式没有版本管理 */
  },
  async reveal() {
    /* no-op */
  },
  async comments(id) {
    const all = readJson<Record<string, Comment[]>>(COMMENTS_KEY, {})
    return all[id] ?? []
  },
  async setComments(id, list) {
    const all = readJson<Record<string, Comment[]>>(COMMENTS_KEY, {})
    if (list.length) all[id] = list
    else delete all[id]
    writeJson(COMMENTS_KEY, all)
  },
  async drafts(id) {
    return readJson<Record<string, Draft[]>>(DRAFTS_KEY, {})[id] ?? []
  },
  async setDrafts(id, list) {
    const all = readJson<Record<string, Draft[]>>(DRAFTS_KEY, {})
    if (list.length) all[id] = list
    else delete all[id]
    writeJson(DRAFTS_KEY, all)
  },
  async cards() {
    return readJson<Card[]>(CARDS_KEY, [])
  },
  async setCards(list) {
    writeJson(CARDS_KEY, list)
  },
}

/* ------------------------- 运行时选择 ------------------------- */

function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export let storage: DocStorage = browserStorage

/** 在启动时调用一次：Tauri 里切到「.md 文件 + git」实现 */
export async function initStorage(): Promise<DocStorage> {
  storage = inTauri() ? vaultStorage : browserStorage
  await storage.init()
  return storage
}

export { vaultStorage }
