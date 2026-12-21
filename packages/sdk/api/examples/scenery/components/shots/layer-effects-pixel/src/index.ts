const WIDTH = 192
const HEIGHT = 128

function fill(raster, image, x0, x1, color) {
  for (let y = 38; y < 90; y++) {
    for (let x = x0; x < x1; x++) raster.setPixel(image, x, y, color)
  }
}

export default {
  mount(_el, opts) {
    const { raster, pixi } = opts
    const crop = { kind: 'crop', rect: [90, 18, 58, 92] }
    const blur = { kind: 'blur', footprintPx: 10 }
    const order = opts.slots.order
    const glow = order === 'glow'
    const effects = glow
      ? [{ kind: 'glow', footprintPx: 10, gain: 1 }]
      : order === 'crop-first'
        ? [crop, blur]
        : [blur, crop]
    const rgba = (token) => {
      const { r, g, b } = raster.parseColor(pixi.color(token))
      return [r, g, b, 255]
    }

    const image = raster.create(WIDTH, HEIGHT)
    fill(raster, image, 42, 94, rgba('color.accent'))
    let emissive
    if (glow) {
      const emission = rgba('color.text')
      fill(raster, image, 119, 129, emission)
      emissive = raster.create(WIDTH, HEIGHT)
      fill(raster, emissive, 119, 129, emission)
    }

    if (opts.slots.backend === 'raster') {
      // This route runs the native raster chain first; Pixi only displays the signed result.
      const out = raster.effects(image, effects, emissive)
      if (out.image) {
        const tex = pixi.texture({ width: out.image.width, height: out.image.height, x: out.x, y: out.y })
        tex.commit(out.image)
      }
    } else {
      const tex = pixi.texture({ width: WIDTH, height: HEIGHT, effects })
      tex.commit(image, emissive ? { emissive } : undefined)
    }
  },
  drawAt() {}
}
