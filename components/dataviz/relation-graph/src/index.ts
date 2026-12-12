// dataviz.relation-graph：关系图（节点 + 边 + 沿边流动的包）——流程与关系表达的通用件。
// 节点坐标是几何常量；活跃边按帧轮转，包在活跃边上按帧内进度插值。
// 采样区在右上角 60x40：图压在 x<236，右边界安全。
const NODES = [
  { x: 40, y: 46 },
  { x: 104, y: 22 },
  { x: 104, y: 92 },
  { x: 168, y: 58 },
  { x: 208, y: 108 }
]
const EDGES = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 3],
  [3, 4]
]

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('dataviz.relation-graph requires the dom channel')
    const edges = EDGES.map((e, i) => {
      const a = NODES[e[0]]
      const b = NODES[e[1]]
      return {
        id: 'edge' + i,
        tag: 'line',
        attrs: { x1: a.x, y1: a.y, x2: b.x, y2: b.y },
        style: { stroke: 'color.muted' }
      }
    })
    const nodes = NODES.map((p, i) => ({
      id: 'node' + i,
      tag: 'circle',
      attrs: { cx: p.x, cy: p.y, r: 9 },
      style: { fill: 'color.surface', stroke: 'color.text' }
    }))
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'graph',
          tag: 'svg',
          attrs: { width: 236, height: 140 },
          style: { x: 10, y: 34 },
          children: [
            ...edges,
            ...nodes,
            { id: 'packet', tag: 'circle', attrs: { cx: 40, cy: 46, r: 3 }, style: { fill: 'color.accent' } }
          ]
        }
      ]
    })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    const active = f % EDGES.length
    const idx = EDGES[active]
    const a = NODES[idx[0]]
    const b = NODES[idx[1]]
    // 线宽是外观：从主题 token 读，不在源码里写数值（G29 LINT-THEME-003/005）
    const width = ctx.theme && ctx.theme['line.width.thin']
    for (let i = 0; i < EDGES.length; i++) {
      const edge = dom.get('edge' + i)
      if (edge)
        edge.set({
          stroke: i === active ? 'color.accent' : 'color.muted',
          opacity: i === active ? 1 : 0.45,
          strokeWidth: width
        })
    }
    for (let i = 0; i < NODES.length; i++) {
      const node = dom.get('node' + i)
      if (node) node.set({ stroke: i === idx[0] || i === idx[1] ? 'color.accent' : 'color.text', strokeWidth: width })
    }
    const packet = dom.get('packet')
    if (packet) {
      const t = (f % 8) / 8
      packet.set({ cx: a.x + (b.x - a.x) * t, cy: a.y + (b.y - a.y) * t })
    }
  }
}
