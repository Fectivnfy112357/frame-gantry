// dataviz.bar-series：柱状序列；扫描高亮逐帧移动。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('dataviz.bar-series requires the dom channel')
    const series = Array.isArray(opts && opts.slots && opts.slots.series) ? opts.slots.series : [0.4, 0.7, 0.5, 0.9]
    const chart = opts.authoring.solve.scaleSeries({
      values: series,
      include: [0, 1],
      range: [0, 80],
      tickCount: 1,
      labelExtent: () => 0
    })
    const w = series.length ? 100 / series.length : 0
    el.count = series.length
    const zero = chart.zero
    const bars = chart.values.map(({ position }, i) => ({
      id: 'b' + i,
      style: {
        x: i * w + '%',
        bottom: Math.round(Math.min(zero, position ?? zero)) + '%',
        w: w * 0.8 + '%',
        h: Math.round(Math.abs((position ?? zero) - zero)) + '%',
        visible: position !== null,
        background: 'color.accent',
        opacity: 0.6
      }
    }))
    dom.tree({
      children: [{ id: 'bg', style: { inset: true, background: 'color.surface' } }, ...bars]
    })
  },
  drawAt(ctx) {
    if (ctx.fill) ctx.fill('color.surface')
    const dom = ctx.dom
    if (!dom) return
    const n = ctx.el.count
    for (let i = 0; i < n; i++) {
      const bar = dom.get('b' + i)
      if (bar) bar.set({ opacity: i === ctx.frameIndex % n ? 1 : 0.6 })
    }
  }
}
