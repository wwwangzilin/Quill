import { analyze, topPhrases, dialogueChars, bucketLens, minCount } from './src/core/analyze.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}

// 对话
eq('引号内字数', dialogueChars(['他说：“你好吗”，走了']), 3)
eq('跨段引语', dialogueChars(['“第一段', '“第二段”']), 6)
eq('直角引号', dialogueChars(['「你好」']), 2)
eq('没引号', dialogueChars(['平平淡淡']), 0)
eq('多余闭引号不为负', dialogueChars(['”你好']), 0)

// 基本统计
const a = analyze(['他说：“走吧。”', '', '我们走了很远很远的路。', '好。'])
eq('非空段数', a.paras, 3)
eq('空段不计入长度', a.paraLens.length, 3)
eq('总字数', a.chars, a.paraLens.reduce((x, y) => x + y, 0))
eq('最长段指向原数组下标', a.longestPara.index, 2)
eq('对话占比有值', a.dialoguePct > 0 && a.dialoguePct < 100, true)
eq('句数', a.sentences, 3)
eq('空文', analyze([]).paras, 0)
eq('空文不除零', [analyze([]).avgPara, analyze([]).dialoguePct, analyze([]).avgSentence], [0, 0, 0])
eq('空文最长段', analyze(['', '  ']).longestPara, null)

// 句长桶
const b = analyze(['短。' + '字'.repeat(20) + '。' + '字'.repeat(40) + '。']).sentenceBuckets
eq('句长分桶', b, { short: 1, mid: 1, long: 1 })

// 口头禅
const para = '他不知道该怎么办。' // 重复多次
const many = Array.from({ length: 6 }, () => para)
const tp = topPhrases(many).map((p) => p.text)
eq('反复出现的说法被找到', tp.some((t) => t.includes('知道')), true)
eq('词头词尾是功能字的被挡掉', tp.some((t) => t.startsWith('的') || t.endsWith('了')), false)
eq('次数不够不报', topPhrases(['他不知道。', '她不知道。']).length, 0)
eq('叠字不报', topPhrases(Array.from({ length: 6 }, () => '哈哈哈哈哈')).length, 0)
eq('被更长的包住的短片段不重复报', (() => {
  const t = topPhrases(Array.from({ length: 8 }, () => '林冲风雪山神庙')).map((p) => p.text)
  // 所有出现 8 次的子串里，只应留下最长的那一个
  return t.length === 1 && t[0].length === 4
})(), true)
eq('最少次数随文章长度', [minCount(100), minCount(30000)], [4, 10])
eq('limit', topPhrases(Array.from({ length: 6 }, (_, i) => '甲乙丙丁戊己庚辛壬癸'.repeat(1) + i), 3).length <= 3, true)

// 节奏条
eq('不压缩', bucketLens([1, 2, 3], 80), [1, 2, 3])
const big = Array.from({ length: 1000 }, (_, i) => i)
const bk = bucketLens(big, 80)
eq('压到上限', bk.length, 80)
eq('每根取最长', bk[79], 999)
eq('单调保持', bk.every((v, i) => i === 0 || v >= bk[i - 1]), true)
console.log(`test-analyze: ${ok} 项断言通过`)
