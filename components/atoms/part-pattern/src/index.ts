export default {
  mount(_, { authoring, composition, pixi, raster, slots, rect }) {
    const frame = raster.panel(rect, composition)
    const width = Math.max(1, Math.round(frame.w))
    const height = Math.max(1, Math.round(frame.h))
    const parts = authoring.solve.partPattern(slots, { width, height })
    const primary = pixi.color(slots.material === 'secondary' ? 'color.muted' : 'color.accent')
    const highlight = pixi.color('color.text')
    const layers = parts.flatMap(({ contours }) =>
      contours.map(({ id, points, clipTo, role }) => ({
        id,
        contour: points,
        clipTo,
        colors: [role === 'band' ? highlight : primary],
        opacity: role === 'band' ? 0.37 : 1
      }))
    )
    const { image } = raster.compositeTiled({ width, height, layers, subsamples: 2 }, true)
    pixi.texture({ width, height, x: frame.x, y: frame.y }).commit(image)
  },
  drawAt() {}
}
