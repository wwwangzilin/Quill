import type { CSSProperties, Ref } from 'react'
import { fitText, type MapNode, type MapResult } from '../core/mindmap'

/** 拖动时的落点：放到某节点「里面」（成为子节点）、「前面」或「后面」（成为兄弟） */
export type DropHint = { id: string; where: 'into' | 'before' | 'after' } | null

interface Props {
  map: MapResult
  /** 选中的节点 id */
  selectedId?: string | null
  /** 正在被拖的节点 id */
  dragId?: string | null
  drop?: DropHint
  /** 刚出现的节点 id（新建 / 展开 / 拖入）：播入场动画，连线跟着画出来 */
  enteringIds?: ReadonlySet<string>
  /** 整体重画连线（换布局时）：节点滑到新位置，线重新生长 */
  redrawLinks?: boolean
  svgRef?: Ref<SVGSVGElement>
  /** 不传就是纯展示（阅读视图用） */
  onNodePointerDown?: (e: React.PointerEvent, n: MapNode) => void
  onNodeDoubleClick?: (e: React.MouseEvent, n: MapNode) => void
  onToggleFold?: (n: MapNode) => void
  onBackgroundClick?: () => void
}

const PAD = 16

/** 连线 id 形如 `l-<子节点 id>` / `m-…` / `sp-…` / `ss-…`：取出它连着的那个子节点 */
const linkTarget = (id: string): string => id.replace(/^(?:l|m|sp|ss)-/, '')

/** 整张图的 viewBox：包住所有节点，四周留白 */
function viewBoxOf(map: MapResult): string {
  if (!map.nodes.length) return '0 0 120 60'
  const { minX, minY, maxX, maxY } = map.bounds
  return `${minX - PAD} ${minY - PAD} ${Math.max(40, maxX - minX) + PAD * 2} ${Math.max(26, maxY - minY) + PAD * 2}`
}

/**
 * 导图的 SVG 绘制层：只管画，不管数据怎么来、怎么改。
 * 嵌在正文里的导图（可编辑）和阅读视图里的导图（只读）共用它，节点的样子永远一致。
 * 用 viewBox 自适应容器宽度，所以放在多宽的栏里都是完整的一张图。
 */
export default function MindMapSvg({
  map,
  selectedId,
  dragId,
  drop,
  enteringIds,
  redrawLinks,
  svgRef,
  onNodePointerDown,
  onNodeDoubleClick,
  onToggleFold,
  onBackgroundClick,
}: Props) {
  const flat = map.nodes.length > 0 && map.links.length === 0 && map.nodes.length > 1
  const dropNode = drop ? map.nodes.find((n) => n.id === drop.id) : undefined
  return (
    <svg
      ref={svgRef}
      className="mm-embed-svg"
      viewBox={viewBoxOf(map)}
      preserveAspectRatio="xMidYMid meet"
      onClick={onBackgroundClick}
    >
      {map.links.map((l) => (
        <path
          key={l.id}
          className={
            'mm-link' +
            (l.depth === 0 ? ' root' : '') +
            (redrawLinks ? ' redraw' : '') +
            (enteringIds?.has(linkTarget(l.id)) ? ' enter' : '')
          }
          d={l.d}
          // 样式里的 d 属性能做形变过渡（Chromium / Firefox）；不支持的引擎退回上面的 d 属性，直接跳到位
          style={{ d: `path("${l.d}")` } as CSSProperties}
          // 归一化路径长度：样式里 stroke-dasharray: 1 才是「一整条实线」，生长动画也靠它
          pathLength={1}
        />
      ))}

      {map.nodes.map((n) => {
        const cls =
          'mm-node' +
          (n.kind === 'root' ? ' root' : '') +
          (n.id === selectedId ? ' sel' : '') +
          (n.id === dragId ? ' dragging' : '') +
          (enteringIds?.has(n.id) ? ' enter' : '') +
          (drop && drop.where === 'into' && drop.id === n.id ? ' droptarget' : '') +
          (flat ? ' flat' : '')
        return (
          <g
            key={n.id}
            className={cls}
            transform={`translate(${n.x}, ${n.y})`}
            // CSS 的 transform 才能做过渡：节点换位置时平滑滑过去，而不是瞬移
            style={{ transform: `translate(${n.x}px, ${n.y}px)` }}
            onPointerDown={onNodePointerDown ? (e) => onNodePointerDown(e, n) : undefined}
            onDoubleClick={onNodeDoubleClick ? (e) => onNodeDoubleClick(e, n) : undefined}
          >
            <rect className="box" x={0} y={0} width={n.w} height={n.h} rx={8} />
            <text x={12} y={n.h / 2}>
              {fitText(n.text, n.w - n.tw)}
            </text>
            {n.badge && (
              <text className="tail" x={n.w - 9} y={n.h / 2} textAnchor="end">
                {n.badge}
              </text>
            )}
            {n.foldable && onToggleFold && (
              // 右侧一小块是折叠热区；挡掉 pointerdown，免得被当成拖动节点
              <rect
                className="fold-hit"
                x={Math.max(n.w - 30, n.w / 2)}
                y={0}
                width={Math.min(30, n.w / 2)}
                height={n.h}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  onToggleFold(n)
                }}
              >
                <title>{n.folded ? `展开（藏了 ${n.hidden} 个）` : '折叠'}</title>
              </rect>
            )}
          </g>
        )
      })}

      {/* 拖到「前面 / 后面」时画一条插入线 */}
      {drop && dropNode && drop.where !== 'into' && (
        <rect
          className="mm-drop-line"
          x={dropNode.x}
          y={drop.where === 'before' ? dropNode.y - 4 : dropNode.y + dropNode.h + 1}
          width={dropNode.w}
          height={3}
          rx={1.5}
        />
      )}
    </svg>
  )
}
