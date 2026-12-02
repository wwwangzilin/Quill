// Word 导出：zip 结构、转义、样式、列表编号、表格补齐、链接、占位与丢弃规则
import { docToDocx } from './src/core/docx.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
function truthy(name, v, detail = '') {
  if (!v) {
    console.error(`✗ ${name} ${detail}`)
    process.exit(1)
  }
  ok++
}

/** 读「只存不压」的 zip：本地文件头里直接有大小，顺序读就行 */
function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const dec = new TextDecoder()
  const files = {}
  let off = 0
  while (off + 30 <= bytes.length && dv.getUint32(off, true) === 0x04034b50) {
    const method = dv.getUint16(off + 8, true)
    const size = dv.getUint32(off + 18, true)
    const nameLen = dv.getUint16(off + 26, true)
    const extraLen = dv.getUint16(off + 28, true)
    const name = dec.decode(bytes.subarray(off + 30, off + 30 + nameLen))
    const start = off + 30 + nameLen + extraLen
    if (method !== 0) throw new Error(`${name} 不是 STORE`)
    files[name] = dec.decode(bytes.subarray(start, start + size))
    off = start + size
  }
  return files
}

const t = (s, marks) => ({ type: 'text', text: s, ...(marks ? { marks } : {}) })
const p = (...c) => ({ type: 'paragraph', content: c })
const h = (l, s) => ({ type: 'heading', attrs: { level: l }, content: [t(s)] })
const li = (...c) => ({ type: 'listItem', content: c })
const doc = (...c) => ({ type: 'doc', content: c })
const build = (d, title = '标题') => readZip(docToDocx(d, title))

/* ---------- 包结构 ---------- */
{
  const f = build(doc(p(t('hi'))))
  eq('包含 OOXML 必需部件', Object.keys(f), [
    '[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/styles.xml', 'word/numbering.xml', 'docProps/core.xml',
  ])
  truthy('Content_Types 声明了 document / styles / numbering', ['document.main', 'styles', 'numbering'].every((k) => f['[Content_Types].xml'].includes(k)))
  truthy('每个部件都有 XML 声明', Object.values(f).every((x) => x.startsWith('<?xml')))
  truthy('核心属性里有标题', f['docProps/core.xml'].includes('<dc:title>标题</dc:title>'))
}

/* ---------- 标题 ---------- */
{
  const x = build(doc(h(1, '正文一级'), p(t('段'))), '文档名')['word/document.xml']
  truthy('文档名成为 Title 段，正文标题用 Heading1', x.includes('w:val="Title"') && x.includes('w:val="Heading1"'))
  const dup = build(doc(h(1, '文档名'), p(t('段'))), '文档名')['word/document.xml']
  truthy('正文首个一级标题与文档名相同时不重复写 Title', !dup.includes('w:val="Title"'))
}

/* ---------- 转义与非法字符 ---------- */
{
  const x = build(doc(p(t('a & b <c> "d"\u0001\u000b'))))['word/document.xml']
  truthy('特殊字符被转义', x.includes('a &amp; b &lt;c&gt; &quot;d&quot;'))
  truthy('控制字符被剔除', !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(x))
  const tab = build(doc(p(t('甲\t乙\n丙'))))['word/document.xml']
  truthy('制表符和换行拆成 w:tab / w:br', tab.includes('<w:tab/>') && tab.includes('<w:br/>'))
}

/* ---------- 行内格式与链接 ---------- */
{
  const f = build(doc(p(t('粗', [{ type: 'bold' }]), t('斜', [{ type: 'italic' }]), t('线', [{ type: 'strike' }]), t('码', [{ type: 'code' }]), t('亮', [{ type: 'highlight' }]), t('链', [{ type: 'link', attrs: { href: 'https://a.com/?x=1&y=2' } }]))))
  const x = f['word/document.xml']
  truthy('加粗 / 斜体 / 删除线 / 高亮', x.includes('<w:b/>') && x.includes('<w:i/>') && x.includes('<w:strike/>') && x.includes('<w:highlight w:val="yellow"/>'))
  truthy('行内代码用等宽字体并带底色', x.includes('w:ascii="Consolas"') && x.includes('w:fill="EFEFEF"'))
  truthy('链接走 relationship，目标里的 & 被转义', x.includes('<w:hyperlink r:id="rIdL1"') && f['word/_rels/document.xml.rels'].includes('Target="https://a.com/?x=1&amp;y=2" TargetMode="External"'))
}

/* ---------- 列表：每个有序列表各自从 1 开始 ---------- */
{
  const f = build(doc(
    { type: 'orderedList', content: [li(p(t('甲'))), li(p(t('乙')))] },
    { type: 'orderedList', content: [li(p(t('丙')))] },
    { type: 'bulletList', content: [li(p(t('点'), ), { type: 'orderedList', content: [li(p(t('嵌套')))] })] },
  ))
  const used = [...new Set([...f['word/document.xml'].matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1]))].sort()
  const defined = [...f['word/numbering.xml'].matchAll(/<w:num w:numId="(\d+)"/g)].map((m) => m[1]).sort()
  eq('有序列表各用独立 numId（无序共用 1）', used, ['1', '2', '3', '4'])
  eq('用到的 numId 全部在 numbering.xml 里定义', used.every((id) => defined.includes(id)), true)
  truthy('每个有序列表都有从 1 重新开始的覆盖', (f['word/numbering.xml'].match(/<w:startOverride w:val="1"\/>/g) || []).length === 3 * 9)
  const task = build(doc({ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(t('做完'))] }, { type: 'taskItem', attrs: { checked: false }, content: [p(t('没做'))] }] }))['word/document.xml']
  truthy('待办项用 ☑ / ☐ 前缀', task.includes('☑ ') && task.includes('☐ '))
}

/* ---------- 表格 ---------- */
{
  const x = build(doc({ type: 'table', content: [
    { type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('A'))] }, { type: 'tableHeader', content: [p(t('B'))] }, { type: 'tableHeader', content: [p(t('C'))] }] },
    { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('1'))] }] },
  ] }))['word/document.xml']
  eq('列数不齐的行补成整行（每行 3 个单元格）', (x.match(/<w:tc>/g) || []).length, 6)
  eq('网格列数与最宽行一致', (x.match(/<w:gridCol /g) || []).length, 3)
  truthy('首行标为表头行，表后有段落隔开', x.includes('<w:tblHeader/>') && /<\/w:tbl><w:p>/.test(x))
}

/* ---------- 代码块 / 引用 / 分割线 / 占位 / 丢弃 ---------- */
{
  const x = build(doc(
    { type: 'codeBlock', content: [t('a\n  b\n')] },
    { type: 'blockquote', content: [p(t('引'))] },
    { type: 'horizontalRule' },
    p({ type: 'image', attrs: { src: 'assets/x.png', alt: '图注' } }),
    { type: 'frontmatter', attrs: { yaml: 'secret: 1' } },
  ))['word/document.xml']
  eq('代码块按行拆成段落（含结尾空行共 3 行）', (x.match(/w:val="CodeBlock"/g) || []).length, 3)
  truthy('代码缩进用不换行空格保住', x.includes('\u00A0\u00A0b'))
  truthy('引用用 Quote 样式', x.includes('w:val="Quote"'))
  truthy('分割线是带下边框的空段', x.includes('<w:pBdr><w:bottom'))
  truthy('图片写成占位符，不丢', x.includes('[图片：图注]'))
  truthy('YAML 元数据不进正文', !x.includes('secret'))
}

/* ---------- 边界 ---------- */
{
  const f = build(doc(), '')
  truthy('空文档、空标题也能出合法包', f['word/document.xml'].includes('<w:body>') && f['word/document.xml'].includes('<w:sectPr>'))
  const x = build(doc({ type: 'mysteryBlock', content: [p(t('不认识的块里的字'))] }))['word/document.xml']
  truthy('不认识的块不丢文字', x.includes('不认识的块里的字'))
}

console.log(`test-docx: ${ok} 项断言通过`)
