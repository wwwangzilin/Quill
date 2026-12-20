// 打字时的行内 Markdown 规则：中文紧跟汉字也要能转，且不误伤英文 / 金额（node 原生跑 TS）
import { MARK_RULES, MATH_FIND, FOOTNOTE_FIND, LINK_FIND } from './src/core/inlineRules.ts'

let ok = 0
function eq(name, got, want) {
  const a = JSON.stringify(got), b = JSON.stringify(want)
  if (a !== b) { console.error(`✗ ${name}\n  期望: ${b}\n  实际: ${a}`); process.exit(1) }
  ok++
}
/** 光标前的文字 text，哪个 mark 会在这一刻被转？返回 [mark, 内文]；都不转返回 null */
function mark(text) {
  for (const r of MARK_RULES) {
    const m = r.find.exec(text)
    if (m) return [r.mark, m[m.length - 1]]
  }
  return null
}

// 以前必须先加空格才转的：紧跟汉字
eq('高亮·紧跟汉字', mark('这是==重点=='), ['highlight', '重点'])
eq('粗体·紧跟汉字', mark('这是**重点**'), ['bold', '重点'])
eq('斜体·紧跟汉字', mark('这是*重点*'), ['italic', '重点'])
eq('斜体·下划线', mark('这是_重点_'), ['italic', '重点'])
eq('删除线·紧跟汉字', mark('这是~~重点~~'), ['strike', '重点'])
eq('标点后面', mark('他说：==重点=='), ['highlight', '重点'])
eq('行首', mark('==重点=='), ['highlight', '重点'])
eq('空格后（老场景不退化）', mark('a ==b=='), ['highlight', 'b'])
eq('单个字', mark('**a**'), ['bold', 'a'])
eq('内文里带空格', mark('==两个 词=='), ['highlight', '两个 词'])

// 不能误伤
eq('snake_case_name', mark('snake_case_name'), null)
eq('2*3*4', mark('2*3*4'), null)
eq('x==y（比较运算）', mark('x == y'), null)
eq('开标记后跟空格不转', mark('这是== 重点=='), null)
eq('闭标记前有空格不转', mark('这是==重点 =='), null)
eq('只有一个等号', mark('a=b=c'), null)
eq('粗体打到一半（**粗体*）不会被当成斜体', mark('**粗体*'), null)
eq('粗体打完不会被误判成斜体', mark('这是**粗体**')[0], 'bold')
eq('三星号不转（留给粗斜体）', mark('***x***'), null)

// 公式 / 脚注 / 链接：以前要重新打开才生效
eq('行内公式', MATH_FIND.exec('设$x^2$')?.[1], 'x^2')
eq('公式·紧跟汉字', MATH_FIND.exec('令$a+b$')?.[1], 'a+b')
eq('金额不当公式（闭 $ 前是空格）', MATH_FIND.exec('共$5 和 $'), null)
eq('$$ 块公式的分隔不当行内', MATH_FIND.exec('$$'), null)
eq('转义的 \\$ 不当开头', MATH_FIND.exec('价格\\$5$'), null)
eq('脚注引用', FOOTNOTE_FIND.exec('见[^1]')?.[1], '1')
eq('脚注·文字标签', FOOTNOTE_FIND.exec('见[^注释a]')?.[1], '注释a')
eq('转义不算脚注', FOOTNOTE_FIND.exec('\\[^1]'), null)
const l = LINK_FIND.exec('看[官网](https://a.com)')
eq('链接', [l?.[1], l?.[2]], ['官网', 'https://a.com'])
eq('图片语法不当链接', LINK_FIND.exec('![图](a.png)'), null)

console.log(`inlineRules: ${ok} 项通过`)
