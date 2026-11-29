// 净化规则：校验、文本 / 文档处理、作用域、常用规则
import {
  validateRule, compileRule, compileFor, purifyText, purifyDoc, countHits,
  PRESETS, ruleFromPreset, MAX_FIND,
} from './src/core/purify.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const R = (o) => ({ id: 'r' + Math.random(), name: '', find: '', replace: '', regex: false, mode: 'replace', scope: 'all', on: true, ...o })
const C = (...rs) => rs.map((r) => compileRule(R(r)))

// —— 校验 ——
eq('空查找', validateRule({ find: '', regex: false, mode: 'replace' }), '请填写要查找的内容')
eq('太长', validateRule({ find: 'a'.repeat(MAX_FIND + 1), regex: false, mode: 'replace' })?.includes('太长'), true)
eq('坏正则', validateRule({ find: '(', regex: true, mode: 'replace' })?.startsWith('正则写得不对'), true)
eq('能匹配空串的正则被挡（a*）', validateRule({ find: 'a*', regex: true, mode: 'replace' })?.includes('空内容'), true)
eq('能匹配空串的正则被挡（删行模式更危险）', validateRule({ find: '.*', regex: true, mode: 'dropLine' })?.includes('空内容'), true)
eq('同样的字符在「普通文字」里就是字面意思，不报错', validateRule({ find: 'a*', regex: false, mode: 'replace' }), null)
eq('正常正则通过', validateRule({ find: '^[\\u3000 ]+', regex: true, mode: 'replace' }), null)
eq('关着的规则不编译', compileRule(R({ find: 'x', on: false })), null)
eq('无效规则不编译', compileRule(R({ find: '(', regex: true })), null)

// —— 纯文本 ——
eq('替换（普通文字）', purifyText('甲乙甲', C({ find: '甲', replace: '丙' })), '丙乙丙')
eq('替换成空 = 删除', purifyText('他说：[广告]你好', C({ find: '[广告]' })), '他说：你好')
eq('普通文字里的正则元字符按字面匹配', purifyText('a.b a+b', C({ find: '.' })), 'ab a+b')
eq('普通文字替换里的 $& 不被展开', purifyText('x', C({ find: 'x', replace: '$&$&' })), '$&$&')
eq('正则替换可用 $1', purifyText('第12章', C({ find: '第(\\d+)章', replace: 'Ch$1', regex: true })), 'Ch12')
eq('删除整行', purifyText('正文一\n更多精彩请访问 www.x.com\n正文二', C({ find: 'www\\.', regex: true, mode: 'dropLine' })), '正文一\n正文二')
eq('多条规则依次生效', purifyText('甲 乙', C({ find: '甲', replace: '乙' }, { find: '乙', replace: '丙' })), '丙 丙')
eq('没有规则 → 原样', purifyText('abc', []), 'abc')
eq('多次调用结果一致（g 标志的 lastIndex 不残留）', (() => { const c = C({ find: '甲', replace: '丙' }); return [purifyText('甲', c), purifyText('甲', c), purifyText('甲', c)] })(), ['丙', '丙', '丙'])
eq('删行：同一规则连续判断不受 lastIndex 影响', (() => { const c = C({ find: '广告', mode: 'dropLine' }); return purifyText('广告\n广告\n广告\n正文', c) })(), '正文')

// —— 文档 ——
const P = (...kids) => ({ type: 'paragraph', content: kids })
const T = (text, marks) => (marks ? { type: 'text', text, marks } : { type: 'text', text })
const doc = (...blocks) => ({ type: 'doc', content: blocks })

const d1 = doc(P(T('他说：'), T('[广告]', [{ type: 'bold' }]), T('你好', [{ type: 'italic' }])))
const o1 = purifyDoc(d1, C({ find: '[广告]' }))
eq('文字节点替换成空 → 节点被移除，其余节点保留各自的格式', o1.content[0].content, [T('他说：'), T('你好', [{ type: 'italic' }])])
eq('原文档对象没被改动（不可变）', d1.content[0].content.length, 3)

const d2 = doc(P(T('正文')), P(T('请访问 '), T('www.x.com', [{ type: 'link' }]), T(' 阅读')), P(T('结尾')))
eq('删行：按整段拼起来的文字判断（即使网址在别的格式节点里）', purifyDoc(d2, C({ find: 'www\\.', regex: true, mode: 'dropLine' })).content.map((b) => b.content[0].text), ['正文', '结尾'])

const d3 = doc({ type: 'bulletList', content: [{ type: 'listItem', content: [P(T('广告'))] }, { type: 'listItem', content: [P(T('保留'))] }] })
const o3 = purifyDoc(d3, C({ find: '广告', mode: 'dropLine' }))
eq('容器里删掉一项，其余保留', o3.content[0].content.length, 1)
const d4 = doc({ type: 'blockquote', content: [P(T('广告'))] }, P(T('正文')))
eq('容器被删空 → 连容器一起删', purifyDoc(d4, C({ find: '广告', mode: 'dropLine' })).content.map((b) => b.type), ['paragraph'])
eq('没有规则 → 返回同一个引用', purifyDoc(d1, []) === d1, true)
eq('没有内容的块（分隔线 / 图片）原样保留', purifyDoc(doc({ type: 'horizontalRule' }, P(T('x'))), C({ find: 'x', replace: 'y' })).content.map((b) => b.type), ['horizontalRule', 'paragraph'])
const d5 = doc(P(T('甲'), { type: 'hardBreak' }, T('乙')))
eq('硬换行保留', purifyDoc(d5, C({ find: '甲', replace: '丙' })).content[0].content.map((n) => n.type), ['text', 'hardBreak', 'text'])

// —— 作用域 ——
const rules = [R({ find: 'a', scope: 'all' }), R({ find: 'b', scope: 'book', book: 'one.md' }), R({ find: 'c', scope: 'book', book: 'two.md' }), R({ find: 'd', on: false })]
eq('通用 + 本书专属；别的书的、关着的不算', compileFor(rules, 'one.md').length, 2)
eq('换一本书，只剩通用的和那本的', compileFor(rules, 'two.md').length, 2)
eq('另一本书只有通用的', compileFor(rules, 'three.md').length, 1)

// —— 统计 ——
eq('统计命中：删行按行、替换按次数', countHits('广告\n正文 甲 甲\n正文', C({ find: '广告', mode: 'dropLine' }, { find: '甲', replace: '' })), { dropped: 1, replaced: 2 })

// —— 常用规则：真的能干活，且不会误伤正常文字 ——
const preset = (name) => PRESETS.find((p) => p.name === name)
const pr = (name) => [compileRule(ruleFromPreset(preset(name), 'all'))]
eq('预设都能通过校验', PRESETS.every((p) => validateRule(p) === null), true)
eq('预设：含网址的行被删，普通行不动', purifyText('他笑了。\n更多章节请访问 https://x.com/book\n她点头。', pr('删除含网址的行')), '他笑了。\n她点头。')
eq('预设：行首缩进去掉，行中空格不动', purifyText('　　他走了。\n正文 里有 空格', pr('去掉行首的空格缩进')), '他走了。\n正文 里有 空格')
eq('预设：「请记住本站」类', purifyText('请记住本站网址：abc\n他记住了本站的规矩。', pr('删除「请记住本站」类提示')), '他记住了本站的规矩。')
eq('预设：零宽字符', purifyText('你​好﻿', pr('去掉文中的零宽字符')), '你好')
eq('预设带作用域', ruleFromPreset(preset('删除含网址的行'), 'book', 'x.md').book, 'x.md')

console.log(`test-purify: ${ok} 项断言通过`)
