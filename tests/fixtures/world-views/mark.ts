export default {
  mount(el, ctx) {
    ctx.results.bind('anchor', 'screenProjection', 'screen', true)
    el.mark = ctx.dom.box({ x: 0, y: 0, w: 5, h: 5, background: 'color.marker' })
  },
  drawAt({ el, results }) {
    const { point, clip } = results.read('anchor')
    el.mark.set({ visible: clip === 'inside', x: (point?.[0] ?? 0) - 2.5, y: (point?.[1] ?? 0) - 2.5 })
  }
}
