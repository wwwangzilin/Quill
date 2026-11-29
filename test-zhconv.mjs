// 简繁转换：按字、按词（一字多译）、长度不变、文档树、模式轮换
import { buildConverter, convertDoc, nextZhMode } from './src/core/zhconv.ts'
import { S2T_CHARS, T2S_CHARS, S2T_PHRASES, T2S_PHRASES } from './src/core/zhconvData.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}

const s2t = buildConverter({ chars: S2T_CHARS, phrases: S2T_PHRASES })
const t2s = buildConverter({ chars: T2S_CHARS, phrases: T2S_PHRASES })

eq('基本字', s2t('我们都是好学生'), '我們都是好學生')
eq('反向', t2s('我們都是好學生'), '我们都是好学生')
eq('标点与英文不动', s2t('Hello, 世界! 123'), 'Hello, 世界! 123')
eq('一字多译：头发', s2t('他的头发很长'), '他的頭髮很長')
eq('一字多译：发财', s2t('恭喜发财'), '恭喜發財')
eq('一字多译：皇后', s2t('皇后驾到'), '皇后駕到')
eq('一字多译：后面', s2t('在他后面'), '在他後面')
eq('反向多译：頭髮', t2s('頭髮'), '头发')
eq('空串', s2t(''), '')
eq('换行保留', s2t('第一章\n开始'), '第一章\n開始')

// 长度不变（下标不错位）
for (const t of ['我们的头发后面发生了很多事情，面包与面条。', '书里写着：干部干活，干净利落。']) {
  eq('长度不变 ' + t.slice(0, 6), s2t(t).length, t.length)
}
eq('往返基本一致', t2s(s2t('我们去图书馆读书')), '我们去图书馆读书')

const doc = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: '开始' }, { type: 'text', text: '头发', marks: [{ type: 'bold' }] }] },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: '后面' }] }] },
    { type: 'paragraph' },
  ],
}
const out = convertDoc(doc, s2t)
eq('文档文字', out.content[0].content.map((c) => c.text), ['開始', '頭髮'])
eq('保留 marks', out.content[0].content[1].marks, [{ type: 'bold' }])
eq('递归容器', out.content[1].content[0].content[0].text, '後面')
eq('空段落不动', out.content[2], { type: 'paragraph' })
eq('原文档未被改', doc.content[0].content[0].text, '开始')
eq('fn 为 null 同一引用', convertDoc(doc, null) === doc, true)

eq('模式轮换', ['off', 's2t', 't2s'].map(nextZhMode), ['s2t', 't2s', 'off'])
console.log(`test-zhconv: ${ok} 项断言通过`)
