// This example consumes only the committed result, never the scene or camera.
const labelGeometry = { width: 128, height: 24, margin: 10, gap: 10 }

export default {
  mount(_: unknown, ctx: any) {
    ctx.results.bind('anchor', 'screenProjection', 'screen', false)
    const { width, height } = ctx.composition
    ctx.dom.tree({
      children: [
        {
          id: 'leader-layer',
          tag: 'svg',
          style: { x: 0, y: 0 },
          attrs: { width, height, viewBox: `0 0 ${width} ${height}` },
          children: [{ id: 'leader', tag: 'line', style: { stroke: 'color.text', visible: false } }]
        },
        { id: 'caption', style: { x: 0, y: 0, color: 'color.text', background: 'color.surface', visible: false } }
      ]
    })
  },
  drawAt(ctx: any) {
    const projection = ctx.results.read('anchor')
    const label = ctx.slots.label
    const placement = ctx.authoring.query.screenLabel(projection, {
      ...labelGeometry,
      viewId: ctx.slots.view,
      offscreen: ctx.slots.offscreen
    })
    const caption = ctx.dom.get('caption')
    const leader = ctx.dom.get('leader')
    if (!label || !placement.box || !placement.leader) {
      caption.set({ text: '', x: 0, y: 0, w: 0, h: 0, visible: false })
      leader.set({ attrs: { x1: 0, y1: 0, x2: 0, y2: 0 }, visible: false })
      return
    }
    const [[x1, y1], [x2, y2]] = placement.leader
    caption.set({ text: label, ...placement.box, visible: true })
    leader.set({ attrs: { x1, y1, x2, y2 }, visible: true })
  }
}
