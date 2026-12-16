export default {
  mount(_, o) {
    o.results.bind('anchor', 'screenProjection', 'screen', true)
    o.dom.box({ id: 'marker', x: 0, y: 0, w: 18, h: 18, background: 'color.surface' })
  },
  drawAt(ctx) {
    const projection = ctx.results.read('anchor')
    const label = ctx.authoring.query.screenLabel(projection, {
      viewId: 'pool', width: 18, height: 18, gap: 4, margin: 4, requireVisible: true
    })
    ctx.dom.get('marker').set({
      text: projection?.visibility.kind ?? '',
      x: label.box?.x ?? 0,
      y: label.box?.y ?? 0,
      visible: label.box !== null
    })
  }
}
