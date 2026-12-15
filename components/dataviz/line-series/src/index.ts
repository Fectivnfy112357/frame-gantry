// dataviz.line-series：折线序列（按帧拉出折线 + 沿线移动的扫描块）。
// 折线用 SVG polyline，颜色走令牌；不写 stroke-width 字面量（默认线宽）。
const DEFAULT_SERIES = [0.2, 0.6, 0.35, 0.8]

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('dataviz.line-series requires the dom channel')
    const series = opts.slots?.series ?? DEFAULT_SERIES
    const scaled = opts.authoring.solve.scaleSeries({
      values: series,
      include: [0, 1],
      range: [150, 10],
      tickCount: 1,
      labelExtent: () => 0
    })
    el.points = scaled.values.map(({ position }, i) =>
      position === null
        ? null
        : [series.length === 1 ? 0 : Math.round((i * 220) / (series.length - 1)), Math.round(position)]
    )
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
              children: [{ id: 'line', tag: 'path', attrs: { d: '' }, style: { fill: 'none', stroke: 'color.accent' } }]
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
    const points = ctx.el.points
    const reveal = points.slice(0, 2 + Math.floor(ctx.frameIndex))
    let previous = false
    const commands = []
    for (const p of reveal) {
      if (p) commands.push((previous ? 'L' : 'M') + p.join(' '))
      previous = p !== null
    }
    dom.get('line')?.set({ d: commands.join(' ') })
    const valid = reveal.filter(Boolean)
    const scan = dom.get('scan')
    if (scan && valid.length) {
      const [x, y] = valid[Math.floor(ctx.frameIndex) % valid.length]
      scan.set({ x, y, visible: true })
    } else scan?.set({ visible: false })
  }
}
