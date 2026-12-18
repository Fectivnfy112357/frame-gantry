import { guideRows, seriesLayout } from '../../series-layout.ts'

// dataviz.bar-series：以同一数值轴的零点为起止；缺值不占一个假的零高度柱。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('dataviz.bar-series requires the dom channel')
    const chart = seriesLayout(opts, [0.4, 0.7, 0.5, 0.9])
    const slotWidth = (chart.right - chart.left) / Math.max(1, chart.values.length)
    el.count = chart.values.length
    const bars = chart.values.map(({ position }, i) => ({
      id: 'b' + i,
      style: {
        x: chart.left + (i + 0.1) * slotWidth,
        y: Math.min(chart.zero, position ?? chart.zero),
        w: slotWidth * 0.8,
        h: Math.abs((position ?? chart.zero) - chart.zero),
        visible: position !== null,
        background: 'color.accent',
        opacity: 0.6
      }
    }))
    dom.tree({
      children: [{ id: 'bg', style: { inset: true, background: 'color.surface' } }, ...guideRows(chart), ...bars]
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
