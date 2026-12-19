import assert from 'node:assert/strict'
import { COLOPHONS, pickColophon } from './src/core/colophons.ts'
let n = 0, ok = (f) => { f(); n++ }
ok(() => assert.ok(COLOPHONS.length >= 6))
ok(() => assert.ok(COLOPHONS.every((c) => c.text.trim() && c.by.trim() && c.text.length <= 20)))
ok(() => assert.equal(new Set(COLOPHONS.map((c) => c.text)).size, COLOPHONS.length)) // 不重复
ok(() => assert.equal(pickColophon(() => 0), COLOPHONS[0]))
ok(() => assert.equal(pickColophon(() => 0.9999999), COLOPHONS.at(-1))) // 随机数贴近 1 也不越界
ok(() => assert.equal(pickColophon(() => 1), COLOPHONS.at(-1))) // 就算有人传了 1
console.log(`全部通过：${n} 项`)
