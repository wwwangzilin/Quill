import assert from 'node:assert/strict'
import { inkHills, inkBamboo } from './src/core/inkArt.ts'
let n = 0, ok = (f) => { f(); n++ }
for (const [name, fn] of [['hills', inkHills], ['bamboo', inkBamboo]]) {
  for (const tone of ['day', 'night']) {
    const u = fn(tone)
    // data URI 里不能有裸的 #（会被当成 URL 片段截断）、不能有会提前结束 url("…") 的双引号
    ok(() => assert.ok(u.startsWith('url("data:image/svg+xml;utf8,<svg') && u.endsWith('</svg>")'), `${name}/${tone} 外壳`))
    ok(() => assert.ok(!/#/.test(u.slice('url("data:image/svg+xml;utf8,'.length)), `${name}/${tone} 裸 #`))
    ok(() => assert.equal((u.match(/"/g) ?? []).length, 2, `${name}/${tone} 引号`))
    ok(() => assert.equal((u.match(/<(path|rect|use|filter|g|defs)\b/g) ?? []).length > 0, true))
  }
}
ok(() => assert.notEqual(inkHills('day'), inkHills('night')))
console.log(`全部通过：${n} 项`)
