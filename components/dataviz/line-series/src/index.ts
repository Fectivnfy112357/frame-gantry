import { guideRows, seriesLayout } from '../../series-layout.ts'

// dataviz.line-series：折线序列（按帧拉出折线 + 沿线移动的扫描块）。
// 折线用 SVG polyline，颜色走令牌；不写 stroke-width 字面量（默认线宽）。
const DEFAULT_SERIES = [0.2, 0.6, 0.35, 0.8]

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('dataviz.line-series requires the dom channel')
    const chart = seriesLayout(opts, DEFAULT_SERIES)
    const span = chart.right - chart.left
    el.points = chart.values.map(({ position }, i) =>
      position === null
        ? null
        : [chart.left + span * (chart.values.length === 1 ? 0.5 : i / (chart.values.length - 1)), position]
    )
    const scanRadius = Math.min(3, chart.left, chart.height - chart.bottom)
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        ...guideRows(chart),
        {
          id: 'svg',
          tag: 'svg',
          style: { x: 0, y: 0 },
          attrs: { width: chart.width, height: chart.height, viewBox: `0 0 ${chart.width} ${chart.height}` },
          children: [
            { id: 'line', tag: 'path', attrs: { d: '' }, style: { fill: 'none', stroke: 'color.accent' } },
            {
              id: 'scan',
              tag: 'circle',
              attrs: { cx: 0, cy: 0, r: scanRadius },
              style: { visible: false, fill: 'color.accent' }
            }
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
      scan.set({ attrs: { cx: x, cy: y }, visible: true })
    } else scan?.set({ visible: false })
  }
}
