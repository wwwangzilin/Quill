import assert from 'node:assert/strict'
import { cleanName, setMilestone, pruneMilestones, MAX_NAME, MAX_PER_FILE } from './src/core/milestones.ts'
let n = 0
const eq = (a, b) => { assert.deepEqual(a, b); n++ }
eq(cleanName('  初稿   完成 \n'), '初稿 完成')
eq(cleanName('x'.repeat(50)).length, MAX_NAME)
let m = setMilestone({}, 'a1', '初稿')
eq(m, { a1: '初稿' })
eq(setMilestone(m, 'a1', '  '), {})
eq(setMilestone(m, 'a1', '终稿'), { a1: '终稿' })
let big = {}
for (let i = 0; i < MAX_PER_FILE + 5; i++) big = setMilestone(big, 'h' + i, 'n')
eq(Object.keys(big).length, MAX_PER_FILE)
assert.ok(!('h0' in big) && 'h104' in big); n++
eq(pruneMilestones({ a: 'x', b: 'y' }, ['b']), { b: 'y' })
console.log(`test-milestones: ${n} 项断言通过`)
