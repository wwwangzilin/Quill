import assert from 'node:assert/strict'
import { chapterFiles } from './src/core/splitExport.ts'
let n = 0
const eq = (a, b) => { assert.deepEqual(a, b); n++ }
const h = (level, t) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: t }] })
const p = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const doc = { type: 'doc', content: [h(1, '全书'), p('简介'), h(2, '第一章'), p('甲'), h(2, '第二章'), p('乙')] }
const f = chapterFiles(doc, '书')
eq(f.map((x) => x.name), ['001-书.md', '002-第一章.md', '003-第二章.md'])
assert.ok(f[0].markdown.includes('简介')); assert.ok(f[1].markdown.includes('甲') && !f[1].markdown.includes('乙')); n += 2
assert.ok(f[2].markdown.includes('## 第二章')); n++
// 没有前言：不多出文件
eq(chapterFiles({ type: 'doc', content: [h(2, 'A'), p('x'), h(2, 'B'), p('y')] }, '书').length, 2)
// 只有一级标题时按一级切
eq(chapterFiles({ type: 'doc', content: [h(1, 'A'), p('x'), h(1, 'B'), p('y')] }, '书').map((x) => x.name), ['001-A.md', '002-B.md'])
// 认不出章节
eq(chapterFiles({ type: 'doc', content: [p('只有一段')] }, '书'), [])
// 文件名里的非法字符
assert.ok(!/[\\/:*?"<>|]/.test(chapterFiles({ type: 'doc', content: [h(2, 'a/b:c'), p('x')] }, '书')[0].name)); n++
console.log(`test-splitexport: ${n} 项断言通过`)
