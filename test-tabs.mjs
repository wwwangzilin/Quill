// 标签栏纯逻辑：排序 / 拖动 / 循环切换 / 关闭后的落点 / 本地持久化
import {
  cycleTarget, fallbackAfterClose, orderTabs, previousDoc, readList, reorderTabs, writeList,
} from './src/core/tabs.ts'
import assert from 'node:assert/strict'

let n = 0
const t = (name, fn) => { fn(); n += 1 }

t('固定的排前面，其余保持原序；不在标签里的固定项忽略', () => {
  assert.deepEqual(orderTabs(['a', 'b', 'c', 'd'], ['c', 'x', 'a']), ['c', 'a', 'b', 'd'])
  assert.deepEqual(orderTabs([], ['a']), [])
})

t('拖动：越界 / 原地不动返回 null', () => {
  const o = ['a', 'b', 'c']
  assert.equal(reorderTabs(o, [], -1, 1), null)
  assert.equal(reorderTabs(o, [], 0, 3), null)
  assert.equal(reorderTabs(o, [], 1, 1), null)
})

t('拖动：普通标签往后 / 往前挪', () => {
  assert.deepEqual(reorderTabs(['a', 'b', 'c', 'd'], [], 0, 2), ['b', 'c', 'a', 'd'])
  assert.deepEqual(reorderTabs(['a', 'b', 'c', 'd'], [], 3, 1), ['a', 'd', 'b', 'c'])
})

t('拖动：固定组始终在最前，组内保持拖后的相对顺序', () => {
  // 已排好的 [p1, p2, a, b]，把 a 拖到最前 → 仍是固定在前，a 在非固定里排第一
  assert.deepEqual(reorderTabs(['p1', 'p2', 'a', 'b'], ['p1', 'p2'], 2, 0), ['p1', 'p2', 'a', 'b'])
  // 把固定的 p2 拖到 p1 前面 → 固定组内 p2 在前
  assert.deepEqual(reorderTabs(['p1', 'p2', 'a', 'b'], ['p1', 'p2'], 1, 0), ['p2', 'p1', 'a', 'b'])
  // 把非固定的 b 拖到最前 → 仍在固定组后面，且在 a 前
  assert.deepEqual(reorderTabs(['p1', 'a', 'b'], ['p1'], 2, 0), ['p1', 'b', 'a'])
})

t('关闭后落点：优先 MRU，没有就取最后一个', () => {
  assert.equal(fallbackAfterClose(['x', 'c', 'a'], ['a', 'b', 'c']), 'c')
  assert.equal(fallbackAfterClose(['x'], ['a', 'b']), 'b')
  assert.equal(fallbackAfterClose([], []), undefined)
})

t('循环切换：首尾相接；少于两个标签不动；当前不在列表里从 0 算起', () => {
  const o = ['a', 'b', 'c']
  assert.equal(cycleTarget(o, 'c', 1), 'a')
  assert.equal(cycleTarget(o, 'a', -1), 'c')
  assert.equal(cycleTarget(o, 'b', 1), 'c')
  assert.equal(cycleTarget(['a'], 'a', 1), undefined)
  assert.equal(cycleTarget(o, 'zzz', 1), 'b')
})

t('上一个文档：跳过当前和已不存在的', () => {
  assert.equal(previousDoc(['cur', 'gone', 'b', 'c'], ['cur', 'b', 'c'], 'cur'), 'b')
  assert.equal(previousDoc(['cur'], ['cur'], 'cur'), undefined)
  assert.equal(previousDoc(['a'], ['a'], undefined), 'a')
})

t('本地持久化：存取往返；坏数据和非字符串项当没有；存储不可用不抛错', () => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => void store.set(k, v),
  }
  writeList('k', ['a', 'b'])
  assert.deepEqual(readList('k'), ['a', 'b'])
  store.set('k', '{not json')
  assert.deepEqual(readList('k'), [])
  store.set('k', JSON.stringify(['a', 1, null, 'b']))
  assert.deepEqual(readList('k'), ['a', 'b'])
  store.set('k', JSON.stringify({ a: 1 }))
  assert.deepEqual(readList('k'), [])
  globalThis.localStorage = { getItem() { throw new Error('denied') }, setItem() { throw new Error('full') } }
  assert.deepEqual(readList('k'), [])
  writeList('k', ['a'])
})

console.log(`test-tabs: ${n} 组断言通过`)
