// 自定义快捷键：改键 / 冲突检测 / 录入规则 / 持久化与坏数据兜底
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
}
const S = await import('./src/core/shortcuts.ts')

let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const ev = (key, o = {}) => ({ key, ctrlKey: !!o.ctrl, metaKey: !!o.meta, shiftKey: !!o.shift, altKey: !!o.alt })

/* 默认值 */
eq('默认提示', S.hintOf('save'), 'Ctrl+S')
eq('默认匹配', S.matches(ev('s', { ctrl: true }), 'save'), true)

/* 改键：提示与匹配同时变，旧键位失效 */
S.setBinding('save', { key: 'k', ctrl: true, shift: true })
eq('改键后提示', S.hintOf('save'), 'Ctrl+Shift+K')
eq('新键位匹配（大写 K 也认）', S.matches(ev('K', { ctrl: true, shift: true }), 'save'), true)
eq('旧键位不再匹配', S.matches(ev('s', { ctrl: true }), 'save'), false)
eq('shift 必须精确：Ctrl+K 不算', S.matches(ev('k', { ctrl: true }), 'save'), false)
eq('macOS 的 meta 与 ctrl 等价', S.matches(ev('k', { meta: true, shift: true }), 'save'), true)
eq('isRebound / hasOverrides', [S.isRebound('save'), S.isRebound('newDoc'), S.hasOverrides()], [true, false, true])
eq('持久化内容只存键位', JSON.parse(store.get('quill-shortcuts')), { save: { key: 'k', ctrl: true, shift: true, alt: false } })

/* 冲突 */
eq('和另一条默认键位冲突', S.conflictOf({ key: 'n', ctrl: true }, 'daily'), '新建文档')
eq('和自己原来的键位不算冲突', S.conflictOf({ key: 'k', ctrl: true, shift: true }, 'save'), null)
eq('被改走的旧键位空出来了', S.conflictOf({ key: 's', ctrl: true }, 'newDoc'), null)
eq('不在清单里的编辑器内置键（Ctrl+B）也不让占', S.conflictOf({ key: 'b', ctrl: true }, 'save'), '编辑器内置快捷键')
eq('不能占快捷便签（Ctrl+Space）', S.conflictOf({ key: ' ', ctrl: true }, 'save'), '快捷便签')
eq('没冲突', S.conflictOf({ key: 'j', ctrl: true, alt: true }, 'save'), null)

/* 只开放分发器管的那批 */
S.setBinding('palette', { key: 'q', ctrl: true })
eq('命令面板不开放改键，写入被忽略', S.hintOf('palette'), 'Ctrl+P')

/* 录入规则 */
eq('光秃秃的字母不能当快捷键', S.defFromEvent(ev('a')), null)
eq('单按修饰键不算', [S.defFromEvent(ev('Control', { ctrl: true })), S.defFromEvent(ev('Shift', { shift: true }))], [null, null])
eq('Ctrl+字母', S.defFromEvent(ev('K', { ctrl: true })), { key: 'k', ctrl: true, shift: false, alt: false })
eq('Alt+字母', S.defFromEvent(ev('j', { alt: true })), { key: 'j', ctrl: false, shift: false, alt: true })
eq('F 键不带修饰也行', S.defFromEvent(ev('F7')), { key: 'f7', ctrl: false, shift: false, alt: false })
eq('⌘ 记成 ctrl', S.defFromEvent(ev('k', { meta: true }))?.ctrl, true)

/* 恢复 */
S.setBinding('save', null)
eq('单条恢复默认', S.hintOf('save'), 'Ctrl+S')
S.setBinding('newDoc', { key: 'm', ctrl: true })
S.setBinding('daily', { key: 'l', ctrl: true })
S.resetBindings()
eq('全部恢复后存储清空', [S.hasOverrides(), store.has('quill-shortcuts'), S.hintOf('newDoc'), S.hintOf('daily')], [false, false, 'Ctrl+N', 'Ctrl+D'])

/* 持久化与坏数据：用全新的模块实例模拟「重启后读回」 */
store.set('quill-shortcuts', JSON.stringify({
  save: { key: 'K', ctrl: true },
  palette: { key: 'q', ctrl: true },          // 不开放的 id，丢掉
  newDoc: { key: '', ctrl: true },            // 空键，丢掉
  daily: { key: 'l', ctrl: 'yes' },           // 类型不对，丢掉
}))
const R = await import('./src/core/shortcuts.ts?reload1')
eq('重启后读回合法覆盖，其余丢掉', [R.hintOf('save'), R.hintOf('palette'), R.hintOf('newDoc'), R.hintOf('daily')], ['Ctrl+K', 'Ctrl+P', 'Ctrl+N', 'Ctrl+D'])
store.set('quill-shortcuts', '{坏掉的 json')
const B = await import('./src/core/shortcuts.ts?reload2')
eq('存储损坏时回默认，不崩', [B.hintOf('save'), B.hasOverrides()], ['Ctrl+S', false])

console.log(`test-shortcuts: ${ok} 项断言通过`)
