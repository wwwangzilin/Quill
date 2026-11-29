// 启动时打开哪一篇：上次最后打开的；没了顺延；都没了退回列表第一篇
import { pickStartDoc } from './src/core/startDoc.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const list = [{ id: 'recent-edit.md' }, { id: 'novel.md' }, { id: 'note.md' }]

eq('上次看的是小说 → 打开小说，而不是最近修改的笔记', pickStartDoc(list, ['novel.md', 'note.md']), 'novel.md')
eq('最近打开的已被删 → 顺延到再上一篇', pickStartDoc(list, ['gone.md', 'note.md']), 'note.md')
eq('最近打开记录里一篇都不存在 → 退回列表第一篇', pickStartDoc(list, ['a.md', 'b.md']), 'recent-edit.md')
eq('没有最近打开记录（首次 / 清过缓存）→ 列表第一篇', pickStartDoc(list, []), 'recent-edit.md')
eq('库是空的 → undefined', pickStartDoc([], ['novel.md']), undefined)
eq('以文件名精确匹配，不做前缀 / 大小写模糊', pickStartDoc(list, ['Novel.md']), 'recent-edit.md')

console.log(`test-startdoc: ${ok} 项断言通过`)
