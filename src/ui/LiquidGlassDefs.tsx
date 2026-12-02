import { Fragment } from 'react'

/**
 * 液态玻璃用的 SVG 滤镜库（整个应用只挂一份，肉眼不可见）。
 *
 * 原理：`backdrop-filter: url(#滤镜)` 让浏览器把「玻璃背后的画面」交给这里的滤镜。
 * 滤镜用一张**位移图**告诉 feDisplacementMap 每个像素该去哪儿取色：
 *   · 位移图的 R 通道管横向、G 通道管纵向，128 = 不动
 *   · 中间一大片是 128（背后的画面原样透过），只有靠边的一圈（bezel）逐渐偏到 255 / 0，
 *     于是玻璃边缘的画面被「从里面拽出来」，看上去像一块有厚度的凸透镜
 *   · 取色一律朝**内**取，不会去采样玻璃盒子以外没有内容的地方
 *
 * 位移图是两张单通道渐变（横一张、竖一张），用 feComposite 加成一张，
 * 全程只用滤镜原语，不依赖 mix-blend-mode，各处行为一致。
 *
 * 位移图是拉伸到元素盒子上的，所以「边缘一圈有多宽」是盒子的**比例**。
 * 条形、小胶囊、卡片的长宽比差得远，共用一张图会让窄边的一圈厚得离谱，
 * 因此按形状分了三档：bar（又长又扁）/ pill（小胶囊）/ card（接近方形）。
 */

/** 单通道渐变 → data URI。bezel 是边缘一圈占整边的比例 */
function channelMap(axis: 'x' | 'y', bezel: number): string {
  const c = (v: number) => (axis === 'x' ? `rgb(${v},0,0)` : `rgb(0,${v},0)`)
  const [x2, y2] = axis === 'x' ? ['1', '0'] : ['0', '1']
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" preserveAspectRatio="none">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="${x2}" y2="${y2}">` +
    `<stop offset="0" stop-color="${c(255)}"/>` +
    `<stop offset="${bezel}" stop-color="${c(128)}"/>` +
    `<stop offset="${1 - bezel}" stop-color="${c(128)}"/>` +
    `<stop offset="1" stop-color="${c(0)}"/>` +
    `</linearGradient></defs><rect width="100" height="100" fill="url(#g)"/></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

interface Shape {
  id: string
  /** 横向 / 纵向边缘一圈的比例 */
  bx: number
  by: number
  /** 位移强度，单位 px（边缘最大偏移 = scale / 2） */
  scale: number
}

const SHAPES: Shape[] = [
  { id: 'ql-bar', bx: 0.02, by: 0.38, scale: 22 },
  { id: 'ql-pill', bx: 0.14, by: 0.34, scale: 20 },
  { id: 'ql-card', bx: 0.07, by: 0.07, scale: 26 },
]

/**
 * 色散（chromatic aberration）：红、绿、蓝三个通道各自用略不同的位移强度，
 * 玻璃边缘就会出现细细的彩边，像真玻璃折射白光那样。做法是把背后画面分别
 * 位移三次、每次只留一个通道，再加回一张图。代价是位移计算变成三倍，
 * 所以单独做成可选的一档（-ca 后缀的滤镜，设置里手动开）。
 */
const CA_SPREAD = [1, 0.92, 0.84] as const
const KEEP = [
  '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', // 只留红
  '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', // 只留绿
  '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', // 只留蓝
] as const

function Filter({ shape, ca }: { shape: Shape; ca: boolean }) {
  const id = ca ? `${shape.id}-ca` : shape.id
  return (
    <filter id={id} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
      <feImage href={channelMap('x', shape.bx)} preserveAspectRatio="none" result="mx" />
      <feImage href={channelMap('y', shape.by)} preserveAspectRatio="none" result="my" />
      <feComposite in="mx" in2="my" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="map" />
      {ca ? (
        <>
          {CA_SPREAD.map((k, i) => (
            // Fragment 不产生 DOM：滤镜原语必须是 <filter> 的直接子元素，包一层 <g> 会被整个忽略
            <Fragment key={i}>
              <feDisplacementMap
                in="SourceGraphic"
                in2="map"
                scale={shape.scale * k}
                xChannelSelector="R"
                yChannelSelector="G"
                result={`d${i}`}
              />
              <feColorMatrix in={`d${i}`} type="matrix" values={KEEP[i]} result={`c${i}`} />
            </Fragment>
          ))}
          <feComposite in="c0" in2="c1" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="c01" />
          <feComposite in="c01" in2="c2" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" />
        </>
      ) : (
        <feDisplacementMap
          in="SourceGraphic"
          in2="map"
          scale={shape.scale}
          xChannelSelector="R"
          yChannelSelector="G"
        />
      )}
    </filter>
  )
}

export default function LiquidGlassDefs() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="0"
      height="0"
      style={{ position: 'absolute', pointerEvents: 'none' }}
    >
      <defs>
        {SHAPES.map((s) => (
          <Filter key={s.id} shape={s} ca={false} />
        ))}
        {SHAPES.map((s) => (
          <Filter key={`${s.id}-ca`} shape={s} ca />
        ))}
      </defs>
    </svg>
  )
}
