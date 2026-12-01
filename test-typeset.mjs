import { typesetText, typesetDoc, DEFAULT_OPTIONS } from './src/core/typeset.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const OFF = { fullwidth: false, ellipsis: false, dash: false, quotes: 'off', trimEnd: false, stripIndent: false, spaceCjk: false, blank: 'off' }
const run = (t, o, first = true, last = true) => {
  const stats = {}
  const out = typesetText(t, { ...OFF, ...o }, { quoteOpen: false }, stats, first, last)
  return [out, stats]
}

// 全角
eq('逗号', run('你好,世界', { fullwidth: true })[0], '你好，世界')
eq('问号感叹号', run('真的吗?太好了!', { fullwidth: true })[0], '真的吗？太好了！')
eq('英文不动', run('Hello, world! 3.14', { fullwidth: true })[0], 'Hello, world! 3.14')
eq('时间不动', run('在10:30开会', { fullwidth: true })[0], '在10:30开会')
eq('中文冒号', run('他说:你好', { fullwidth: true })[0], '他说：你好')
eq('版本号不动', run('升级到v1.2版', { fullwidth: true })[0], '升级到v1.2版')
eq('行尾句点', run('结束了.', { fullwidth: true })[0], '结束了。')
eq('计数', run('甲,乙,丙', { fullwidth: true })[1], { fullwidth: 2 })

// 省略号
eq('三个点', run('等等...好吧', { ellipsis: true })[0], '等等……好吧')
eq('三个句号', run('等等。。。好吧', { ellipsis: true })[0], '等等……好吧')
eq('单个省略号', run('等等…好吧', { ellipsis: true })[0], '等等……好吧')
eq('已规范不动', run('等等……好吧', { ellipsis: true })[1], {})
eq('英文省略不动', run('Wait... what', { ellipsis: true })[0], 'Wait... what')

// 破折号
eq('双连字符', run('他--走了', { dash: true })[0], '他——走了')
eq('单破折', run('他—走了', { dash: true })[0], '他——走了')
eq('三破折', run('他———走了', { dash: true })[0], '他——走了')
eq('已规范', run('他——走了', { dash: true })[1], {})
eq('英文连字符不动', run('well-known a--b', { dash: true })[0], 'well-known a--b')

// 引号
eq('直→弯', run('他说"你好"', { quotes: 'curly' })[0], '他说“你好”')
eq('直→弯 两对', run('"甲"和"乙"', { quotes: 'curly' })[0], '“甲”和“乙”')
eq('弯引号不动', run('他说“你好”', { quotes: 'curly' })[1], {})
eq('→直角', run('他说“你好”，‘嗯’', { quotes: 'corner' })[0], '他说「你好」，『嗯』')
eq('直→直角', run('他说"你好"', { quotes: 'corner' })[0], '他说「你好」')

// 首尾空白
eq('段末空白', run('你好  　', { trimEnd: true })[0], '你好')
eq('只在最后一个节点去', run('你好  ', { trimEnd: true }, true, false)[0], '你好  ')
eq('去缩进', run('　　正文', { stripIndent: true })[0], '正文')
eq('缩进默认不动', run('　　正文', {})[0], '　　正文')

// 中英文空格
eq('加空格', run('用Python写3个脚本', { spaceCjk: true })[0], '用 Python 写 3 个脚本')
eq('已有空格不重复', run('用 Python 写', { spaceCjk: true })[1], {})

// 默认选项下的综合
const stats = {}
const out = typesetText('他说"走吧",然后...走了--没回头. ', DEFAULT_OPTIONS, { quoteOpen: false }, stats)
eq('综合', out, '他说“走吧”，然后……走了——没回头。')

// 文档
const P = (...c) => ({ type: 'paragraph', content: c.map((x) => (typeof x === 'string' ? { type: 'text', text: x } : x)) })
const doc = {
  type: 'doc',
  content: [
    P('他说"你好'),
    P({ type: 'text', text: '代码,不动', marks: [{ type: 'code' }] }, '，然后"再见"...'),
    { type: 'codeBlock', content: [{ type: 'text', text: 'a,b "c"...' }] },
    { type: 'paragraph' },
    { type: 'paragraph', content: [{ type: 'text', text: '  ' }] },
    { type: 'paragraph' },
    P('尾声.'),
  ],
}
const r = typesetDoc(doc, DEFAULT_OPTIONS)
eq('引号在段内独立配对', r.doc.content[0].content[0].text, '他说“你好')
eq('行内代码不动', r.doc.content[1].content[0].text, '代码,不动')
eq('同段后面的引号', r.doc.content[1].content[1].text, '，然后“再见”……')
eq('代码块不动', r.doc.content[2].content[0].text, 'a,b "c"...')
eq('连续空段折叠为一个', r.doc.content.filter((n) => n.type === 'paragraph' && !n.content?.some((c) => c.text?.trim())).length, 1)
eq('尾句', r.doc.content[r.doc.content.length - 1].content[0].text, '尾声。')
eq('原文档不被改', doc.content[0].content[0].text, '他说"你好')
eq('总数>0', r.total > 0, true)
const clean = { type: 'doc', content: [P('已经很规范了。')] }
eq('无改动返回同一引用', typesetDoc(clean, DEFAULT_OPTIONS).doc === clean, true)
const rm = typesetDoc(doc, { ...OFF, blank: 'remove' })
eq('remove 全删', rm.doc.content.filter((n) => n.type === 'paragraph' && !n.content?.some((c) => c.text?.trim())).length, 0)
eq('remove 计数', rm.stats, { blank: 3 })
eq('纯英文引号不碰', run('He said "hi"', { quotes: 'curly' })[0], 'He said "hi"')
eq('纯英文引号不碰（直角）', run('He said "hi"', { quotes: 'corner' })[0], 'He said "hi"')
console.log(`test-typeset: ${ok} 项断言通过`)
