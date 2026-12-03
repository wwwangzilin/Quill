import assert from 'node:assert/strict'
import { cleanBg, resolveBg, bgTone, DEFAULT_BG, gradientCss, luminance, PAPERS, FLOWS, GRADS } from './src/core/editorBg.ts'

const cases = []
const t = (name, ok) => cases.push([name, ok])

t('默认配置：跟随主题、无色调', bgTone(DEFAULT_BG) === null)
t('洗配置：垃圾输入回到默认', JSON.stringify(cleanBg(null)) === JSON.stringify(DEFAULT_BG) && cleanBg('x').kind === 'none')
t('洗配置：非法颜色被丢掉', cleanBg({ solid: 'red', grad: { a: '#12', b: '#abcdef' } }).solid === DEFAULT_BG.solid && cleanBg({ grad: { a: '#12', b: '#abcdef' } }).grad.a === DEFAULT_BG.grad.a)
t('洗配置：数值夹在范围内', cleanBg({ panel: 999, image: { blur: -5, dim: 9 }, flow: { seconds: 1 } }).panel === 90 && cleanBg({ image: { blur: -5, dim: 9 } }).image.blur === 0 && cleanBg({ image: { dim: 9 } }).image.dim === 0.8 && cleanBg({ flow: { seconds: 1 } }).flow.seconds === 10)
t('洗配置：未知纸张 / 调色板回退', cleanBg({ paper: 'nope' }).paper === DEFAULT_BG.paper && cleanBg({ flow: { palette: 'nope' } }).flow.palette === DEFAULT_BG.flow.palette)
t('亮度：白 > 黑', luminance('#ffffff') > 0.99 && luminance('#000000') === 0)
t('明暗：白底偏亮、墨黑偏暗', bgTone({ ...DEFAULT_BG, kind: 'solid', solid: '#ffffff' }) === 'light' && bgTone({ ...DEFAULT_BG, kind: 'solid', solid: '#0d0f12' }) === 'dark')
t('明暗：深色纸张 / 浅色纸张', bgTone({ ...DEFAULT_BG, kind: 'paper', paper: 'blackboard' }) === 'dark' && bgTone({ ...DEFAULT_BG, kind: 'paper', paper: 'grid' }) === 'light')
t('明暗：图片按压暗后判断', bgTone({ ...DEFAULT_BG, kind: 'image', image: { ...DEFAULT_BG.image, lum: 0.8, dim: 0 } }) === 'light' && bgTone({ ...DEFAULT_BG, kind: 'image', image: { ...DEFAULT_BG.image, lum: 0.8, dim: 0.6 } }) === 'dark')
t('明暗：手动选深色字 = 按浅底处理', bgTone({ ...DEFAULT_BG, kind: 'solid', solid: '#000000', text: 'dark' }) === 'light' && bgTone({ ...DEFAULT_BG, kind: 'solid', solid: '#ffffff', text: 'light' }) === 'dark')
t('渐变 css：线性 / 径向 / 三色', gradientCss({ a: '#111111', b: '#222222', c: null, angle: 90, radial: false }) === 'linear-gradient(90deg, #111111, #222222)' && gradientCss({ a: '#111111', b: '#222222', c: '#333333', angle: 0, radial: true }).startsWith('radial-gradient(') && gradientCss({ a: '#111111', b: '#222222', c: '#333333', angle: 0, radial: true }).includes('#333333'))
t('预设：id 不重复、颜色都合法', [PAPERS, FLOWS, GRADS].every((l) => new Set(l.map((x) => x.id)).size === l.length) && GRADS.every((g) => /^#[0-9a-f]{6}$/i.test(g.a) && /^#[0-9a-f]{6}$/i.test(g.b)) && FLOWS.every((f) => f.colors.every((c) => /^#[0-9a-f]{6}$/i.test(c))))
t('预设：每个渐变都能得到明暗', GRADS.every((g) => ['light', 'dark'].includes(bgTone({ ...DEFAULT_BG, kind: 'gradient', grad: { a: g.a, b: g.b, c: g.c, angle: g.angle, radial: false } }))))

let bad = 0
for (const [n, ok] of cases) if (!ok) { console.error('FAIL', n); bad++ }
assert.equal(bad, 0)

t('阅读器配置：允许「同编辑器」，编辑器那份不许', cleanBg({ kind: 'follow' }, 'reader').kind === 'follow' && cleanBg({ kind: 'follow' }).kind === 'none')
{
  const ed = cleanBg({ kind: 'solid' }), rd = cleanBg({ kind: 'follow' }, 'reader'), own = cleanBg({ kind: 'image' }, 'reader')
  t('阅读器取用：同编辑器用编辑器的配置和图片槽', resolveBg(rd, ed).cfg === ed && resolveBg(rd, ed).slot === 'editor')
  t('阅读器取用：自己的背景用自己的槽', resolveBg(own, ed).cfg === own && resolveBg(own, ed).slot === 'reader')
  t('同编辑器的明暗交给解析后的配置', bgTone(rd) === null)
}
console.log(`test-editorbg: ${cases.length} 项断言通过`)
