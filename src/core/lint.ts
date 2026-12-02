// 文稿体检：写完回头扫一遍的「低级错误」，全在本机算，不发给任何服务。
//
// 取舍：宁可漏报也不乱报。每条规则只收「几乎一定是错」的情形——
// 比如不查「的地得」（要懂语法才分得清）、不查「ABAB」式重复（「考虑考虑」是对的）。
// 纯逻辑：输入是一段段文字，输出是问题列表；和编辑器的对接在界面层。

export type LintKind = 'dup' | 'punct' | 'halfwidth' | 'quote' | 'long' | 'typo' | 'space' | 'todo' | 'term' | 'banned'

export interface LintIssue {
  kind: LintKind
  /** 第几段（从 0 开始） */
  para: number
  /** 在该段文字里的起止下标，[start, end) */
  start: number
  end: number
  /** 出问题的原文片段 */
  text: string
  message: string
  /** 建议改成什么；没有就不给 */
  fix?: string
}

export const LINT_LABEL: Record<LintKind, string> = {
  dup: '重复字',
  punct: '标点',
  halfwidth: '半角标点',
  quote: '引号 / 括号',
  long: '长句',
  typo: '错别字',
  space: '多余空格',
  term: '我的词表',
  todo: '待补标记',
  banned: '屏蔽词',
}

/**
 * 自己留给自己的占位记号：写到一半先空着、回头补。
 * 只收很明确的几个词；「待定」「待续」平时正文里也常见，不收，免得乱报。
 */
export const TODO_RE = /待补|待写|待查|待核实?|TODO|FIXME|XXX/gi

/** 单句超过这么多字就提醒（按句号 / 问号 / 感叹号 / 分号 / 省略号切句） */
export const LONG_SENTENCE = 120
/** 最多返回多少条：再多也没人逐条看，且面板渲染会卡 */
export const MAX_ISSUES = 500

/** 高频、几乎无歧义的错别字 / 错误成语 */
export const TYPOS: Record<string, string> = {
  即然: '既然',
  己经: '已经',
  以经: '已经',
  按装: '安装',
  在接再厉: '再接再厉',
  一如继往: '一如既往',
  迫不急待: '迫不及待',
  不径而走: '不胫而走',
  再所难免: '在所难免',
  甘败下风: '甘拜下风',
  变本加利: '变本加厉',
  一愁莫展: '一筹莫展',
  世外桃园: '世外桃源',
  英雄倍出: '英雄辈出',
  默守成规: '墨守成规',
  莫明其妙: '莫名其妙',
  穿流不息: '川流不息',
  脍灸人口: '脍炙人口',
  针贬时弊: '针砭时弊',
  走头无路: '走投无路',
  一诺千斤: '一诺千金',
  披星带月: '披星戴月',
  谈笑风声: '谈笑风生',
  事必恭亲: '事必躬亲',
  自抱自弃: '自暴自弃',
  迫在眉捷: '迫在眉睫',
  前扑后继: '前仆后继',
  相形见拙: '相形见绌',
}

const HAN = '\\u4e00-\\u9fff'
const TYPO_RE = new RegExp(Object.keys(TYPOS).join('|'), 'g')
// 「的的确确」是正经词，不报：的的 后面跟着 确 就放过
const FUNC_DUP_RE = /([的了是在和就都而与着或])\1(?!确)/g
const PUNCT_DUP_RE = /([，、；：])\1+|。。(?!。)(?<!。。。)/g
const HALF_RE = new RegExp(`[${HAN}]([,;?!])|[${HAN}]([.])(?=\\s|$)|[${HAN}](:)(?=[\\s${HAN}“「])`, 'g')
const SPACE_RE = new RegExp(`[${HAN}] +(?=[${HAN}])`, 'g')

/** 引号 / 括号的配对表；nest=false 的表示同种不能套娃（外层用「」，里层该用『』） */
const PAIRS: { open: string; close: string; name: string; nest: boolean }[] = [
  { open: '“', close: '”', name: '双引号', nest: false },
  { open: '‘', close: '’', name: '单引号', nest: false },
  { open: '「', close: '」', name: '直角引号', nest: false },
  { open: '『', close: '』', name: '双直角引号', nest: false },
  { open: '（', close: '）', name: '括号', nest: true },
  { open: '《', close: '》', name: '书名号', nest: true },
]

type Pending = { open: string; para: number; pos: number }

function pushRe(out: LintIssue[], para: number, text: string, re: RegExp, make: (m: RegExpExecArray) => Omit<LintIssue, 'para' | 'start' | 'end' | 'text'> & { start?: number; end?: number }) {
  re.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m[0] === '') {
      re.lastIndex += 1
      continue
    }
    const r = make(m)
    const start = r.start ?? m.index
    const end = r.end ?? m.index + m[0].length
    out.push({ ...r, para, start, end, text: text.slice(start, end) })
  }
}

/** 一段文字里与上下文无关的检查（引号 / 括号要跨段，放在 lintDoc 里） */
export function lintParagraph(text: string, para = 0): LintIssue[] {
  const out: LintIssue[] = []
  if (!text.trim()) return out

  pushRe(out, para, text, FUNC_DUP_RE, (m) => ({
    kind: 'dup',
    message: `「${m[0]}」连写了两遍，多半是多打了一个`,
    fix: m[1],
  }))
  pushRe(out, para, text, PUNCT_DUP_RE, (m) => ({
    kind: 'punct',
    message: `标点「${m[0]}」重复了`,
    fix: m[0][0],
  }))
  pushRe(out, para, text, HALF_RE, (m) => {
    const ch = m[1] ?? m[2] ?? m[3]
    const full: Record<string, string> = { ',': '，', ';': '；', '?': '？', '!': '！', '.': '。', ':': '：' }
    // 只标出那个半角标点本身
    const at = m.index + m[0].length - 1
    return { kind: 'halfwidth', message: `中文后面用了半角「${ch}」`, fix: full[ch], start: at, end: at + 1 }
  })
  pushRe(out, para, text, SPACE_RE, (m) => ({
    kind: 'space',
    message: '汉字之间有多余的空格',
    fix: m[0][0],
  }))
  pushRe(out, para, text, TYPO_RE, (m) => ({
    kind: 'typo',
    message: `「${m[0]}」应为「${TYPOS[m[0]]}」`,
    fix: TYPOS[m[0]],
  }))

  pushRe(out, para, text, TODO_RE, (m) => ({
    kind: 'todo',
    message: `留了个「${m[0]}」，别忘了回来补`,
  }))

  // 长句
  let from = 0
  const cut = /[。！？!?；;…\n]+/g
  let m: RegExpExecArray | null
  const push = (a: number, b: number) => {
    const len = text.slice(a, b).replace(/\s/g, '').length
    if (len > LONG_SENTENCE) {
      out.push({
        kind: 'long',
        para,
        start: a,
        end: b,
        text: text.slice(a, Math.min(b, a + 30)),
        message: `这一句有 ${len} 字，读起来会喘，考虑断开`,
      })
    }
  }
  while ((m = cut.exec(text))) {
    push(from, m.index)
    from = m.index + m[0].length
  }
  push(from, text.length)
  return out
}

/**
 * 整篇体检。引号 / 括号要跨段跟踪：
 * 中文对话常常「一段开引号、下一段才闭引号」，每段开头再重复一个开引号，这是规范写法，不报。
 */
export function lintDoc(paras: string[], terms?: Record<string, string>, banned?: string[]): LintIssue[] {
  const out: LintIssue[] = []
  const termRe = compileTerms(terms)
  const bannedRe = compileBanned(banned)
  const stacks = new Map<string, Pending[]>()
  PAIRS.forEach((p) => stacks.set(p.open, []))

  paras.forEach((text, para) => {
    out.push(...lintParagraph(text, para))
    if (bannedRe) {
      pushRe(out, para, text, bannedRe, (m) => ({
        kind: 'banned',
        message: `含有你设的屏蔽词「${m[0]}」，发布前看看要不要换个说法`,
      }))
    }
    if (termRe && terms) {
      pushRe(out, para, text, termRe, (m) => ({
        kind: 'term',
        message: `词表里说「${m[0]}」应写作「${terms[m[0]]}」`,
        fix: terms[m[0]],
      }))
    }
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      for (const p of PAIRS) {
        const st = stacks.get(p.open)!
        if (c === p.open) {
          if (!p.nest && st.length > 0) {
            // 段首的重复开引号是多段连续引语的写法，不算错
            if (i === 0 || text.slice(0, i).trim() === '') {
              st.length = 0
            } else {
              out.push({
                kind: 'quote',
                para,
                start: i,
                end: i + 1,
                text: c,
                message: `${p.name}里面又开了一层${p.name}，里层该换个符号`,
              })
              continue // 这一层不入栈：否则后面的闭引号会少配一个，再报一条「没闭合」
            }
          }
          st.push({ open: c, para, pos: i })
        } else if (c === p.close) {
          if (st.length === 0) {
            out.push({
              kind: 'quote',
              para,
              start: i,
              end: i + 1,
              text: c,
              message: `多了一个「${c}」，前面没有对应的「${p.open}」`,
            })
          } else {
            st.pop()
          }
        }
      }
    }
  })

  for (const p of PAIRS) {
    for (const o of stacks.get(p.open)!) {
      out.push({
        kind: 'quote',
        para: o.para,
        start: o.pos,
        end: o.pos + 1,
        text: o.open,
        message: `「${o.open}」一直没有闭合`,
      })
    }
  }
  out.sort((a, b) => a.para - b.para || a.start - b.start)
  return out.slice(0, MAX_ISSUES)
}

/** 各类问题的条数，面板顶部显示用 */
export function summarize(issues: LintIssue[]): Partial<Record<LintKind, number>> {
  const s: Partial<Record<LintKind, number>> = {}
  for (const i of issues) s[i.kind] = (s[i.kind] ?? 0) + 1
  return s
}

/* ---------------- 自定义词表：写错就提醒 ---------------- */
// 给人名、地名、专有名词用：把容易写错的写法列出来（一行一条：错写=正写），
// 写到错的就会在体检里报出来。比如全书统一写「张三丰」，就加一条「张三峰=张三丰」。

export const MAX_TERMS = 200

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 解析词表文本。支持「错=对」「错→对」「错->对」；空行和 # 开头的行忽略；错写等于正写、任何一边为空的丢掉 */
export function parseTerms(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim()
    if (!l || l.startsWith('#')) continue
    const m = /^(.+?)\s*(?:=|＝|→|->)\s*(.+)$/.exec(l)
    if (!m) continue
    const wrong = m[1].trim()
    const right = m[2].trim()
    if (!wrong || !right || wrong === right) continue
    if (!(wrong in out) && Object.keys(out).length >= MAX_TERMS) break
    out[wrong] = right
  }
  return out
}

export function serializeTerms(terms: Record<string, string>): string {
  return Object.entries(terms)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
}

/** 编成一个正则，长的错写优先（「张三峰丰」先于「张三峰」）；没有词条返回 null */
export function compileTerms(terms?: Record<string, string>): RegExp | null {
  const keys = Object.keys(terms ?? {}).sort((a, b) => b.length - a.length)
  return keys.length ? new RegExp(keys.map(esc).join('|'), 'g') : null
}

const TERMS_KEY = 'quill:lint-terms'

export function loadTermsText(): string {
  try {
    return localStorage.getItem(TERMS_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveTermsText(t: string): void {
  try {
    localStorage.setItem(TERMS_KEY, t)
  } catch {
    /* 存不下就下次 */
  }
}

/* ---------------- 屏蔽词：只提醒、不替换 ---------------- */
// 各平台都有会被审核卡住的词，每家不一样、也常变，所以词表由你自己维护（一行一个，也可以用逗号 / 顿号分隔）。
// 发布前扫一遍，命中的列出来，要不要换由你定，不会自动改。

export const MAX_BANNED = 500

export function parseBanned(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue
    for (const w of line.split(/[,，、;；]+/)) {
      const t = w.trim()
      if (t && !out.includes(t)) out.push(t)
      if (out.length >= MAX_BANNED) return out
    }
  }
  return out
}

export function compileBanned(words?: string[]): RegExp | null {
  const ws = [...(words ?? [])].sort((a, b) => b.length - a.length)
  return ws.length ? new RegExp(ws.map(esc).join('|'), 'g') : null
}

const BANNED_KEY = 'quill:lint-banned'

export function loadBannedText(): string {
  try {
    return localStorage.getItem(BANNED_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveBannedText(t: string): void {
  try {
    localStorage.setItem(BANNED_KEY, t)
  } catch {
    /* 存不下就下次 */
  }
}
