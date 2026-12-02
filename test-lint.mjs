import { lintParagraph, lintDoc, summarize, LONG_SENTENCE, TYPOS, parseBanned, compileBanned, MAX_BANNED, parseTerms, serializeTerms, compileTerms, MAX_TERMS } from './src/core/lint.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const kinds = (t) => lintParagraph(t).map((i) => i.kind + ':' + i.text)

// 重复字
eq('的的', kinds('这是我的的书'), ['dup:的的'])
eq('的的确确不误报', kinds('他的的确确来过'), [])
eq('叠词不误报', kinds('他慢慢地看看妈妈'), [])
eq('了了', kinds('他走了了'), ['dup:了了'])
eq('修正建议', lintParagraph('我的的书')[0].fix, '的')

// 标点
eq('逗号重复', kinds('你好，，世界'), ['punct:，，'])
eq('句号两个', kinds('好的。。'), ['punct:。。'])
eq('省略号三点不报', kinds('好的。。。'), [])
eq('感叹号叠用不报', kinds('太好了！！'), [])

// 半角
eq('半角逗号', kinds('你好,世界'), ['halfwidth:,'])
eq('半角问号', kinds('你好吗?'), ['halfwidth:?'])
eq('英文不误报', kinds('Hello, world! 3.14 ok'), [])
eq('数字小数不误报', kinds('圆周率是3.14呢'), [])
eq('汉字后句点在行尾', kinds('结束了.'), ['halfwidth:.'])
eq('时间冒号不报', kinds('会议在10:30开始'), [])
eq('中文冒号后接汉字', kinds('他说:你好'), ['halfwidth::'])
eq('建议全角', lintParagraph('你好,世界')[0].fix, '，')

// 空格
eq('汉字间空格', kinds('你 好'), ['space:你 '])
eq('中英间空格不报', kinds('用 Python 写'), [])

// 错别字
eq('即然', kinds('即然来了就坐吧'), ['typo:即然'])
eq('成语', kinds('这样的事再所难免'), ['typo:再所难免'])
eq('正确的不报', kinds('既然来了，在所难免'), [])
eq('错别字表自洽：错写与正写不同', Object.entries(TYPOS).every(([a, b]) => a !== b), true)
eq('正确写法不在错表里', Object.values(TYPOS).every((v) => !(v in TYPOS)), true)

// 长句
const longS = '字'.repeat(LONG_SENTENCE + 1)
eq('长句', lintParagraph(longS + '。').map((i) => i.kind), ['long'])
eq('刚好不报', lintParagraph('字'.repeat(LONG_SENTENCE) + '。').length, 0)
eq('分句后不长', lintParagraph(('字'.repeat(60) + '。').repeat(5)).length, 0)

// 位置
const iss = lintParagraph('前面的内容，即然如此')[0]
eq('起止下标', [iss.start, iss.end, '前面的内容，即然如此'.slice(iss.start, iss.end)], [6, 8, '即然'])
eq('空段', lintParagraph('   '), [])

// 引号 / 括号（跨段）
const q = (arr) => lintDoc(arr).filter((i) => i.kind === 'quote').map((i) => i.para + ':' + i.text + ':' + i.message.slice(0, 6))
eq('配对正常', q(['他说：“你好。”']), [])
eq('多段引语：段首重复开引号不报', q(['“第一段', '“第二段', '“第三段。”']), [])
eq('多余的闭引号', q(['你好”']), ['0:”:多了一个「”']) 
eq('一直没闭合', q(['“你好', '没有闭合的']), ['0:“:「“」一直没'])
eq('段中套同种引号', q(['他说“你说“好”']), ['0:“:双引号里面又'])
eq('括号配对', q(['（你好）']), [])
eq('括号不闭合', q(['（你好']).length, 1)
eq('书名号配对', q(['《红楼梦》']), [])
eq('括号可套娃', q(['（甲（乙）丙）']), [])
eq('直角引号配对', q(['「你好」']), [])

// 汇总与排序
const all = lintDoc(['即然，，好的', '没问题。'])
eq('按段按位置排序', all.map((i) => i.para + ':' + i.start), ['0:0', '0:2'])
eq('汇总', summarize(all), { typo: 1, punct: 1 })
eq('上限', lintDoc(Array.from({ length: 700 }, () => '即然')).length, 500)

// 自定义词表
eq('解析多种分隔', parseTerms('张三峰=张三丰\n李铭→李明\n王五 -> 王武\n# 注释\n\n坏行\n甲=甲\n=空\n空=\n'), { 张三峰: '张三丰', 李铭: '李明', 王五: '王武' })
eq('全角等号', parseTerms('甲＝乙'), { 甲: '乙' })
eq('往返', parseTerms(serializeTerms({ 甲: '乙', 丙: '丁' })), { 甲: '乙', 丙: '丁' })
eq('空词表', compileTerms({}), null)
const tissues = lintDoc(['张三峰来了，李铭也来了', '没问题'], { 张三峰: '张三丰', 李铭: '李明' })
eq('词表命中', tissues.map((i) => i.kind + ':' + i.text + '→' + i.fix), ['term:张三峰→张三丰', 'term:李铭→李明'])
eq('位置', [tissues[0].start, tissues[0].end], [0, 3])
eq('长错写优先', lintDoc(['张三峰丰'], { 张三峰: 'A', 张三峰丰: 'B' }).map((i) => i.fix), ['B'])
eq('正则特殊字符被转义', lintDoc(['a.b 和 axb'], { 'a.b': 'c' }).map((i) => i.text), ['a.b'])
eq('不给词表就不查', lintDoc(['张三峰']).length, 0)
eq('词条数上限', Object.keys(parseTerms(Array.from({ length: MAX_TERMS + 50 }, (_, i) => `错${i}=对${i}`).join('\n'))).length, MAX_TERMS)
// 待补标记
const td = lintParagraph('这里待补一段心理描写。另外TODO：核对年份，XXX。')
eq('待补标记', td.filter((i) => i.kind === 'todo').map((i) => i.text), ['待补', 'TODO', 'XXX'])
eq('待定/待续不报', lintParagraph('时间待定，未完待续。').filter((i) => i.kind === 'todo').length, 0)

// 屏蔽词
eq('解析：换行与逗号', parseBanned('甲词\n乙词，丙词、丁词\n# 注释\n\n甲词'), ['甲词', '乙词', '丙词', '丁词'])
eq('空', compileBanned([]), null)
const bi = lintDoc(['这里有甲词和乙词', '没有'], undefined, ['甲词', '乙词'])
eq('命中', bi.map((i) => i.kind + ':' + i.text), ['banned:甲词', 'banned:乙词'])
eq('屏蔽词不给修改建议', bi.every((i) => i.fix === undefined), true)
eq('长词优先', lintDoc(['甲词乙'], undefined, ['甲词', '甲词乙']).map((i) => i.text), ['甲词乙'])
eq('特殊字符转义', lintDoc(['a+b'], undefined, ['a+b']).length, 1)
eq('不传就不查', lintDoc(['甲词']).length, 0)
eq('上限', parseBanned(Array.from({ length: MAX_BANNED + 20 }, (_, i) => '词' + i).join('\n')).length, MAX_BANNED)
console.log(`test-lint: ${ok} 项断言通过`)
