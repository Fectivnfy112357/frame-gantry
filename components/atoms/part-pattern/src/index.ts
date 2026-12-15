export default {
  mount(_, ctx) {
    const { authoring, composition, pixi, raster, slots, rect } = ctx
    const frame = raster.panel(rect, composition)
    const width = Math.max(1, Math.round(frame.w))
    const height = Math.max(1, Math.round(frame.h))
    const projected = slots.surfaceGroups !== undefined
    const options = {
      width,
      height,
      seed: ctx.instanceSeed
    }
    const parts = projected ? authoring.solve.partSurface(slots, options) : authoring.solve.partPattern(slots, options)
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
    const layers = parts.flatMap(({ contours, relief, coats, projection, material, rim, materialEllipse }) =>
      contours.map(({ id, points, clipTo, role, contactShadow }) => ({
        id,
        contour: points,
        clipTo,
        contactShadow,
        ...(projection
          ? { projection, materialEllipse, projectionLight: [slots.lightAngle ?? -115, slots.lightAltitude ?? 40] }
          : {}),
        colors:
          role === 'support'
            ? projected
              ? [pixi.color(tokens[material]), ...(rim ? [pixi.color(tokens[rim])] : [])]
              : supportRim
                ? [supportFill, supportRim]
                : [supportFill]
            : [
                role === 'band' ? highlight : projected ? pixi.color(tokens[material]) : primary,
                ...(role === 'base' && projected && rim ? [pixi.color(tokens[rim])] : [])
              ],
        ...((role === 'support' && (projected ? rim : supportRim)) || (role === 'base' && projected && rim)
          ? { gradient: 'radial' }
          : {}),
        opacity: role === 'band' ? 0.37 : 1,
        coats:
          role === 'base'
            ? coats?.map(({ material: token, ...rest }) => ({ ...rest, color: pixi.color(tokens[token]) }))
            : undefined,
        relief: role === 'base' ? relief : undefined
      }))
    )
    const { image } = raster.compositeTiled(
      { width, height, layers, subsamples: 2, depthContact: slots.surfaceContact },
      true
    )
    pixi.texture({ width, height, x: frame.x, y: frame.y }).commit(image)
  },
  drawAt() {}
}
