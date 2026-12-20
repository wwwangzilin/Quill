// 多窗口：窗口 label → 身份。主窗口 / 便签 / 磁贴 / 完整编辑窗口（doc-<hex>-<时间戳>）要分得清，
// 而且中文文档名、带短横线的文档名都能原样还原。
import assert from 'node:assert/strict'

let n = 0
const hex = (s) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('')

async function roleFor(label) {
  globalThis.window = {
    __TAURI_INTERNALS__: { metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label } } },
    location: { search: '', hash: '' },
  }
  const mod = await import('./src/core/windows.ts')
  return mod.windowRole()
}
const t = async (name, fn) => { await fn(); n += 1 }

await t('主窗口', async () => {
  assert.deepEqual(await roleFor('main'), { kind: 'main' })
})
await t('便签与磁贴不受影响', async () => {
  assert.deepEqual(await roleFor('quicknote'), { kind: 'quicknote' })
  assert.deepEqual(await roleFor('sticky-' + hex('a.md')), { kind: 'sticky', doc: 'a.md' })
})
await t('文档窗口：中文名 / 带短横线 / 同一篇开两次（时间戳不同）', async () => {
  for (const doc of ['第一章-重逢.md', 'my-notes-2026.md', 'a.md']) {
    assert.deepEqual(await roleFor(`doc-${hex(doc)}-19a2c3d4e5f`), { kind: 'doc', doc })
    assert.deepEqual(await roleFor(`doc-${hex(doc)}-1`), { kind: 'doc', doc })
  }
})
await t('label 坏了就当主窗口，不白屏', async () => {
  assert.deepEqual(await roleFor('doc-zz-1'), { kind: 'main' })
  assert.deepEqual(await roleFor('doc--1'), { kind: 'main' })
})
console.log(`test-docwindow: ${n} passed`)
