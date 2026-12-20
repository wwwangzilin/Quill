// 斜杠菜单：触发检测、分组与收起、检索排序、最近使用（node 原生跑 TS）
import {
  SLASH_ITEMS, SLASH_MAX_QUERY, buildSlash, detectSlash, nextRecent, MAX_RECENT,
} from './src/editor/slashItems.ts'

let ok = 0
function eq(name, got, want) {
  const a = JSON.stringify(got), b = JSON.stringify(want)
  if (a !== b) { console.error(`✗ ${name}\n  期望: ${b}\n  实际: ${a}`); process.exit(1) }
  ok++
}
const ids = (v) => v.list.map((i) => i.id)

// —— 触发检测：只认行首 / 空白之后的 /，且 / 与光标之间没有空白
eq('行首 /', detectSlash('/'), { query: '', length: 1 })
eq('带查询词', detectSlash('/h2'), { query: 'h2', length: 3 })
eq('空白之后', detectSlash('写完了 /标题'), { query: '标题', length: 3 })
eq('网址里的 / 不触发', detectSlash('见 http://a.com/b'), null)
eq('「和/或」不触发', detectSlash('A和/或B'), null)
eq('查询词里出现空格就收起', detectSlash('/标题 '), null)
eq('已经打了别的字之后又敲空格', detectSlash('/h1 好'), null)
eq('太长不再当命令', detectSlash('/' + 'a'.repeat(SLASH_MAX_QUERY + 1)), null)
eq('恰好最长仍然有效', detectSlash('/' + 'a'.repeat(SLASH_MAX_QUERY))?.length, SLASH_MAX_QUERY + 1)
eq('紧跟汉字的 / 不触发', detectSlash('这是/'), null)
eq('原子节点（\\ufffc）后的 / 不触发', detectSlash('\ufffc/'), null)

// —— 默认视图：分组、收起少用项
const v0 = buildSlash('')
eq('默认视图的分组', v0.sections.map((s) => s.label), ['文本', '列表', '块', '插入'])
eq('默认视图条数明显少于全量', [v0.list.length, SLASH_ITEMS.length], [11, 18])
eq('少用项被收起', ['text', 'h4', 'h5', 'h6', 'hr', 'highlight', 'video'].filter((id) => ids(v0).includes(id)), [])
eq('收起项数 = 全量 - 可见', v0.hidden, SLASH_ITEMS.length - v0.list.length)
eq('每一项都归了组', SLASH_ITEMS.every((i) => ['basic', 'list', 'block', 'insert'].includes(i.group)), true)

// —— 检索：收起的项输入关键字就能找到
eq('正文能搜到', ids(buildSlash('正文')), ['text'])
eq('分割线', ids(buildSlash('分割')), ['hr'])
eq('高亮', ids(buildSlash('高亮')), ['highlight'])
eq('mark 别名', ids(buildSlash('mark')), ['highlight'])
eq('视频', ids(buildSlash('video')), ['video'])
eq('四级标题', ids(buildSlash('h4')), ['h4'])
eq('「标题」把六个级别都列出来，且按级别排', ids(buildSlash('标题')), ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
eq('大小写不敏感', ids(buildSlash('TABLE')), ['table'])
eq('检索结果是平铺的（不画分组标题）', buildSlash('标题').sections.map((s) => s.label), [null])
eq('检索时 hidden 为 0', buildSlash('标题').hidden, 0)
eq('没有匹配 → 空列表（调用方据此收起菜单，别吞回车）', [ids(buildSlash('zzzz')), buildSlash('zzzz').sections], [[], []])

// —— 相关度排序：精确 > 前缀 > 包含
{
  const items = [
    { id: 'a', label: '含有列表二字的块', aliases: [], group: 'basic' },
    { id: 'b', label: '列表工具', aliases: [], group: 'basic' },
    { id: 'c', label: '别的', aliases: ['列表'], group: 'basic' },
  ]
  eq('精确 > 前缀 > 包含', ids(buildSlash('列表', [], items)), ['c', 'b', 'a'])
}

// —— 最近使用：置顶、去重、不重复出现在分组里
const v1 = buildSlash('', ['code', 'h1', 'nope', 'code'])
eq('最近使用置顶', v1.sections[0].label, '最近使用')
eq('最近使用的内容（忽略不存在的、去重）', v1.sections[0].items.map((i) => i.id), ['code', 'h1'])
eq('置顶的不在原分组里再出现一次', ids(v1).filter((i) => i === 'code' || i === 'h1').length, 2)
eq('有最近使用时总数不变', v1.list.length, v0.list.length)
const v2 = buildSlash('', ['video'])
eq('用过的收起项会被提上来', ids(v2)[0], 'video')
eq('提上来之后不再算「收起」', v2.hidden, v0.hidden - 1)
eq('最近使用最多 3 个', buildSlash('', ['h1', 'h2', 'h3', 'bullet']).sections[0].items.length, MAX_RECENT)
eq('检索时不显示最近使用分组', buildSlash('标题', ['code']).sections.map((s) => s.label), [null])

eq('nextRecent：置顶', nextRecent(['a', 'b'], 'c'), ['c', 'a', 'b'])
eq('nextRecent：去重并提前', nextRecent(['a', 'b', 'c'], 'c'), ['c', 'a', 'b'])
eq('nextRecent：只留最近 3 个', nextRecent(['a', 'b', 'c'], 'd'), ['d', 'a', 'b'])

console.log(`slash: ${ok} 项通过`)
