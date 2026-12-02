import { createRoot } from 'react-dom/client'
import App from './App'
import LiquidGlassDefs from './ui/LiquidGlassDefs'
import QuickNote from './windows/QuickNote'
import Sticky from './windows/Sticky'
import { applyAppearance } from './core/fonts'
import { initMotion } from './core/motion'
import { initLiquid } from './core/liquidGlass'
import { initPerf } from './core/perf'
import { loadCustomFonts } from './core/customFonts'
import { initSpotlight } from './core/spotlight'
import { initTheme } from './core/theme'
import { windowRole } from './core/windows'
import './style.css'

// 这个窗口是什么身份、走到哪一步了 —— 出问题时在调试器里一眼能看出来
const boot: string[] = []
;(window as unknown as Record<string, unknown>).__quillBoot = boot
window.addEventListener('error', (e) => boot.push('ERROR ' + (e.message || String(e.error))))
window.addEventListener('unhandledrejection', (e) => boot.push('REJECT ' + String(e.reason)))

boot.push('boot ' + location.href)
// 三种窗口都要先穿上主题。主窗口自己还会管切换，但便签与磁贴没有那段代码，
// 漏掉这一步它们就跟着系统偏好走，和主窗口手动选的主题对不上。
initTheme()
// 动效同理：默认不跟随系统的「减少动效」，这一步决定要不要让系统设置生效
initMotion()
// 性能开关（模糊 / 质感 / 动效）：同样要在渲染前贴到 <html> 上
initPerf()
// 液态玻璃（默认关）：同样要在渲染前决定贴不贴 class
initLiquid()
// 卡片悬停的鼠标跟随柔光（只写 --mx/--my 两个变量）
initSpotlight()
applyAppearance()
// 导入过的字体要在渲染前后台读回来注册，选中它的文档才不会闪一下默认字体
void loadCustomFonts()

// 同一份前端产物，靠窗口 label 分成三种窗口：
//   主窗口 / quicknote（快捷便签）/ sticky-<文档名十六进制>（桌面磁贴）
// 不用 StrictMode：它会双次挂载，Tiptap 编辑器实例在双挂载下行为容易出怪
//
// 子窗口挂载成功后会调 markWindowReady 报到；
// 要是 10 秒还没报到，Rust 侧的看门狗会直接把窗口关掉，不留白板。
const root = createRoot(document.getElementById('root')!)
const role = windowRole()
boot.push('role ' + JSON.stringify(role))

try {
  // 滤镜库每种窗口都挂一份：class 是全局的，少了它 backdrop-filter 会整条失效
  if (role.kind === 'quicknote') {
    root.render(
      <>
        <LiquidGlassDefs />
        <QuickNote />
      </>,
    )
  } else if (role.kind === 'sticky') {
    root.render(
      <>
        <LiquidGlassDefs />
        <Sticky doc={role.doc} />
      </>,
    )
  } else {
    root.render(
      <>
        <LiquidGlassDefs />
        <App />
      </>,
    )
  }
  boot.push('rendered')
} catch (err) {
  boot.push('RENDER FAIL ' + String(err))
}
