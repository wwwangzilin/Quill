// 平行稿：命名、上限、对比统计、采纳留底
import {
  defaultName, cleanName, whyNotAdd, countChars, diffStat, backupName, adopt,
  MAX_DRAFTS, MAX_DRAFT_CHARS,
} from './src/core/drafts.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const D = (id, name, md) => ({ id, name, created: 1, md })

eq('默认名', defaultName([]), '平行稿 1')
eq('默认名跳过已占用', defaultName([D('a', '平行稿 1', ''), D('b', '平行稿 3', '')]), '平行稿 2')
eq('清洗名字', cleanName('  新 \n 结局  ', []), '新 结局')
eq('空名退回默认', cleanName('   ', [D('a', '平行稿 1', '')]), '平行稿 2')
eq('名字限长', cleanName('x'.repeat(100), []).length, 40)

eq('可以新增', whyNotAdd('abc', []), null)
eq('满了', whyNotAdd('abc', Array.from({ length: MAX_DRAFTS }, (_, i) => D('i' + i, 'n' + i, ''))) !== null, true)
eq('太长', whyNotAdd('x'.repeat(MAX_DRAFT_CHARS + 1), []) !== null, true)
eq('字数不计空白', countChars('a b\n c'), 3)

eq('相同', diffStat('a\nb', 'a\nb'), { added: 0, removed: 0, same: true })
eq('改一行', diffStat('a\nb\nc', 'a\nB\nc'), { added: 1, removed: 1, same: false })
eq('只增', diffStat('a', 'a\nb\nc'), { added: 2, removed: 0, same: false })
eq('空行不计', diffStat('a', 'a\n\n\n'), { added: 0, removed: 0, same: true })
eq('备份名格式', backupName(new Date(2026, 10, 29, 16, 5)), '采纳前 11-29 16:05')

// 采纳
let list = [D('1', '甲', '甲版')]
let r = adopt(list, '1', '当前版')
eq('采纳返回目标内容', r.md, '甲版')
eq('采纳先留底', r.list.length, 2)
eq('留底内容是当前版', r.list[1].md, '当前版')
eq('留底名', r.list[1].name.startsWith('采纳前 '), true)
eq('被采纳的保留', r.list[0].id, '1')
eq('找不到', adopt(list, 'zzz', 'x'), null)
eq('当前等于目标不留底', adopt(list, '1', '甲版').list.length, 1)
eq('当前已存在于别的稿不重复留底', adopt([D('1', '甲', '甲版'), D('2', '乙', '当前版')], '1', '当前版').list.length, 2)

// 上限：挤掉最老的「采纳前」，不动手动稿
let full = [D('m', '手动', 'M'), D('b1', '采纳前 01-01 00:00', 'B1')]
for (let i = 0; i < MAX_DRAFTS - 2; i++) full.push(D('h' + i, '手' + i, 'H' + i))
eq('已满', full.length, MAX_DRAFTS)
r = adopt(full, 'm', '全新当前')
eq('满了仍可采纳', r.md, 'M')
eq('长度不超上限', r.list.length, MAX_DRAFTS)
eq('最老的留底被挤掉', r.list.some((d) => d.id === 'b1'), false)
eq('手动稿全在', r.list.filter((d) => !d.name.startsWith('采纳前 ')).length, MAX_DRAFTS - 1)

console.log(`test-drafts: ${ok} 项断言通过`)
