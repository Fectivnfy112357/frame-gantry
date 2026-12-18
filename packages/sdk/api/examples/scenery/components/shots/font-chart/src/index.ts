const pad = 12
const size = 18
const fontPath = 'assets/chart.woff2'

export default {
  async mount(_state, ctx) {
    const response = await fetch(ctx.asset(fontPath))
    if (!response.ok) throw new Error('registered chart font unavailable')
    const data = new Uint8Array(await response.arrayBuffer())
    const sha = await crypto.subtle.digest('SHA-256', data)
    const digest = Array.from(new Uint8Array(sha), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const font = { id: fontPath, digest, data }
    const typography = (text, maxAdvance?) =>
      ctx.authoring.solve.typography({ font, text, maxAdvance, fontSize: size, contourTolerance: 0.2 })
    const { width, height } = ctx.composition
    const contentWidth = width - 2 * pad
    if (contentWidth <= 0) throw new Error('font chart has no positive content width')
    const gutter = Math.min(25, contentWidth / 3)
    const copy = typography(ctx.slots.caption, contentWidth)
    const copyWidth = Math.max(...copy.run.lines.map(({ box }) => box.w))
    const copyHeight = copy.run.lines.at(-1).box.y + copy.run.lines.at(-1).box.h
    const chartHeight = 48
    const layout = ctx.authoring.solve.layout({
      container: { x: 0, y: 0, w: width, h: height },
      margin: pad,
      gap: 8,
      flow: 'y',
      items: [
        { id: 'chart', w: contentWidth, h: chartHeight, inset: 0, priority: 1, align: 'start' },
        { id: 'caption', w: copyWidth, h: copyHeight, inset: 0, priority: 0, align: 'start' }
      ]
    })
    const chart = layout.regions.find(({ id }) => id === 'chart')?.box
    const caption = layout.regions.find(({ id }) => id === 'caption')?.box
    const labels = new Map()
    const scale = chart
      ? ctx.authoring.solve.scaleSeries({
          values: [-100, 0, 100, null],
          range: [chart.x + gutter, chart.x + chart.w - gutter],
          tickCount: 5,
          labelExtent(text) {
            const label = typography(text)
            labels.set(text, label)
            return label.run.lines[0].box.w
          }
        })
      : null
    const atoms = []
    function place(outlines, x, y) {
      for (const outline of outlines) {
        if (!outline.contours.length) continue
        atoms.push({
          kind: 'path',
          closed: true,
          fill: { kind: 'solid', token: 'color.text' },
          contours: outline.contours.map(({ points }) => points.map(([u, v]) => [u + x, v + y]))
        })
      }
    }
    if (chart && scale) {
      for (const tick of scale.ticks) {
        const { run, outlines } = labels.get(tick.text)
        place(outlines, tick.position - run.lines[0].box.w / 2, chart.y)
      }
      for (const datum of scale.values) {
        if (datum.position === null) continue
        const x = datum.position
        const y = chart.y + 24
        atoms.push({
          kind: 'path',
          closed: true,
          fill: { kind: 'solid', token: 'color.accent' },
          contours: [
            [
              [x - 2, y],
              [x + 2, y],
              [x + 2, y + 8],
              [x - 2, y + 8]
            ]
          ]
        })
      }
    }
    if (caption) place(copy.outlines, caption.x, caption.y)
    // Diagnostics are machine-readable on the example's own output and never used
    // to squeeze or invent an alternative layout.
    ctx.dom.tree({
      children: [
        {
          id: 'measurements',
          tag: 'div',
          text: JSON.stringify({
            overflow: layout.overflow,
            labelOverlaps: scale?.overlaps ?? null,
            lines: copy.run.lines.map(({ box }) => box),
            fontDigest: digest
          }),
          style: { visible: false }
        }
      ]
    })
    ctx.dom.vectorLayer({ width, height, atoms })
  }
}
