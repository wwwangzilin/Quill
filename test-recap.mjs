// 防剧透前情提要：边界、提示词、解析、缓存键
// node 下没有 localStorage，垫一个最简的
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
}

import {
  generateRecap, loadNotes, saveNotes, MAX_CACHED_NOTES,
  recapRange, clipChapter, chapterKey, buildNotePrompt, buildRecapPrompt,
  parseNote, parseRecap, awayDays, MAX_CHAPTER_CHARS,
} from './src/core/recap.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}

// —— 防剧透边界：任何情况下区间都不含当前章及之后 ——
eq('读到第 30 章，回看 10 章 → 第 20~29 章（下标）', recapRange(30, 10), { from: 20, to: 29 })
eq('回看窗口比已读章数大 → 从第 0 章起', recapRange(3, 10), { from: 0, to: 2 })
eq('在第一章 → 没有前情', recapRange(0, 10), null)
eq('窗口非法 → null', recapRange(5, 0), null)
for (let ci = 0; ci < 200; ci++) {
  for (const w of [1, 5, 10, 20]) {
    const r = recapRange(ci, w)
    if (r && r.to >= ci) { console.error(`✗ 剧透：ci=${ci} win=${w} 区间含当前章`, r); process.exit(1) }
  }
}
ok++

// —— 单章截断 ——
eq('短章原样（去首尾空白）', clipChapter('  你好  '), '你好')
const long = '甲'.repeat(5000) + '乙'.repeat(5000)
const c = clipChapter(long)
eq('超长章节被截断', c.length < long.length, true)
eq('保留开头', c.startsWith('甲'.repeat(100)), true)
eq('保留结尾', c.endsWith('乙'.repeat(100)), true)
eq('标注了省略', c.includes('中间省略'), true)
eq('长度受控（上限 + 省略标记）', c.length <= MAX_CHAPTER_CHARS + 20, true)

// —— 提示词：只带这一章 ——
const p = buildNotePrompt('第三章', '正文内容')
eq('笔记提示词含章名与正文', p.prompt.includes('第三章') && p.prompt.includes('正文内容'), true)
eq('系统提示明令禁止透露后续', p.system.includes('严禁') && p.system.includes('后续'), true)

// —— 缓存键：正文变了键就变 ——
eq('同章同文 → 键相同', chapterKey('一', '内容甲'), chapterKey('一', '内容甲'))
eq('正文改了 → 键变', chapterKey('一', '内容甲') === chapterKey('一', '内容乙'), false)
eq('章名改了 → 键变', chapterKey('一', '内容') === chapterKey('二', '内容'), false)

// —— 解析：容忍围栏 / 多余的话 / 非 JSON ——
eq('标准 JSON', parseNote('{"s":"主角进城","c":[{"n":"林","d":"入城"}]}'), { s: '主角进城', c: [{ n: '林', d: '入城' }] })
eq('```json 围栏', parseNote('```json\n{"s":"战斗","c":[]}\n```'), { s: '战斗', c: [] })
eq('前后有多余的话', parseNote('好的：{"s":"相遇","c":[]} 以上。'), { s: '相遇', c: [] })
eq('不是 JSON → 整段当概括', parseNote('这一章主角回家了'), { s: '这一章主角回家了', c: [] })
eq('人物字段脏数据被过滤', parseNote('{"s":"x","c":[{"n":"","d":"a"},{"n":"甲"},5,null]}'), { s: 'x', c: [{ n: '甲', d: '' }] })
eq('人物最多 8 个', parseNote(JSON.stringify({ s: 'x', c: Array.from({ length: 20 }, (_, i) => ({ n: 'p' + i, d: '' })) })).c.length, 8)
eq('前情解析', parseRecap('{"recap":"他们逃出了城","characters":[{"n":"林","d":"受伤"}]}'), { recap: '他们逃出了城', characters: [{ n: '林', d: '受伤' }] })
eq('前情非 JSON → 整段当提要', parseRecap('就是这样'), { recap: '就是这样', characters: [] })

// —— 前情提示词：按先后顺序、带人物 ——
const rp = buildRecapPrompt([
  { title: '第一章', note: { s: '开端', c: [{ n: '林', d: '出发' }] } },
  { title: '第二章', note: { s: '遇敌', c: [] } },
])
eq('前情提示词含各章且有序', rp.prompt.indexOf('第一章') < rp.prompt.indexOf('第二章'), true)
eq('前情提示词带人物', rp.prompt.includes('林（出发）'), true)
eq('前情系统提示禁止透露之后', rp.system.includes('严禁') && rp.system.includes('之后'), true)

// —— 隔了几天 ——
const D = 86_400_000
eq('3 天前', awayDays(1000, 1000 + 3 * D + 5), 3)
eq('今天读的 → 0', awayDays(1000, 1000 + 3600_000), 0)
eq('没有记录 → 0', awayDays(undefined, 5 * D), 0)
eq('时钟倒退 → 0', awayDays(10 * D, 5 * D), 0)

// —— 生成流程（注入假模型）——
const titles = Array.from({ length: 40 }, (_, i) => `第${i + 1}章`)
const bodyOf = (i) => `这是第${i + 1}章的正文，` + '内容'.repeat(30)
function fake() {
  const st = { loaded: [], calls: [], inflight: 0, maxInflight: 0 }
  return {
    st,
    loadText: async (i) => { st.loaded.push(i); return bodyOf(i) },
    complete: async (req) => {
      st.calls.push(req)
      st.inflight++; st.maxInflight = Math.max(st.maxInflight, st.inflight)
      await new Promise((r) => setTimeout(r, 5))
      st.inflight--
      return req.prompt.includes('章名：')
        ? '{"s":"概括","c":[{"n":"林","d":"在场"}]}'
        : '{"recap":"前情如下","characters":[{"n":"林","d":"受伤"}]}'
    },
  }
}

{
  const f = fake()
  const out = await generateRecap({ docId: 'b1', ci: 30, win: 10, titles, loadText: f.loadText, complete: f.complete })
  eq('生成成功，区间 = 第 20~29 章（下标）', [out.from, out.to], [20, 29])
  eq('防剧透：只读了当前章之前的章节', f.st.loaded.every((i) => i < 30) && Math.min(...f.st.loaded) === 20, true)
  eq('防剧透：发给模型的提示词里没有当前章及之后的正文', f.st.calls.every((c) => !/第(3[1-9]|40)章的正文/.test(c.prompt)), true)
  eq('10 章 → 10 次笔记调用 + 1 次串联', [out.noteCalls, f.st.calls.length], [10, 11])
  eq('并发不超过 3', f.st.maxInflight <= 3 && f.st.maxInflight >= 2, true)
  eq('结果', out.recap, { recap: '前情如下', characters: [{ n: '林', d: '受伤' }] })
  eq('笔记已缓存', Object.keys(loadNotes('b1')).length, 10)

  // 往后读一章：只需要为新增的第 30 章（下标 30）生成笔记，其余命中缓存
  const g = fake()
  const out2 = await generateRecap({ docId: 'b1', ci: 31, win: 10, titles, loadText: g.loadText, complete: g.complete })
  eq('往后读一章 → 只新增 1 次笔记调用（其余命中缓存）', out2.noteCalls, 1)
  eq('防剧透：仍不含当前章', g.st.loaded.every((i) => i < 31), true)

  // 同样的再来一遍：零次笔记调用，只剩串联
  const h = fake()
  const out3 = await generateRecap({ docId: 'b1', ci: 31, win: 10, titles, loadText: h.loadText, complete: h.complete })
  eq('全命中缓存 → 0 次笔记调用，只串联 1 次', [out3.noteCalls, h.st.calls.length], [0, 1])

  // 书被改了（第 25 章正文变了）→ 只有这一章重新生成
  const k = fake()
  const edited = async (i) => (i === 25 ? '被改写过的正文，' + '新'.repeat(40) : bodyOf(i))
  const out4 = await generateRecap({ docId: 'b1', ci: 31, win: 10, titles, loadText: edited, complete: k.complete })
  eq('某章被改 → 只重生成这一章', out4.noteCalls, 1)
}
{
  const f = fake()
  eq('第一章 → null，且一次都没调模型', [await generateRecap({ docId: 'b2', ci: 0, win: 10, titles, loadText: f.loadText, complete: f.complete }), f.st.calls.length], [null, 0])
}
{
  // 生成到一半被作废（换书 / 重新点了生成）：不返回结果、不写缓存
  const f = fake()
  let calls = 0
  const out = await generateRecap({
    docId: 'b3', ci: 20, win: 10, titles, loadText: f.loadText,
    complete: async (r) => { calls++; return f.complete(r) },
    isStale: () => calls >= 2,
  })
  eq('作废 → null', out, null)
  eq('作废时不写缓存', Object.keys(loadNotes('b3')).length, 0)
}
{
  // 模型调用失败：错误抛给调用方；已完成的笔记要保住吗？—— 失败发生在串联时，笔记已落盘
  const f = fake()
  let failedOnRecap = false
  await generateRecap({
    docId: 'b4', ci: 12, win: 5, titles, loadText: f.loadText,
    complete: async (r) => { if (!r.prompt.includes('章名：')) { failedOnRecap = true; throw new Error('网络断了') } return f.complete(r) },
  }).catch((e) => eq('错误原样抛出', e.message, '网络断了'))
  eq('串联失败时章笔记已保住，重试不用再花钱', [failedOnRecap, Object.keys(loadNotes('b4')).length], [true, 5])
  const g = fake()
  const retry = await generateRecap({ docId: 'b4', ci: 12, win: 5, titles, loadText: g.loadText, complete: g.complete })
  eq('重试 → 0 次笔记调用', retry.noteCalls, 0)
}
{
  // 缓存上限：超过只留最近的
  const big = {}
  for (let i = 0; i < MAX_CACHED_NOTES + 50; i++) big['k' + i] = { s: 'x', c: [] }
  saveNotes('b5', big)
  const kept = Object.keys(loadNotes('b5'))
  eq('缓存裁到上限，留最新的', [kept.length, kept[kept.length - 1], kept.includes('k0')], [MAX_CACHED_NOTES, 'k' + (MAX_CACHED_NOTES + 49), false])
}

console.log(`test-recap: ${ok} 项断言通过`)
