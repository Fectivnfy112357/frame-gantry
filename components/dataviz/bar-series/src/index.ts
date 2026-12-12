// dataviz.bar-series：柱状序列；扫描高亮逐帧移动。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('dataviz.bar-series requires the dom channel')
    const series = Array.isArray(opts && opts.slots && opts.slots.series) ? opts.slots.series : [0.4, 0.7, 0.5, 0.9]
    const w = 100 / series.length
    const bars = series.map((v, i) => ({
      id: 'b' + i,
      style: {
        x: i * w + '%',
        bottom: 0,
        w: w * 0.8 + '%',
        h: Math.round(Number(v) * 80) + '%',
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
    const n = this.count || 4
    for (let i = 0; i < n; i++) {
      const bar = dom.get('b' + i)
      if (bar) bar.set({ opacity: i === ctx.frameIndex % n ? 1 : 0.6 })
    }
  }
}
