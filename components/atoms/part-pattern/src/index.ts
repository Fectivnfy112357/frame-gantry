export default {
  mount(_, ctx) {
    const { authoring, composition, pixi, raster, slots, rect } = ctx
    const frame = raster.panel(rect, composition)
    const width = Math.max(1, Math.round(frame.w))
    const height = Math.max(1, Math.round(frame.h))
    const colors = {
      primary: pixi.color('color.accent'),
      secondary: pixi.color('color.muted'),
      positive: pixi.color('color.success'),
      warning: pixi.color('color.warning'),
      neutral: pixi.color('color.surface'),
      highlight: pixi.color('color.text')
    }
    authoring.solve.illustrate(
      pixi,
      { width, height, slots, colors, seed: ctx.instanceSeed },
      { x: frame.x, y: frame.y }
    )
  },
  drawAt() {}
}
