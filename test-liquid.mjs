// 液态玻璃的开关逻辑：支持判断、减少透明度、色散只依附主开关、持久化
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
}
const classes = new Set()
globalThis.document = { documentElement: { classList: { toggle: (c, on) => void (on ? classes.add(c) : classes.delete(c)) } } }
let reduced = false
globalThis.window = { matchMedia: () => ({ matches: reduced }), dispatchEvent: () => true }
const setUA = (ua) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua }, configurable: true })
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0'
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0'

const L = await import('./src/core/liquidGlass.ts')
let ok = 0
function eq(name, got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`✗ ${name}\n  期望: ${JSON.stringify(want)}\n  实际: ${JSON.stringify(got)}`)
    process.exit(1)
  }
  ok++
}
const state = () => [classes.has('liquid-glass'), classes.has('liquid-ca')]

eq('默认全关', [L.readLiquid(), L.readLiquidCa(), ...state()], [false, false, false, false])

setUA(CHROME)
eq('支持判断：Chromium / WebView2（Edg）', L.liquidSupported(), true)
setUA(SAFARI)
eq('Safari 不支持', L.liquidSupported(), false)
setUA(FIREFOX)
eq('Firefox 不支持', L.liquidSupported(), false)

/* 不支持的环境：用户开了也不贴 class（否则玻璃既不模糊也不折射，字压在背景上读不了） */
setUA(SAFARI)
L.applyLiquid(true)
eq('Safari 上开了也不生效，但选择被记住', [L.readLiquid(), ...state()], [true, false, false])
L.applyLiquid(false)

/* 支持的环境 */
setUA(CHROME)
L.applyLiquid(true)
eq('Chromium 上开 → 生效，色散没开', state(), [true, false])
L.applyLiquidCa(true)
eq('再开色散 → 两个 class 都在', state(), [true, true])
L.applyLiquid(false)
eq('关主开关 → 色散跟着失效（但它自己的选择还记着）', [...state(), L.readLiquidCa()], [false, false, true])
L.applyLiquid(true)
eq('主开关再开 → 色散按记住的选择恢复', state(), [true, true])
L.applyLiquidCa(false)
eq('只关色散', state(), [true, false])

/* 系统要求减少透明效果 */
reduced = true
L.applyLiquid(true)
eq('系统开了「减少透明度」→ 不生效', state(), [false, false])
reduced = false

/* 重启后按存储恢复 */
L.applyLiquid(true)
L.applyLiquidCa(true)
classes.clear()
L.initLiquid()
eq('initLiquid 按存储的选择恢复', state(), [true, true])
store.clear()
classes.clear()
L.initLiquid()
eq('存储清空 → 回默认', state(), [false, false])

console.log(`test-liquid: ${ok} 项断言通过`)
