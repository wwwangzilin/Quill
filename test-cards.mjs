import {
  parseList, cleanCard, buildMatcher, cardAt, mentionCounts, cardTerms, mergeTerms, filterCards, cardsToMarkdown, MAX_NOTE,
} from './src/core/cards.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const C = (id, name, extra = {}) => ({ id, name, kind: '人物', aliases: [], wrongs: [], note: '', created: Number(id.slice(1)) || 1, ...extra })

eq('列表解析', parseList('张真人，老张、 张三丰;;\n张真人'), ['张真人', '老张', '张三丰'])
eq('去掉与自己同名的', parseList('甲,乙', '甲'), ['乙'])
eq('上限 12', parseList(Array.from({ length: 30 }, (_, i) => 'n' + i).join(',')).length, 12)

eq('名字必填', cleanCard(C('k1', '   ')), null)
const cc = cleanCard({ ...C('k1', ' 张三丰 '), kind: ' ', aliases: ['张三丰', '张真人', '张真人', ''], wrongs: ['张三峰', '张三丰'], note: 'x'.repeat(MAX_NOTE + 50) })
eq('整理名字与类别', [cc.name, cc.kind], ['张三丰', '其他'])
eq('别称去重去同名', cc.aliases, ['张真人'])
eq('错写去同名', cc.wrongs, ['张三峰'])
eq('备注限长', cc.note.length, MAX_NOTE)

// 匹配
const cards = [C('k1', '张三丰', { aliases: ['张真人'] }), C('k2', '张三', { aliases: ['老张'] }), C('k3', '武当山', { kind: '地点' })]
const m = buildMatcher(cards)
const hits = m.find('张三丰在武当山，老张说张真人来了，张三也在')
eq('命中', hits.map((h) => h.card.name + ':' + h.start), ['张三丰:0', '武当山:4', '张三:8', '张三丰:11', '张三:17'])
eq('长名优先（张三丰不被拆成张三）', hits[0].card.id, 'k1')
eq('无卡无匹配器', buildMatcher([]), null)
eq('悬停位置在名字上', cardAt(m, '他见到张三丰', 4)?.name, '张三丰')
eq('悬停位置在名字中间', cardAt(m, '他见到张三丰', 5)?.name, '张三丰')
eq('悬停位置在名字外', cardAt(m, '他见到张三丰', 1), null)
eq('名字结束位置不算', cardAt(m, '张三丰。', 3), null)
eq('无匹配器', cardAt(null, 'x', 0), null)

// 同名别称：先建的优先
const dup = buildMatcher([C('k2', '乙', { aliases: ['阿甲'] }), C('k1', '甲', { aliases: ['阿甲'] })])
eq('同一称呼先建的卡优先', dup.find('阿甲')[0].card.id, 'k1')

// 特殊字符
eq('名字含正则字符', buildMatcher([C('k1', 'A.B')]).find('A.B 与 AxB').length, 1)

// 出现次数
const mc = mentionCounts(['张三丰来了', '武当山很高，张三丰、老张都在', '没人'], cards)
eq('出现次数排序', mc.map((x) => x.card.name + x.count), ['张三丰2', '武当山1', '张三1'])
eq('都没出现', mentionCounts(['无关'], cards), [])

// 与体检联动
eq('卡片错写词表', cardTerms([C('k1', '张三丰', { wrongs: ['张三峰', '张山丰'] })]), { 张三峰: '张三丰', 张山丰: '张三丰' })
eq('手写词表优先', mergeTerms({ 张三峰: '手写' }, { 张三峰: '卡片', 李铭: '李明' }), { 张三峰: '手写', 李铭: '李明' })

// 筛选与导出
eq('按类别', filterCards(cards, '', '地点').map((c) => c.name), ['武当山'])
eq('按别称搜', filterCards(cards, '真人', 'all').map((c) => c.name), ['张三丰'])
eq('按备注搜', filterCards([C('k1', '甲', { note: '左撇子' })], '撇', 'all').length, 1)
const md = cardsToMarkdown([C('k1', '张三丰', { aliases: ['张真人'], note: '武当创始人' }), C('k3', '武当山', { kind: '地点' })])
eq('导出分类', md.includes('## 人物') && md.includes('## 地点') && md.includes('别称：张真人') && md.includes('武当创始人'), true)
console.log(`test-cards: ${ok} 项断言通过`)
