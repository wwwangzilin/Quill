import assert from 'node:assert/strict'
import { toChinese, fromChinese, parseChapterTitle, renumber } from './src/core/renumber.ts'
let n = 0
const eq = (a, b) => { assert.deepEqual(a, b); n++ }
eq([1, 9, 10, 11, 20, 21, 100, 101, 110, 111, 1000, 1010, 2005, 9999].map(toChinese),
  ['一', '九', '十', '十一', '二十', '二十一', '一百', '一百零一', '一百一十', '一百一十一', '一千', '一千零一十', '二千零五', '九千九百九十九'])
for (let i = 1; i < 2000; i++) eq(fromChinese(toChinese(i)), i)
eq(fromChinese('十'), 10); eq(fromChinese('十二'), 12); eq(fromChinese('两百'), 200); eq(fromChinese('abc'), null)
eq(parseChapterTitle('第十二章 风起')?.num, 12)
eq(parseChapterTitle('第 12 章 风起')?.style, 'arabic')
eq(parseChapterTitle('第１２章')?.num, 12)
eq(parseChapterTitle('序章'), null)
eq(parseChapterTitle('第零章'), null)
// 顺的不动
eq(renumber(['第一章 a', '第二章 b', '第三章 c']), [])
// 删了第二章
const f = renumber(['第一章 a', '第三章 c', '第四章 d'])
eq(f.map((x) => [x.index, x.from, x.to]), [[1, '三', '二'], [2, '四', '三']])
// 保留写法，跳过非章标题，起点沿用第一个编号
const g = renumber(['序章', '第5章 a', '番外', '第7章 b', '第八章 c'])
eq(g.map((x) => [x.index, x.to]), [[3, '6'], [4, '七']])
// 重复编号
eq(renumber(['第1章', '第1章', '第2章']).map((x) => x.to), ['2', '3'])
console.log(`test-renumber: ${n} 项断言通过`)
