export default {
  mount(_, ctx) {
    const { authoring, composition, pixi, raster, slots, rect } = ctx
    const frame = raster.panel(rect, composition)
    const width = Math.max(1, Math.round(frame.w))
    const height = Math.max(1, Math.round(frame.h))
    const parts = authoring.solve.partPattern(slots, {
      width,
      height,
      seed: ctx.instanceSeed
    })
    const tokens = {
      primary: 'color.accent',
      secondary: 'color.muted',
      positive: 'color.success',
      warning: 'color.warning',
      neutral: 'color.surface'
    }
    const primary = pixi.color(tokens[slots.material ?? 'primary'])
    const supportFill = slots.support === 'ellipse' ? pixi.color(tokens[slots.supportMaterial ?? 'neutral']) : undefined
    const supportRim =
      slots.support === 'ellipse' && slots.supportRim ? pixi.color(tokens[slots.supportRim]) : undefined
    const highlight = pixi.color('color.text')
    const layers = parts.flatMap(({ contours, relief }) =>
      contours.map(({ id, points, clipTo, role, contactShadow }) => ({
        id,
        contour: points,
        clipTo,
        contactShadow,
        colors:
          role === 'support'
            ? supportRim
              ? [supportFill, supportRim]
              : [supportFill]
            : [role === 'band' ? highlight : primary],
        ...(role === 'support' && supportRim ? { gradient: 'radial' } : {}),
        opacity: role === 'band' ? 0.37 : 1,
        relief: role === 'base' ? relief : undefined
      }))
    )
    const { image } = raster.compositeTiled({ width, height, layers, subsamples: 2 }, true)
    pixi.texture({ width, height, x: frame.x, y: frame.y }).commit(image)
  },
  drawAt() {}
}
