/**
 * 文档 → Word（.docx）。
 *
 * 不引依赖：.docx 本质是一个 zip 里放几份 XML，zip 写入器项目里已经有（core/zip.ts）。
 * 覆盖正文里会出现的块：标题、段落、引用、代码块、分割线、表格、有序 / 无序 / 待办列表、
 * 行内加粗 / 斜体 / 删除线 / 行内代码 / 高亮 / 链接 / 公式原文 / 脚注标记。
 *
 * 取舍（都是有意的）：
 *   · **图片不嵌入**，写成「[图片：说明]」占位。图片在文档里只是 assets/ 下的相对路径，
 *     这个纯函数拿不到字节；要嵌图得由调用方把图读出来再传进来，那是另一件事。
 *   · 公式不排版，原样放 LaTeX 源码（行内斜体、块级等宽），总比丢了强。
 *   · 样式用 Word 自带的名字（Heading1…、Quote、Hyperlink），在 Word 里改主题 / 样式集能整体生效。
 *   · 页面 A4、边距 2.54cm；中文字体指向微软雅黑（没有时 Word 自动回退）。
 */
import type { JSONContent } from '@tiptap/core'
import { makeZip } from './zip.ts'

/** XML 1.0 不允许的控制字符，混进去 Word 会报「文件已损坏」 */
// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g

const esc = (s: string): string =>
  s
    .replace(XML_BAD, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'

/** 页面正文宽度（twips）：A4 11906 减去左右各 1440 */
const TEXT_W = 9026

interface Ctx {
  /** 外链 → relationship id */
  links: Map<string, string>
  /** 每个有序列表一个 numId（各自从 1 开始数） */
  orderedNums: number[]
  nextNumId: number
}

/* ------------------------------ 行内 ------------------------------ */

interface RunStyle {
  b?: boolean
  i?: boolean
  strike?: boolean
  code?: boolean
  highlight?: boolean
  sup?: boolean
  color?: string
  link?: string
}

function rPr(st: RunStyle): string {
  let x = ''
  if (st.link) x += '<w:rStyle w:val="Hyperlink"/>'
  if (st.code) x += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="Consolas" w:cs="Consolas"/>'
  if (st.b) x += '<w:b/>'
  if (st.i) x += '<w:i/>'
  if (st.strike) x += '<w:strike/>'
  if (st.color) x += `<w:color w:val="${st.color}"/>`
  if (st.highlight) x += '<w:highlight w:val="yellow"/>'
  if (st.code) x += '<w:shd w:val="clear" w:color="auto" w:fill="EFEFEF"/>'
  if (st.sup) x += '<w:vertAlign w:val="superscript"/>'
  return x ? `<w:rPr>${x}</w:rPr>` : ''
}

function run(text: string, st: RunStyle = {}): string {
  if (!text) return ''
  // 制表符和换行在 w:t 里不生效，要拆成 w:tab / w:br
  const parts = text.split(/(\t|\r?\n)/)
  const body = parts
    .map((p) => {
      if (p === '\t') return '<w:tab/>'
      if (p === '\n' || p === '\r\n') return '<w:br/>'
      return p ? `<w:t xml:space="preserve">${esc(p)}</w:t>` : ''
    })
    .join('')
  return `<w:r>${rPr(st)}${body}</w:r>`
}

function inlineRuns(node: JSONContent, ctx: Ctx, base: RunStyle = {}): string {
  let out = ''
  for (const c of node.content ?? []) {
    if (c.type === 'text') {
      const st: RunStyle = { ...base }
      let href = ''
      for (const m of c.marks ?? []) {
        if (m.type === 'bold') st.b = true
        else if (m.type === 'italic') st.i = true
        else if (m.type === 'strike') st.strike = true
        else if (m.type === 'code') st.code = true
        else if (m.type === 'highlight') st.highlight = true
        else if (m.type === 'link') href = String(m.attrs?.href ?? '')
      }
      if (href) {
        let id = ctx.links.get(href)
        if (!id) {
          id = `rIdL${ctx.links.size + 1}`
          ctx.links.set(href, id)
        }
        out += `<w:hyperlink r:id="${id}" w:history="1">${run(c.text ?? '', { ...st, link: href })}</w:hyperlink>`
      } else {
        out += run(c.text ?? '', st)
      }
    } else if (c.type === 'hardBreak') {
      out += '<w:r><w:br/></w:r>'
    } else if (c.type === 'image') {
      out += run(`[图片：${String(c.attrs?.alt ?? c.attrs?.title ?? '').trim() || '未命名'}]`, { ...base, i: true, color: '888888' })
    } else if (c.type === 'mathInline') {
      out += run(String(c.attrs?.latex ?? ''), { ...base, i: true })
    } else if (c.type === 'footnoteRef') {
      out += run(`[${String(c.attrs?.label ?? '')}]`, { ...base, sup: true })
    } else {
      out += inlineRuns(c, ctx, base) // 未知行内容器：往里找文字
    }
  }
  return out
}

/* ------------------------------ 块级 ------------------------------ */

interface BlockOpts {
  /** 引用嵌套深度 */
  quote: number
  /** 列表缩进里额外的左缩进（twips），用于列表项里的续段 */
  indent: number
}

function para(runs: string, o: { style?: string; ind?: number; num?: { id: number; lvl: number }; extra?: string } = {}): string {
  let p = ''
  if (o.style) p += `<w:pStyle w:val="${o.style}"/>`
  if (o.num) p += `<w:numPr><w:ilvl w:val="${Math.min(8, o.num.lvl)}"/><w:numId w:val="${o.num.id}"/></w:numPr>`
  if (o.extra) p += o.extra
  if (o.ind) p += `<w:ind w:left="${o.ind}"/>`
  return `<w:p>${p ? `<w:pPr>${p}</w:pPr>` : ''}${runs}</w:p>`
}

function blocks(nodes: JSONContent[] | undefined, ctx: Ctx, o: BlockOpts): string {
  return (nodes ?? []).map((n) => block(n, ctx, o)).join('')
}

function listBlock(node: JSONContent, ctx: Ctx, o: BlockOpts, depth: number): string {
  const ordered = node.type === 'orderedList'
  const task = node.type === 'taskList'
  let numId = 1 // 无序列表共用 1
  if (ordered) {
    numId = ctx.nextNumId++
    ctx.orderedNums.push(numId)
  }
  let out = ''
  for (const li of node.content ?? []) {
    let first = true
    const prefix = task ? (li.attrs?.checked ? '☑ ' : '☐ ') : ''
    for (const kid of li.content ?? []) {
      if (kid.type === 'bulletList' || kid.type === 'orderedList' || kid.type === 'taskList') {
        out += listBlock(kid, ctx, o, depth + 1)
        continue
      }
      if (kid.type === 'paragraph' || kid.type === 'heading') {
        const runs = (first && prefix ? run(prefix) : '') + inlineRuns(kid, ctx)
        out += first
          ? task
            ? para(runs, { style: 'ListParagraph', ind: 360 * (depth + 1) + o.indent })
            : para(runs, { style: 'ListParagraph', num: { id: numId, lvl: depth } })
          : para(runs, { style: 'ListParagraph', ind: 720 * (depth + 1) + o.indent })
        first = false
      } else {
        out += block(kid, ctx, { ...o, indent: o.indent + 720 * (depth + 1) })
        first = false
      }
    }
  }
  return out
}

function tableBlock(node: JSONContent, ctx: Ctx): string {
  const rows = node.content ?? []
  if (!rows.length) return ''
  const cols = Math.max(1, ...rows.map((r) => (r.content ?? []).length))
  const w = Math.floor(TEXT_W / cols)
  const grid = Array.from({ length: cols }, () => `<w:gridCol w:w="${w}"/>`).join('')
  const trs = rows
    .map((r, ri) => {
      const cells = (r.content ?? []).map((cell) => {
        const header = cell.type === 'tableHeader' || (ri === 0 && rows.length > 1)
        const inner = (cell.content ?? [])
          .map((c) => {
            if (c.type === 'paragraph') return para(inlineRuns(c, ctx, header ? { b: true } : {}), { style: 'TableText' })
            return block(c, ctx, { quote: 0, indent: 0 })
          })
          .join('')
        const shade = header ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''
        return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${shade}</w:tcPr>${inner || para('', { style: 'TableText' })}</w:tc>`
      })
      // 行里单元格不够的补空格，Word 对列数不齐的表很敏感
      for (let k = cells.length; k < cols; k += 1) {
        cells.push(`<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${para('', { style: 'TableText' })}</w:tc>`)
      }
      return `<w:tr>${ri === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells.join('')}</w:tr>`
    })
    .join('')
  // 表后必须跟一个段落，否则相邻的表会被 Word 粘成一张
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${trs}</w:tbl>${para('', { style: 'TableText' })}`
}

function block(node: JSONContent, ctx: Ctx, o: BlockOpts): string {
  const quoteInd = o.quote ? 720 * o.quote : 0
  switch (node.type) {
    case 'paragraph': {
      const runs = inlineRuns(node, ctx)
      if (o.quote) return para(runs, { style: 'Quote', ind: quoteInd + o.indent })
      return para(runs, { ind: o.indent || undefined })
    }
    case 'heading': {
      const lv = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)))
      return para(inlineRuns(node, ctx), { style: `Heading${lv}` })
    }
    case 'blockquote':
      return blocks(node.content, ctx, { quote: o.quote + 1, indent: o.indent })
    case 'codeBlock': {
      const code = (node.content ?? []).map((c) => c.text ?? '').join('')
      return code
        .split(/\r?\n/)
        .map((line) => para(run(line.replace(/ /g, '\u00A0'), { code: false }), { style: 'CodeBlock', ind: o.indent || undefined }))
        .join('')
    }
    case 'mindmapBlock':
      // Word 里没有可编辑的导图：按缩进大纲输出（和 .md 里一样可读）
      return String(node.attrs?.source ?? '')
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => para(run(line.replace(/ /g, '\u00A0'), { code: false }), { style: 'CodeBlock', ind: o.indent || undefined }))
        .join('')
    case 'mathBlock':
      return String(node.attrs?.latex ?? '')
        .split(/\r?\n/)
        .map((line) => para(run(line), { style: 'CodeBlock' }))
        .join('')
    case 'horizontalRule':
      return para('', { extra: '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>' })
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return listBlock(node, ctx, o, 0)
    case 'table':
      return tableBlock(node, ctx)
    case 'image':
      return para(
        run(`[图片：${String(node.attrs?.alt ?? node.attrs?.title ?? '').trim() || '未命名'}]`, { i: true, color: '888888' }),
        { ind: o.indent || undefined },
      )
    case 'video':
      return para(run('[视频]', { i: true, color: '888888' }))
    case 'footnoteDef':
      return para(run(`[${String(node.attrs?.label ?? '')}] ${String(node.attrs?.text ?? '')}`, { color: '666666' }), { style: 'FootnoteText' })
    case 'frontmatter':
      return '' // YAML 元数据不进 Word 正文
    default: {
      // 不认识的块：有文字就当段落留下，宁可样式不对也别丢内容
      const t = inlineRuns(node, ctx)
      return t ? para(t) : blocks(node.content, ctx, o)
    }
  }
}

/* ------------------------------ 固定部件 ------------------------------ */

function styleXml(): string {
  const font = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/>'
  const heading = (n: number, sz: number, before: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>`
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles ${NS}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    `<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/>` +
    `<w:pPr><w:spacing w:before="0" w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>` +
    heading(1, 36, 360) +
    heading(2, 30, 280) +
    heading(3, 27, 240) +
    heading(4, 24, 200) +
    heading(5, 22, 200) +
    heading(6, 22, 200) +
    `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="BBBBBB"/></w:pBdr><w:ind w:left="720"/></w:pPr><w:rPr><w:color w:val="555555"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F4F4F4"/><w:spacing w:after="0" w:line="276" w:lineRule="auto"/><w:ind w:left="240" w:right="240"/></w:pPr>` +
    `<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="60"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40" w:line="276" w:lineRule="auto"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>` +
    `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>` +
    `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>` +
    `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:uiPriority w:val="39"/>` +
    `<w:tblPr><w:tblBorders>` +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join('') +
    `</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>` +
    `</w:styles>`
  )
}

function numberingXml(orderedNums: number[]): string {
  const lvls = (kind: 'bullet' | 'decimal') =>
    Array.from({ length: 9 }, (_, l) => {
      const text = kind === 'bullet' ? ['•', '◦', '▪'][l % 3] : `%${l + 1}.`
      return (
        `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${kind}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>` +
        `<w:pPr><w:ind w:left="${720 * (l + 1)}" w:hanging="360"/></w:pPr></w:lvl>`
      )
    }).join('')
  const nums =
    `<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>` +
    orderedNums
      .map(
        (id) =>
          `<w:num w:numId="${id}"><w:abstractNumId w:val="2"/>` +
          Array.from({ length: 9 }, (_, l) => `<w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="1"/></w:lvlOverride>`).join('') +
          `</w:num>`,
      )
      .join('')
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering ${NS}>` +
    `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvls('bullet')}</w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/>${lvls('decimal')}</w:abstractNum>` +
    nums +
    `</w:numbering>`
  )
}

/* ------------------------------ 入口 ------------------------------ */

/** 文档 JSON → .docx 的字节。title 作为 Word 的标题与首行（正文已有同名一级标题就不重复） */
export function docToDocx(doc: JSONContent, title: string): Uint8Array {
  const ctx: Ctx = { links: new Map(), orderedNums: [], nextNumId: 2 }
  const top = doc.content ?? []
  const headText = (n: JSONContent | undefined): string =>
    n ? (n.content ?? []).map((c) => c.text ?? '').join('').trim() : ''
  const dup = top[0]?.type === 'heading' && Number(top[0].attrs?.level ?? 1) === 1 && headText(top[0]) === title.trim()
  const body =
    (title.trim() && !dup ? para(run(title.trim()), { style: 'Title' }) : '') +
    blocks(top, ctx, { quote: 0, indent: 0 })

  const sect =
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`

  const linkRels = [...ctx.links.entries()]
    .map(([href, id]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(href)}" TargetMode="External"/>`)
    .join('')
  const docRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` +
    linkRels +
    `</Relationships>`

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
    `</Types>`
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
    `</Relationships>`
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  const core =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${esc(title)}</dc:title><dc:creator>Quill</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`

  const enc = new TextEncoder()
  const f = (name: string, text: string) => ({ name, data: enc.encode(text) })
  return makeZip([
    f('[Content_Types].xml', contentTypes),
    f('_rels/.rels', rootRels),
    f('word/document.xml', documentXml),
    f('word/_rels/document.xml.rels', docRels),
    f('word/styles.xml', styleXml()),
    f('word/numbering.xml', numberingXml(ctx.orderedNums)),
    f('docProps/core.xml', core),
  ])
}
