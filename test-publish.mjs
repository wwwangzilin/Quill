import { toPublishText, publishChars, DEFAULT_PUBLISH } from './src/core/publishText.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const T = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) })
const P = (...c) => ({ type: 'paragraph', content: c.map((x) => (typeof x === 'string' ? T(x) : x)) })
const doc = (...c) => ({ type: 'doc', content: c })
const I = '　　'
const RAW = { indent: true, blankLine: false, withTitle: false, normalize: false }

eq('缩进 + 去格式', toPublishText(doc(P('你好', T('世界', [{ type: 'bold' }]))), '', RAW), I + '你好世界')
eq('不缩进', toPublishText(doc(P('甲')), '', { ...RAW, indent: false }), '甲')
eq('段间空行', toPublishText(doc(P('甲'), P('乙')), '', { ...RAW, blankLine: true }), `${I}甲\n\n${I}乙`)
eq('段间不空行', toPublishText(doc(P('甲'), P('乙')), '', RAW), `${I}甲\n${I}乙`)
eq('带标题', toPublishText(doc(P('甲')), ' 第一章 开始 ', { ...RAW, withTitle: true }), `第一章 开始\n${I}甲`)
eq('标题为空不输出', toPublishText(doc(P('甲')), '  ', { ...RAW, withTitle: true }), `${I}甲`)
eq('空段落不输出', toPublishText(doc(P('甲'), { type: 'paragraph' }, P('  '), P('乙')), '', RAW), `${I}甲\n${I}乙`)
eq('已有缩进不叠加', toPublishText(doc(P('　　甲'), P('  乙')), '', RAW), `${I}甲\n${I}乙`)
eq('强制换行拆成两段', toPublishText(doc(P('甲', { type: 'hardBreak' }, '乙')), '', RAW), `${I}甲\n${I}乙`)
eq('正文里的标题不缩进', toPublishText(doc({ type: 'heading', attrs: { level: 2 }, content: [T('第二节')] }, P('甲')), '', RAW), `第二节\n${I}甲`)
eq('分隔线', toPublishText(doc(P('甲'), { type: 'horizontalRule' }, P('乙')), '', RAW), `${I}甲\n＊＊＊\n${I}乙`)
eq('引用块里的段落照常处理', toPublishText(doc({ type: 'blockquote', content: [P('引用')] }), '', RAW), `${I}引用`)
eq('无序列表', toPublishText(doc({ type: 'bulletList', content: [{ type: 'listItem', content: [P('一')] }, { type: 'listItem', content: [P('二')] }] }), '', RAW), `${I}・一\n${I}・二`)
eq('有序列表', toPublishText(doc({ type: 'orderedList', content: [{ type: 'listItem', content: [P('一')] }, { type: 'listItem', content: [P('二')] }] }), '', RAW), `${I}1、一\n${I}2、二`)
eq('代码块不缩进', toPublishText(doc({ type: 'codeBlock', content: [T('a\nb')] }), '', RAW), 'a\nb')
eq('图片丢掉', toPublishText(doc(P('甲'), { type: 'image', attrs: { src: 'x' } }), '', RAW), `${I}甲`)
eq('空文档', toPublishText(doc(), '', RAW), '')

// 规范标点
eq('规范标点', toPublishText(doc(P('他说"走吧",然后...走了')), '', { ...RAW, normalize: true }), `${I}他说“走吧”，然后……走了`)
eq('默认选项', [DEFAULT_PUBLISH.indent, DEFAULT_PUBLISH.blankLine, DEFAULT_PUBLISH.withTitle, DEFAULT_PUBLISH.normalize], [true, false, true, true])
const src = doc(P('他说"好"'))
toPublishText(src, '', { ...RAW, normalize: true })
eq('不改原文档', src.content[0].content[0].text, '他说"好"')

eq('字数不计空白与缩进', publishChars(`${I}甲乙\n${I}丙`), 3)
console.log(`test-publish: ${ok} 项断言通过`)
