/**
 * 水墨画的小素材：远山、竹影。都是内联 SVG（data URI），不带任何外部文件。
 *
 * 为什么放在 core：编辑器背景（core/editorBg.ts）、导出页面（app/exportInkStyle.ts）都要用，
 * 而且是纯函数，node 下能测。样式表（styles/45-theme-ink.css）没法 import，那边另存了一份同值的，
 * 改远山的形状时记得两边一起改。
 *
 * 山脊是手画的三层曲线，叠一层模糊滤镜糊成「洇开」的墨色；浓度压得很低（日间 7~10%、夜间 3~6%），
 * 只给底色一点远近的层次，不影响阅读。
 */

export type InkTone = 'day' | 'night'

/** 墨色（日间用焦墨，夜间用月白）；# 在 data URI 里要写成 %23 */
const INK: Record<InkTone, string> = { day: '%232b2a28', night: '%23e8dfc8' }
const HILL_ALPHA: Record<InkTone, [string, string, string]> = {
  day: ['0.07', '0.085', '0.1'],
  night: ['0.035', '0.05', '0.065'],
}

const svgUrl = (svg: string): string => `url("data:image/svg+xml;utf8,${svg}")`

/** 远山：铺满宽度的三层山脊，贴着容器底部用（background-position: bottom） */
export function inkHills(tone: InkTone): string {
  const f = INK[tone]
  const a = HILL_ALPHA[tone]
  return svgUrl(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 320' preserveAspectRatio='none'>` +
      `<defs><filter id='b' x='-5%25' y='-5%25' width='110%25' height='110%25'><feGaussianBlur stdDeviation='5'/></filter></defs>` +
      `<g filter='url(%23b)'>` +
      `<path d='M0 236 C90 190 150 150 230 170 C300 188 340 120 430 112 C520 104 560 170 650 176 C740 182 790 118 880 126 C970 134 1040 190 1120 178 C1160 172 1185 164 1200 160 L1200 320 L0 320Z' fill='${f}' fill-opacity='${a[0]}'/>` +
      `<path d='M0 270 C110 236 180 214 270 232 C360 250 420 196 520 200 C620 204 680 252 780 248 C880 244 940 200 1040 212 C1110 220 1160 238 1200 232 L1200 320 L0 320Z' fill='${f}' fill-opacity='${a[1]}'/>` +
      `<path d='M0 300 C140 282 240 270 360 282 C480 294 560 270 690 276 C820 282 900 298 1020 290 C1100 285 1160 280 1200 284 L1200 320 L0 320Z' fill='${f}' fill-opacity='${a[2]}'/>` +
      `</g></svg>`,
  )
}

/**
 * 竹影：右侧两竿竹子（一粗一细），竹节上长出疏疏的叶子，像窗外的竹影投在纸上。
 * 用的时候靠右、顶到底：`<url> right top / auto 100% no-repeat`。
 */
export function inkBamboo(tone: InkTone): string {
  const f = INK[tone]
  const alpha = tone === 'day' ? 0.075 : 0.05
  // 竹节：[竿的 x 中心, 竿宽, y]
  const nodes: [number, number, number][] = [
    [322, 20, 110], [322, 20, 260], [322, 20, 410], [322, 20, 560],
    [384, 12, 180], [384, 12, 340], [384, 12, 500],
  ]
  // 叶子：[根部 x, 根部 y, 旋转角]，向左下 / 右下垂出，长短交错
  const leaves: [number, number, number][] = [
    [322, 110, 200], [322, 110, 150], [322, 260, 205], [322, 260, 160], [322, 260, 18],
    [322, 410, 195], [322, 410, 145], [322, 560, 202],
    [384, 180, 200], [384, 180, 160], [384, 340, 198], [384, 340, 22], [384, 500, 205],
  ]
  const stalk = (x: number, w: number): string =>
    `<path d='M${x - w / 2} -10 L${x + w / 2} -10 L${x + w / 2 - 1} 650 L${x - w / 2 + 1} 650Z'/>`
  return svgUrl(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 420 640'>` +
      `<defs><filter id='b' x='-10%25' y='-10%25' width='120%25' height='120%25'><feGaussianBlur stdDeviation='1.3'/></filter>` +
      `<path id='l' d='M0 0 C16 -7 44 -9 74 -1 C46 6 20 8 0 0Z'/></defs>` +
      `<g filter='url(%23b)' fill='${f}' fill-opacity='${alpha}'>` +
      stalk(322, 20) +
      stalk(384, 12) +
      nodes.map(([x, w, y]) => `<rect x='${x - w / 2 - 3}' y='${y}' width='${w + 6}' height='6' rx='3'/>`).join('') +
      leaves.map(([x, y, r]) => `<use href='%23l' transform='translate(${x} ${y}) rotate(${r})'/>`).join('') +
      `</g></svg>`,
  )
}
