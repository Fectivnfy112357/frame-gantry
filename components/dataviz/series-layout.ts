// Both stock series use a local box. The host positions this box in a composition.
type Options = {
  rect?: { w: number; h: number } | null
  composition: { width: number; height: number }
  slots?: { series?: (number | null)[] }
  authoring: {
    solve: {
      scaleSeries(input: {
        values: readonly (number | null)[]
        include: number[]
        range: [number, number]
        tickCount: number
      }): {
        zero: number
        ticks: Array<{ position: number; value: number }>
        values: Array<{ position: number | null }>
      }
    }
  }
}

export function seriesLayout(opts: Options, defaults: number[]) {
  const width = opts.rect?.w ?? opts.composition.width
  const height = opts.rect?.h ?? opts.composition.height
  const left = Math.min(16, width / 10),
    right = width - left
  const top = Math.min(48, height * 0.26),
    bottom = height - Math.min(12, height / 8)
  const values = opts.slots?.series ?? defaults
  const chart = opts.authoring.solve.scaleSeries({
    values,
    include: [0, 1],
    range: [bottom, top],
    tickCount: Math.max(2, Math.min(5, 1 + Math.floor((bottom - top) / 36)))
  })
  const ticks = chart.ticks.filter(({ value }) => value !== 0)
  const marks = chart.ticks.length
    ? [...ticks.map(({ position }) => ({ y: position, baseline: false })), { y: chart.zero, baseline: true }]
    : []
  return { width, height, left, right, top, bottom, ...chart, marks }
}

export function guideRows(layout: ReturnType<typeof seriesLayout>) {
  // These are unlabelled rules, not measured text or a report of no collisions.
  const thickness = Math.min(1, layout.height)
  return layout.marks.map(({ y, baseline }, i) => ({
    id: 'guide' + i,
    style: {
      x: layout.left,
      y: Math.min(y, layout.height - thickness),
      w: layout.right - layout.left,
      h: thickness,
      background: 'color.accent',
      opacity: baseline ? 0.55 : 0.23
    }
  }))
}
