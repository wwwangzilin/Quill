// 阅读器键位：键串、默认/竖排翻转、改绑与冲突、保留键
import {
  keyId, isReserved, effectiveKeys, resolveKey, addKey, removeKey, resetAction, keyLabel, DEFAULT_KEYS,
} from './src/core/readKeys.ts'

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}

eq('字母小写', keyId({ key: 'F' }), 'f')
eq('空格', keyId({ key: ' ' }), 'Space')
eq('命名键带 shift', keyId({ key: 'ArrowRight', shiftKey: true }), 'Shift+ArrowRight')
eq('字符键 shift 忽略', keyId({ key: '{', shiftKey: true }), '{')
eq('ctrl+字母', keyId({ key: 'j', ctrlKey: true }), 'Ctrl+j')
eq('meta 等价 ctrl', keyId({ key: 'j', metaKey: true }), 'Ctrl+j')
eq('纯修饰键', keyId({ key: 'Shift', shiftKey: true }), null)
eq('保留 Esc', isReserved('Escape'), true)
eq('保留 Ctrl+f', isReserved('Ctrl+f'), true)
eq('j 不保留', isReserved('j'), false)

eq('默认横排', effectiveKeys({}, 'next', false), DEFAULT_KEYS.next)
eq('默认竖排翻转', effectiveKeys({}, 'next', true), ['ArrowLeft', 'PageDown', 'Space'])
eq('竖排 prev 翻转', effectiveKeys({}, 'prev', true), ['ArrowRight', 'PageUp'])
eq('自定义不翻转', effectiveKeys({ next: ['ArrowRight'] }, 'next', true), ['ArrowRight'])
eq('resolve 默认', resolveKey({}, 'PageDown', false), 'next')
eq('resolve 竖排←=下一页', resolveKey({}, 'ArrowLeft', true), 'next')
eq('resolve 未绑', resolveKey({}, 'x', false), null)

let r = addKey({}, 'next', 'j', false)
eq('加 j', r.cfg.next, ['ArrowRight', 'PageDown', 'Space', 'j'])
eq('加 j 无冲突', r.stolenFrom, null)
eq('j → next', resolveKey(r.cfg, 'j', false), 'next')
eq('其它动作不受影响', resolveKey(r.cfg, 'PageUp', false), 'prev')

r = addKey({}, 'prev', 'PageDown', false)
eq('抢键：来源', r.stolenFrom, 'next')
eq('抢键：next 失去', r.cfg.next, ['ArrowRight', 'Space'])
eq('抢键：prev 得到', resolveKey(r.cfg, 'PageDown', false), 'prev')

eq('保留键不绑', addKey({}, 'next', 'Escape', false).cfg, {})
let c = removeKey({}, 'immersive', 'f', false)
eq('移除后不再触发', resolveKey(c, 'f', false), null)
eq('可以绑成空', c.immersive, [])
c = resetAction(c, 'immersive')
eq('重置恢复', resolveKey(c, 'f', false), 'immersive')

eq('label 方向键', keyLabel('ArrowLeft'), '←')
eq('label 组合', keyLabel('Ctrl+j'), 'Ctrl+J')
eq('label 空格', keyLabel('Space'), '空格')

console.log(`test-readkeys: ${ok} 项断言通过`)
