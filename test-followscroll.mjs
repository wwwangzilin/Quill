// 打字机「跟随滚动」：自己做缓动，不依赖系统动画开关（node 原生跑 TS）
import { createFollowScroller } from './src/core/followScroll.ts'

let ok = 0
function check(name, cond, extra = '') {
  if (!cond) {
    console.error(`✗ ${name} ${extra}`)
    process.exit(1)
  }
  ok++
}

// 假的滚动容器 + 手动驱动的 rAF
function setup(allow = true) {
  const listeners = {}
  const el = {
    scrollTop: 0,
    scrollHeight: 5000,
    clientHeight: 500,
    addEventListener: (n, f) => (listeners[n] = f),
    removeEventListener: (n) => delete listeners[n],
  }
  let cbs = new Map()
  let id = 0
  let now = 0
  const env = {
    raf: (cb) => (cbs.set(++id, cb), id),
    caf: (i) => cbs.delete(i),
    allowMotion: () => allow,
  }
  const step = (ms = 16) => {
    now += ms
    const run = [...cbs]
    cbs = new Map()
    run.forEach(([, cb]) => cb(now))
  }
  const run = (frames, ms = 16) => { for (let i = 0; i < frames; i++) step(ms) }
  return { el, env, step, run, listeners, pending: () => cbs.size }
}

// 1. 允许动画：不是一步到位，而是逐帧靠近，最终精确停在目标
{
  const { el, env, step, run, pending } = setup(true)
  const s = createFollowScroller(el, env)
  s.by(300)
  check('允许动画时不会立刻跳', el.scrollTop === 0)
  step()
  check('一帧后在途中', el.scrollTop > 0 && el.scrollTop < 300, String(el.scrollTop))
  run(200)
  check('最终精确到位', el.scrollTop === 300, String(el.scrollTop))
  check('到位后不再占用 rAF', pending() === 0)
}

// 2. 不允许动画（性能模式 / 跟随系统且系统要求减少动效）：一步到位
{
  const { el, env, pending } = setup(false)
  const s = createFollowScroller(el, env)
  s.by(300)
  check('不允许动画时立刻到位', el.scrollTop === 300)
  check('且不排队动画', pending() === 0)
}

// 3. 连续快速输入：重复 by 只改目标，不叠加出多段动画，也不过冲
{
  const { el, env, step, run, pending } = setup(true)
  const s = createFollowScroller(el, env)
  let max = 0
  for (let i = 0; i < 20; i++) {
    // 模拟每敲一次回车，光标往下掉一行：delta = 新目标 - 当前位置
    const lineTarget = (i + 1) * 30
    s.by(lineTarget - el.scrollTop)
    check('始终只有一个动画在跑', pending() === 1)
    step()
    max = Math.max(max, el.scrollTop)
  }
  run(200)
  check('连续输入后停在最终目标', el.scrollTop === 600, String(el.scrollTop))
  check('全程没有过冲', max <= 600, String(max))
}

// 4. 越界夹取：不能滚出文档范围
{
  const { el, env, run } = setup(true)
  const s = createFollowScroller(el, env)
  s.by(99999)
  run(300)
  check('不超过最大滚动位置', el.scrollTop === el.scrollHeight - el.clientHeight, String(el.scrollTop))
  s.by(-99999)
  run(300)
  check('不低于 0', el.scrollTop === 0, String(el.scrollTop))
}

// 5. 用户自己滚轮：立刻让路，不再抢滚动条
{
  const { el, env, step, run, listeners, pending } = setup(true)
  const s = createFollowScroller(el, env)
  s.by(400)
  step()
  listeners.wheel()
  const at = el.scrollTop
  check('滚轮后动画被取消', pending() === 0)
  run(50)
  check('取消后位置不再被改', el.scrollTop === at)
}

// 6. dispose：停动画并摘掉监听
{
  const { el, env, step, listeners, pending } = setup(true)
  const s = createFollowScroller(el, env)
  s.by(400)
  step()
  s.dispose()
  check('dispose 停掉动画', pending() === 0)
  check('dispose 摘掉监听', !listeners.wheel && !listeners.touchstart && !listeners.pointerdown)
}

console.log(`followScroll: ${ok} 项通过`)
