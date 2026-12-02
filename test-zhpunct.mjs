// 中文标点：输入时的引号 / 省略号选择，以及一键整理（tidyBlock）的各条规则与「不该动的」
import { pickQuote, pickEllipsis, tidyBlock, totalChanges, isCjk, isZh } from './src/core/zhPunct.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const tidy = (s) => tidyBlock([s]).parts[0]

/* ---------- 字符判断 ---------- */
eq('isCjk', ['中', 'a', '，', '3', undefined].map(isCjk), [true, false, false, false, false])
eq('isZh 含中文标点', ['中', '，', '”', '…', 'a', ',', ' '].map(isZh), [true, true, true, true, false, false, false])

/* ---------- 输入时选哪个引号 ---------- */
eq('空段首 → 开引号', pickQuote('', 'double'), '“')
eq('冒号后 → 开引号', pickQuote('他说：', 'double'), '“')
eq('有未配对的开引号 → 闭引号', pickQuote('他说：“你好，', 'double'), '”')
eq('逗号后既可能开也可能闭，按配对判断（已闭合 → 再开）', pickQuote('他说：“你好，”他笑了，又说', 'double'), '“')
eq('嵌套的单引号：外层已开，内层开', pickQuote('“他说', 'single'), '‘')
eq('单引号配对', pickQuote('“他说‘你好', 'single'), '’')
eq('英文撇号（字母后面）→ ’，不当成开引号', pickQuote("don", 'single'), '’')
eq('撇号不干扰后面单引号的配对', [pickQuote("don’t say ", 'single'), pickQuote("don’t say ‘hi", 'single')], ['‘', '’'])

/* ---------- 省略号 ---------- */
eq('汉字 / 中文标点 / 段首 → ……', [pickEllipsis('他'), pickEllipsis('，'), pickEllipsis('')], ['……', '……', '……'])
eq('英文字母后不转换', [pickEllipsis('d'), pickEllipsis('9'), pickEllipsis(' ')], [null, null, null])

/* ---------- 整理：该动的 ---------- */
eq('半角标点 + 引号 + 省略号 + 空格一把理顺', tidy('  　　他说,"你好..." 然后走了.'), '他说，“你好……”然后走了。')
eq('汉字之间的空格去掉，连续空格合并', [tidy('中 文  之间 的 空格'), tidy('你好  world  ,  ok')], ['中文之间的空格', '你好 world , ok'])
eq('-- → ——，括号换全角', tidy('他说:"今天(周五)天气不错--真的"'), '他说：“今天（周五）天气不错——真的”')
eq('汉字之间孤零零的 — → ——，已有的 —— 不动', tidy('她——他—她'), '她——他——她')
eq('。。。 / ....... / …… 以上 → ……', tidy('第一章....... 开始。。。'), '第一章……开始……')
eq('段首的全角空格和制表符是多余的缩进', tidy('\t　　　正文'), '正文')
eq('段尾空格去掉', tidy('正文   '), '正文')
eq('冒号 / 分号 / 问号 / 叹号', tidy('你好:世界;真的?是的!'), '你好：世界；真的？是的！')

/* ---------- 整理：不该动的 ---------- */
eq('英文句子原样', tidy('He said "hi" and don\'t go... ok'), 'He said "hi" and don\'t go... ok')
eq('时间 / 网址 / 小数 / 缩写', tidy('时间12:30,网址http://a.com,小数3.14,e.g. foo,bar'), '时间12:30,网址http://a.com,小数3.14,e.g. foo,bar')
eq('分割线与 yaml 的 --- 不动', [tidy('---'), tidy('中文---中文')], ['---', '中文---中文'])
eq('英文括号保留', tidy('请看(iPhone)说明'), '请看(iPhone)说明')
eq('单个减号 / 负号不动', tidy('温度 -5 度'), '温度 -5 度')
eq('英文撇号不被当引号', tidy("中文 don't 中文"), "中文 don't 中文")

/* ---------- 跨片段与不透明节点 ---------- */
{
  // 「**强调**,后文」：逗号前面的汉字在另一个（加粗）片段里
  const r = tidyBlock(['他说', '强调', ',后文'])
  eq('跨片段上下文：逗号接在上一片段的汉字后', r.parts, ['他说', '强调', '，后文'])
}
{
  // 行内代码 / 链接 / 图片是 null：原样保留，并占一个位置，不被当成空白
  const r = tidyBlock(['你好,', null, ' 世界'])
  eq('不透明节点原样保留', r.parts, ['你好，', null, ' 世界'])
  const r2 = tidyBlock([null, ' 开头的空格不是段首'])
  eq('段首判定不会被不透明节点骗到', r2.parts, [null, ' 开头的空格不是段首'])
}
eq('结果片段与输入一一对应（长度一致）', tidyBlock(['a', null, 'b', 'c']).parts.length, 4)

/* ---------- 统计 ---------- */
{
  const r = tidyBlock(['  他说,"好..." 走了.'])
  eq('统计：段首空格 / 标点 / 引号 / 省略号 / 字间空格（引号后那个空格也去掉了）', [r.stats.lead, r.stats.punct, r.stats.quotes, r.stats.ellipsis, r.stats.dash, r.stats.spaces, totalChanges(r.stats)], [2, 2, 2, 1, 0, 1, 8])
  eq('没有改动 → 统计全 0', totalChanges(tidyBlock(['已经整整齐齐，“好的”。']).stats), 0)
}
eq('幂等：整理两次与一次相同', (() => { const a = tidy('他说,"你好..." 然后--走了.'); return [a, tidy(a)] })(), ['他说，“你好……”然后——走了。', '他说，“你好……”然后——走了。'])

console.log(`test-zhpunct: ${ok} 项断言通过`)
