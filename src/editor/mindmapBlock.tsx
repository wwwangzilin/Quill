import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Node } from '@tiptap/core'
import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import {
  LAYOUTS,
  computeMap,
  defaultFolded,
  foldableIds,
  pruneFolded,
  type MapLayout,
  type MapNode,
  type OutlineNode,
} from '../core/mindmap'
import {
  DEFAULT_LAYOUT,
  DEFAULT_SOURCE,
  EMBED_LAYOUTS,
  addChildNode,
  addSiblingNode,
  findById,
  indentNode,
  isDescendant,
  mindmapInfo,
  moveInto,
  moveNear,
  outdentNode,
  parseEmbed,
  removeNode,
  renameNode,
  serializeEmbed,
  shiftNode,
} from '../core/mindmapEmbed'
import MindMapSvg, { mapRect, type DropHint, type Rect } from '../ui/MindMapSvg'
import { toast } from '../ui/toast'
import { exportMapImage } from '../ui/mindmapImage'

/**
 * 嵌在正文里的导图。
 *
 * 在 `.md` 里它就是一个 ```mindmap 围栏块（内容是缩进列表），所以纯 Markdown 依旧是唯一真相源；
 * 在编辑器里它渲染成一张可以直接动手改的图：双击改名、Tab 加子节点、Enter 加同级、
 * 拖动换层级 / 排顺序、点节点右侧的小块折叠展开。
 *
 * 每一次改动都是「改树 → 序列化回源文本 → 写进节点属性」，是一个正常的 ProseMirror 事务，
 * 所以 Ctrl+Z / 自动保存 / git 历史都照旧有效。
 */

interface Editing {
  id: string
  value: string
  /** 刚新建、还没写字：写空就当没建（Esc 同理），不留一个空节点 */
  fresh: boolean
}

function MindMapBlockView({ node, updateAttributes, deleteNode, selected: blockSelected }: NodeViewProps) {
  const source = String(node.attrs.source ?? '')
  const layout = (EMBED_LAYOUTS.find((l) => l === node.attrs.layout) ?? DEFAULT_LAYOUT) as MapLayout

  const [tree, setTree] = useState<OutlineNode>(() => parseEmbed(source))
  const treeRef = useRef(tree)
  /** 最近一次「我们自己写出去 / 读进来」的源文本：和属性对得上就是自己的改动，对不上就是外部改的（撤销、粘贴…） */
  const lastSrc = useRef(source)
  const [folded, setFolded] = useState<Set<string>>(() => defaultFolded(tree))
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [drag, setDrag] = useState<{ id: string; hover: DropHint } | null>(null)
  /** 刚出现的节点（新建 / 展开 / 拖入）：播入场动画；换布局时整体重画连线 */
  const [entering, setEntering] = useState<ReadonlySet<string>>(() => new Set())
  const [redraw, setRedraw] = useState(false)
  const prevIds = useRef<Set<string> | null>(null)
  const prevLayout = useRef(layout)
  /** 下一次变化是「外部整体换了一棵树」（撤销 / 粘贴）：别让每个节点都弹一遍 */
  const quiet = useRef(false)
  const timers = useRef<number[]>([])
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])
  const [rawText, setRawText] = useState<string | null>(null)

  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  /** 缩放 / 平移后的可见区域；null = 自动适应整张图（加节点时跟着变大） */
  const [vb, setVb] = useState<Rect | null>(null)

  // 外部改了源文本（撤销 / 重做 / 粘贴）：重新解析，选中和折叠都作废
  useEffect(() => {
    if (source === lastSrc.current) return
    lastSrc.current = source
    const next = parseEmbed(source)
    quiet.current = true
    setVb(null)
    treeRef.current = next
    setTree(next)
    setFolded(defaultFolded(next))
    setSelected(null)
    setEditing(null)
  }, [source])

  /** 提交一次改动：树 → 源文本 → 节点属性（一个事务） */
  const commit = useCallback(
    (next: OutlineNode) => {
      const src = serializeEmbed(next)
      treeRef.current = next
      setTree(next)
      if (src !== lastSrc.current) {
        lastSrc.current = src
        updateAttributes({ source: src })
      }
    },
    [updateAttributes],
  )

  const outline = useMemo(() => pruneFolded(tree, folded), [tree, folded])
  const map = useMemo(() => computeMap(outline, layout), [outline, layout])

  /* ---------- 缩放 / 平移 ---------- */
  const base = useMemo(() => mapRect(map), [map])
  const rect = vb ?? base
  const zoom = base.w / rect.w
  const baseRef = useRef(base)
  const vbRef = useRef(vb)
  baseRef.current = base
  vbRef.current = vb

  /** 以 (cx, cy)（屏幕坐标）为锚点缩放 f 倍；不给锚点就以可见区域中心。倍数限制在 25%~500% */
  const zoomBy = useCallback((f: number, cx?: number, cy?: number) => {
    const b = baseRef.current
    const cur = vbRef.current ?? b
    const k = b.w / cur.w
    const nk = Math.min(5, Math.max(0.25, k * f))
    const ff = nk / k
    if (Math.abs(ff - 1) < 1e-4) return
    const m = svgRef.current?.getScreenCTM()
    const a =
      cx != null && cy != null && m
        ? { x: (cx - m.e) / m.a, y: (cy - m.f) / m.d }
        : { x: cur.x + cur.w / 2, y: cur.y + cur.h / 2 }
    setVb({ x: a.x - (a.x - cur.x) / ff, y: a.y - (a.y - cur.y) / ff, w: cur.w / ff, h: cur.h / ff })
  }, [])
  const fitView = useCallback(() => setVb(null), [])

  // Ctrl / Cmd + 滚轮（触控板双指捏合也是它）缩放，以指针位置为中心；
  // 普通滚轮不拦，页面照常滚。wheel 必须用原生的非被动监听才能 preventDefault，React 的 onWheel 是被动的
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomBy(Math.exp(-e.deltaY * 0.0022), e.clientX, e.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomBy])

  /** 背景上按下：拖动平移；没拖动（只是点了一下）就取消选中 */
  const onBackgroundPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const m = svgRef.current?.getScreenCTM()
    if (!m) return
    const start = vbRef.current ?? baseRef.current
    const sx = e.clientX
    const sy = e.clientY
    let moved = false
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx
      const dy = ev.clientY - sy
      if (!moved && Math.abs(dx) + Math.abs(dy) > 4) moved = true
      if (moved) setVb({ ...start, x: start.x - dx / m.a, y: start.y - dy / m.d })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (!moved) {
        setSelected(null)
        window.setTimeout(() => wrapRef.current?.focus(), 0)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const selectedNode = selected ? findById(tree, selected) : null

  // 对比前后两帧的节点集合，找出「新出现」的：这一步放在 layout effect 里，
  // 在浏览器绘制之前就把 enter 类挂上，新节点不会先以完整样子闪一下再开始动画
  useLayoutEffect(() => {
    const ids = new Set(map.nodes.map((n) => n.id))
    const prev = prevIds.current
    prevIds.current = ids
    const later = (fn: () => void, ms: number) => {
      timers.current.push(window.setTimeout(fn, ms))
    }
    if (prevLayout.current !== layout) {
      prevLayout.current = layout
      quiet.current = false
      setVb(null)
      setRedraw(true)
      later(() => setRedraw(false), 700)
      return
    }
    if (!prev || quiet.current) {
      quiet.current = false
      return
    }
    const fresh = [...ids].filter((id) => !prev.has(id))
    if (!fresh.length) return
    setEntering(new Set(fresh))
    later(() => setEntering(new Set()), 650)
  }, [map, layout])

  // 对比前后两帧的节点集合，找出「新出现」的：这一步放在 layout effect 里，
  // 在浏览器绘制之前就把 enter 类挂上，新节点不会先以完整样子闪一下再开始动画
  useLayoutEffect(() => {
    const ids = new Set(map.nodes.map((n) => n.id))
    const prev = prevIds.current
    prevIds.current = ids
    const later = (fn: () => void, ms: number) => {
      timers.current.push(window.setTimeout(fn, ms))
    }
    if (prevLayout.current !== layout) {
      prevLayout.current = layout
      quiet.current = false
      setRedraw(true)
      later(() => setRedraw(false), 700)
      return
    }
    if (!prev || quiet.current) {
      quiet.current = false
      return
    }
    const fresh = [...ids].filter((id) => !prev.has(id))
    if (!fresh.length) return
    setEntering(new Set(fresh))
    later(() => setEntering(new Set()), 650)
  }, [map, layout])

  /* ---------- 折叠 ---------- */

  const toggleFold = useCallback((id: string) => {
    setFolded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const expand = (id: string) =>
    setFolded((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })

  /* ---------- 编辑（改名 / 加节点 / 删除 / 排序） ---------- */

  const startEdit = useCallback((id: string, fresh = false) => {
    const f = findById(treeRef.current, id)
    if (!f) return
    setSelected(id)
    setEditing({ id, value: f.node.raw ?? '', fresh })
  }, [])

  const finishEdit = useCallback(
    (e: Editing, apply: boolean) => {
      setEditing(null)
      const cur = treeRef.current
      const f = findById(cur, e.id)
      if (!f) return
      const value = e.value.trim()
      if (e.fresh && (!apply || !value)) {
        // 新建后没写字：这个节点就当没建
        const next = removeNode(cur, e.id)
        if (next) commit(next)
        setSelected(f.parent?.id ?? null)
        return
      }
      if (!apply || value === (f.node.raw ?? '')) return
      const next = renameNode(cur, e.id, value)
      if (next) commit(next)
    },
    [commit],
  )

  const addChild = useCallback(
    (id: string) => {
      const r = addChildNode(treeRef.current, id)
      if (!r) return
      commit(r.root)
      expand(id) // 往折叠着的节点里加：先展开，不然新节点看不见
      startEdit(r.newId, true)
    },
    [commit, startEdit],
  )

  const addSibling = useCallback(
    (id: string) => {
      const r = addSiblingNode(treeRef.current, id)
      if (!r) {
        addChild(id) // 根没有同级：改成加子节点
        return
      }
      commit(r.root)
      startEdit(r.newId, true)
    },
    [addChild, commit, startEdit],
  )

  const remove = useCallback(
    (id: string) => {
      const f = findById(treeRef.current, id)
      const next = removeNode(treeRef.current, id)
      if (!next) {
        toast.info('根节点不可删除', '想删掉整张导图，用右上角的「删除导图」')
        return
      }
      commit(next)
      setSelected(f?.parent?.id ?? null)
    },
    [commit],
  )

  /** 排序 / 缩进这类「改结构但节点还是它」的操作：做完选中状态保留，到头了就静静地没反应 */
  const restructure = useCallback(
    (op: (root: OutlineNode, id: string) => OutlineNode | null, id: string) => {
      const next = op(treeRef.current, id)
      if (next) commit(next)
    },
    [commit],
  )

  /* ---------- 键盘 ---------- */

  /** 方向键在节点间移动选中：← 父节点，→ 第一个子节点（折叠着就先展开），↑ ↓ 同级的上一个 / 下一个；还没选中就选根 */
  const navigate = useCallback((key: string) => {
    const cur = treeRef.current
    const f = selected ? findById(cur, selected) : null
    if (!f) {
      setSelected(cur.id)
      return
    }
    if (key === 'ArrowLeft') {
      if (f.parent) setSelected(f.parent.id)
    } else if (key === 'ArrowRight') {
      const first = f.node.children[0]
      if (!first) return
      expand(f.node.id)
      setSelected(first.id)
    } else if (f.parent) {
      const sib = f.parent.children[f.index + (key === 'ArrowUp' ? -1 : 1)]
      if (sib) setSelected(sib.id)
    }
  }, [selected])

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (editing || rawText !== null) return // 输入框自己处理按键
      const id = selected
      const swallow = () => {
        e.preventDefault()
        e.stopPropagation()
      }
      if (e.key === '+' || e.key === '=') {
        swallow()
        zoomBy(1.25)
        return
      }
      if (e.key === '-' || e.key === '_') {
        swallow()
        zoomBy(1 / 1.25)
        return
      }
      if (e.key === '0') {
        swallow()
        fitView()
        return
      }
      if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.startsWith('Arrow')) {
        swallow()
        navigate(e.key)
        return
      }
      if (e.key === 'Escape') {
        if (id) {
          swallow()
          setSelected(null)
        }
        return
      }
      if (!id) return
      if (e.key === 'Tab' && !e.shiftKey) {
        swallow()
        addChild(id)
      } else if (e.key === 'Enter') {
        swallow()
        addSibling(id)
      } else if (e.key === 'F2') {
        swallow()
        startEdit(id)
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        swallow()
        remove(id)
      } else if (e.key === ' ') {
        const f = findById(treeRef.current, id)
        if (f && f.node.children.length && f.parent) {
          swallow()
          toggleFold(id)
        }
      } else if (e.altKey && e.key === 'ArrowUp') {
        swallow()
        restructure((r, i) => shiftNode(r, i, -1), id)
      } else if (e.altKey && e.key === 'ArrowDown') {
        swallow()
        restructure((r, i) => shiftNode(r, i, 1), id)
      } else if (e.altKey && e.key === 'ArrowRight') {
        swallow()
        restructure(indentNode, id)
      } else if (e.altKey && e.key === 'ArrowLeft') {
        swallow()
        restructure(outdentNode, id)
      }
    },
    [addChild, addSibling, editing, fitView, navigate, rawText, remove, restructure, selected, startEdit, toggleFold, zoomBy],
  )

  /* ---------- 拖动（换层级 / 排顺序） ---------- */

  /** 屏幕坐标 → 图内坐标（viewBox 自适应缩放，所以要走 CTM） */
  const toSvg = (cx: number, cy: number): { x: number; y: number } | null => {
    const svg = svgRef.current
    const m = svg?.getScreenCTM()
    if (!svg || !m) return null
    return { x: (cx - m.e) / m.a, y: (cy - m.f) / m.d }
  }

  /** 指针下面是哪个节点、落在它的哪一带：上 28% = 放到它前面，下 28% = 放到它后面，中间 = 变成它的子节点 */
  const hitAt = (cx: number, cy: number, dragId: string): DropHint => {
    const p = toSvg(cx, cy)
    if (!p) return null
    const dragged = findById(treeRef.current, dragId)
    for (const n of map.nodes) {
      if (p.x < n.x || p.x > n.x + n.w || p.y < n.y || p.y > n.y + n.h) continue
      if (n.id === dragId) return null
      if (dragged && isDescendant(dragged.node, n.id)) return null
      const rel = (p.y - n.y) / n.h
      const isRoot = n.kind === 'root'
      if (!isRoot && rel < 0.28) return { id: n.id, where: 'before' }
      if (!isRoot && rel > 0.72) return { id: n.id, where: 'after' }
      return { id: n.id, where: 'into' }
    }
    return null
  }

  const applyDrop = (id: string, hint: NonNullable<DropHint>) => {
    const cur = treeRef.current
    const next =
      hint.where === 'into' ? moveInto(cur, id, hint.id) : moveNear(cur, id, hint.id, hint.where)
    if (!next) {
      toast.error('无法移动', '节点不能拖进自己的子节点')
      return
    }
    commit(next)
    if (hint.where === 'into') expand(hint.id)
  }

  const onNodePointerDown = (e: React.PointerEvent, n: MapNode) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const sx = e.clientX
    const sy = e.clientY
    let dragging = false
    const move = (ev: PointerEvent) => {
      // 根节点只能选中、不能拖（它是整张图的原点，没有「放到哪」可言）
      if (!dragging && n.kind !== 'root' && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 6) dragging = true
      if (dragging) setDrag({ id: n.id, hover: hitAt(ev.clientX, ev.clientY, n.id) })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const hint = dragging ? hitAt(ev.clientX, ev.clientY, n.id) : null
      setDrag(null)
      if (dragging) {
        if (hint) applyDrop(n.id, hint)
      } else {
        setSelected(n.id)
        // pointerdown 的默认行为会把焦点抢走，等它过去再把焦点还给导图，键盘操作才接得上
        window.setTimeout(() => wrapRef.current?.focus(), 0)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /* ---------- 改名输入框的位置 ---------- */

  const editNode = editing ? map.nodes.find((n) => n.id === editing.id) : undefined
  const [editBox, setEditBox] = useState<{
    left: number
    top: number
    width: number
    height: number
    fontSize: number
  } | null>(null)
  // 输入框的位置要在**这一轮渲染完成后**再量：加节点会让整张图的 viewBox 变化、缩放跟着变，
  // 渲染时量到的还是上一帧的坐标。
  useLayoutEffect(() => {
    const svg = svgRef.current
    const wrap = wrapRef.current
    const m = svg?.getScreenCTM()
    if (!editNode || !svg || !wrap || !m) {
      setEditBox(null)
      return
    }
    const r = wrap.getBoundingClientRect()
    setEditBox({
      left: m.a * editNode.x + m.e - r.left,
      top: m.d * editNode.y + m.f - r.top,
      width: Math.max(110, m.a * editNode.w),
      height: Math.max(24, m.d * editNode.h),
      fontSize: Math.max(11, 12.5 * m.a),
    })
  }, [editNode, map, vb])

  /* ---------- 源码视图 ---------- */

  const commitRaw = (text: string) => {
    setRawText(null)
    if (text.trim() === source.trim()) return
    const next = parseEmbed(text)
    setFolded(defaultFolded(next))
    setSelected(null)
    commit(next)
  }

  const foldAll = () => setFolded(new Set(foldableIds(tree)))
  const unfoldAll = () => setFolded(new Set())

  const sel = selectedNode?.node
  const canShift = (delta: -1 | 1) =>
    !!selectedNode?.parent &&
    selectedNode.index + delta >= 0 &&
    selectedNode.index + delta < selectedNode.parent.children.length
  const isRoot = !!sel && !selectedNode?.parent

  return (
    <NodeViewWrapper
      className={'mm-embed' + (blockSelected ? ' is-block-selected' : '')}
      contentEditable={false}
    >
      <div className="mm-embed-bar">
        <span className="mm-embed-title">导图</span>
        <select
          className="mm-embed-select"
          value={layout}
          onChange={(e) => updateAttributes({ layout: e.target.value })}
          title="布局"
        >
          {LAYOUTS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
        <span className="mm-embed-zoom" title="Ctrl + 滚轮缩放；拖动空白处平移；0 键回到适应">
          <button type="button" className="mm-embed-btn" onClick={() => zoomBy(1 / 1.25)} title="缩小（-）">
            －
          </button>
          <button
            type="button"
            className={'mm-embed-btn mm-embed-pct' + (vb ? ' on' : '')}
            onClick={fitView}
            title="适应窗口（0）"
          >
            {vb ? `${Math.round(zoom * 100)}%` : '适应'}
          </button>
          <button type="button" className="mm-embed-btn" onClick={() => zoomBy(1.25)} title="放大（+）">
            ＋
          </button>
        </span>
        <button type="button" className="mm-embed-btn" onClick={unfoldAll} title="展开所有分支">
          展开
        </button>
        <button type="button" className="mm-embed-btn" onClick={foldAll} title="折叠所有分支">
          折叠
        </button>
        <button
          type="button"
          className={'mm-embed-btn' + (rawText !== null ? ' on' : '')}
          onClick={() => setRawText(rawText === null ? source : null)}
          title="直接编辑大纲文本"
        >
          源码
        </button>
        <button
          type="button"
          className="mm-embed-btn"
          onClick={() => svgRef.current && void exportMapImage(svgRef.current, base, tree.raw || '导图', 'png')}
          title="导出整张图为 PNG（2 倍图）"
        >
          PNG
        </button>
        <button
          type="button"
          className="mm-embed-btn"
          onClick={() => svgRef.current && void exportMapImage(svgRef.current, base, tree.raw || '导图', 'svg')}
          title="导出整张图为矢量 SVG"
        >
          SVG
        </button>
        <span className="mm-embed-spacer" />
        <button type="button" className="mm-embed-btn danger" onClick={() => deleteNode()} title="删除整张导图">
          删除导图
        </button>
      </div>

      {sel && (
        <div className="mm-embed-sel">
          enteringIds={entering}
          redrawLinks={redraw}
          <span className="mm-embed-selname" title={sel.text}>
            {sel.text}
          </span>
          <button type="button" className="mm-embed-btn" onClick={() => addChild(sel.id)} title="加子节点（Tab）">
            ＋子
          </button>
          <button
            type="button"
            className="mm-embed-btn"
            disabled={isRoot}
            onClick={() => addSibling(sel.id)}
            title="加同级（Enter）"
          >
            ＋同级
          </button>
          <button
            type="button"
            className="mm-embed-btn"
            disabled={!canShift(-1)}
            onClick={() => restructure((r, i) => shiftNode(r, i, -1), sel.id)}
            title="上移（Alt+↑）"
          >
            ↑
          </button>
          <button
            type="button"
            className="mm-embed-btn"
            disabled={!canShift(1)}
            onClick={() => restructure((r, i) => shiftNode(r, i, 1), sel.id)}
            title="下移（Alt+↓）"
          >
            ↓
          </button>
          <button
            type="button"
            className="mm-embed-btn"
            disabled={isRoot}
            onClick={() => restructure(outdentNode, sel.id)}
            title="减少缩进（Alt+←）"
          >
            ←
          </button>
          <button
            type="button"
            className="mm-embed-btn"
            disabled={isRoot}
            onClick={() => restructure(indentNode, sel.id)}
            title="缩进（Alt+→）"
          >
            →
          </button>
          <button type="button" className="mm-embed-btn" onClick={() => startEdit(sel.id)} title="改名（双击 / F2）">
            改名
          </button>
          <button
            type="button"
            className="mm-embed-btn danger"
            disabled={isRoot}
            onClick={() => remove(sel.id)}
            title="删除节点（Delete）"
          >
            删除
          </button>
        </div>
      )}

      <div className="mindmap mm-embed-canvas" ref={wrapRef} tabIndex={0} onKeyDown={onKeyDown}>
        <MindMapSvg
          map={map}
          svgRef={svgRef}
          selectedId={selected}
          dragId={drag?.id}
          drop={drag?.hover ?? null}
          viewRect={vb}
          enteringIds={entering}
          redrawLinks={redraw}
          onNodePointerDown={onNodePointerDown}
          onNodeDoubleClick={(e, n) => {
            e.stopPropagation()
            startEdit(n.id)
          }}
          onToggleFold={(n) => toggleFold(n.id)}
          onBackgroundPointerDown={onBackgroundPointerDown}
        />

        {editing && editBox && (
          <input
            className="mm-edit"
            autoFocus
            spellCheck={false}
            value={editing.value}
            placeholder="写点什么…"
            style={editBox}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onBlur={() => finishEdit(editing, true)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.nativeEvent.isComposing) return // 输入法组词中的回车是选字
              if (e.key === 'Enter') {
                e.preventDefault()
                const cur = editing
                finishEdit(cur, true)
                wrapRef.current?.focus()
              } else if (e.key === 'Tab') {
                // 连着写：提交这个，立刻给它加一个子节点继续写
                e.preventDefault()
                const cur = editing
                if (!cur.value.trim()) return
                finishEdit(cur, true)
                addChild(cur.id)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                const cur = editing
                finishEdit(cur, false)
                wrapRef.current?.focus()
              }
            }}
          />
        )}
      </div>

      {rawText !== null && (
        <textarea
          className="mm-embed-raw"
          autoFocus
          spellCheck={false}
          value={rawText}
          placeholder={'- 中心主题\n  - 分支\n    - 细节'}
          onChange={(e) => setRawText(e.target.value)}
          onBlur={() => commitRaw(rawText)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') {
              e.preventDefault()
              setRawText(null)
            }
          }}
        />
      )}

      {tree.children.length === 0 && rawText === null && (
        <div className="mm-embed-hint">选中中心主题，按 Tab 加分支；双击改字</div>
      )}
    </NodeViewWrapper>
  )
}

export const MindmapBlock = Node.create({
  name: 'mindmapBlock',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      source: {
        default: DEFAULT_SOURCE,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-source') ?? DEFAULT_SOURCE,
        renderHTML: (attrs: Record<string, unknown>) => ({ 'data-source': attrs.source }),
      },
      layout: {
        default: DEFAULT_LAYOUT,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-layout') ?? DEFAULT_LAYOUT,
        renderHTML: (attrs: Record<string, unknown>) => ({ 'data-layout': attrs.layout }),
      },
    }
  },
  parseHTML() {
    return [{ tag: 'div[data-mindmap]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-mindmap': '' }]
  },
  /** 复制到别的程序时的纯文本：就是它在 .md 里的样子 */
  renderText({ node }) {
    const src = String(node.attrs.source ?? '')
    return '```' + mindmapInfo(String(node.attrs.layout ?? '')) + '\n' + src + '\n```'
  },
  addNodeView() {
    // 块内的事件（点选、拖动、键盘）都归导图自己处理，不让 ProseMirror 插手：
    // 否则每次点节点它都会把整个块选中、抢走焦点。只放行拖放（文件拖进编辑器等）
    return ReactNodeViewRenderer(MindMapBlockView, {
      stopEvent: ({ event }) => !event.type.startsWith('drag') && event.type !== 'drop',
    })
  },
})
