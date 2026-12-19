import assert from 'node:assert/strict'
import { buildStandaloneHtml } from './src/app/exportUtils.ts'
let n = 0, ok = (f) => { f(); n++ }
const plain = buildStandaloneHtml('a<b>&', '<p>正文</p>')
const ink = buildStandaloneHtml('a<b>&', '<p>正文</p>', 'ink')
// 素净版不变：默认参数 = plain，没有水墨的任何东西
ok(() => assert.equal(plain, buildStandaloneHtml('a<b>&', '<p>正文</p>', 'plain')))
ok(() => assert.ok(plain.includes('#faf8f5') && !plain.includes('ink-seal') && !plain.includes('#a8372b')))
// 标题要转义，两种外观都一样
ok(() => assert.ok(plain.includes('<title>a&lt;b&gt;&amp;</title>') && ink.includes('<title>a&lt;b&gt;&amp;</title>')))
// 水墨版：宣纸底 + 朱砂 + 宋体 + 深色媒体查询里的墨夜 + 文末小印，正文原样在
ok(() => assert.ok(ink.includes('#f1ece0') && ink.includes('#a8372b') && ink.includes('Songti SC')))
ok(() => assert.ok(/prefers-color-scheme: dark\) \{\s*:root \{ --paper: #121110/.test(ink)))
ok(() => assert.ok(ink.includes('<p>正文</p>') && ink.trimEnd().endsWith('</html>')))
ok(() => assert.ok(ink.indexOf('class="ink-seal"') > ink.indexOf('<p>正文</p>')))
// 远山是内联 SVG：引号 / # 都要转义对，否则 url() 会提前断掉
ok(() => assert.ok(!/url\("data:image\/svg\+xml;utf8,[^"]*#[0-9a-f]{3,6}/i.test(ink)))
console.log(`全部通过：${n} 项`)
