// dataviz.line-series：折线序列（按帧拉出折线 + 沿线移动的扫描块）。
// 折线用 SVG polyline，颜色走令牌；不写 stroke-width 字面量（默认线宽）。
const DEFAULT_SERIES = [0.2, 0.6, 0.35, 0.8]

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('dataviz.line-series requires the dom channel')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'chart',
          style: { x: 16, y: 56, w: 220, h: 160 },
          children: [
            {
              id: 'svg',
              tag: 'svg',
              attrs: { width: 220, height: 160, viewBox: '0 0 220 160' },
              style: { x: 0, y: 0 },
              children: [
                { id: 'line', tag: 'polyline', attrs: { points: '' }, style: { fill: 'none', stroke: 'color.accent' } }
              ]
            },
            { id: 'scan', style: { x: 0, y: 0, w: 6, h: 6, background: 'color.accent' } }
          ]
        }
      ]
    })
  },
  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const s = ctx.slots || {}
    const series = Array.isArray(s.series) ? s.series : DEFAULT_SERIES
    const n = Math.max(1, series.length)
    const reveal = Math.min(n, 2 + ctx.frameIndex)
    const pts = []
    for (let i = 0; i < reveal; i++) {
      const v = Number(series[i])
      const y = 150 - Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)) * 140
      const x = n === 1 ? 0 : (i * 220) / (n - 1)
      pts.push(Math.round(x) + ',' + Math.round(y))
    }
    const line = dom.get('line')
    if (line) line.set({ points: pts.join(' ') })
    const scan = dom.get('scan')
    if (scan && pts.length > 0) {
      // 扫描块沿已拉出的折线移动，折线长满后仍逐帧换点（相邻帧不会相同）。
      const idx = ctx.frameIndex % pts.length
      const p = pts[idx].split(',')
      scan.set({ x: Number(p[0]), y: Number(p[1]) })
    }
  }
}
