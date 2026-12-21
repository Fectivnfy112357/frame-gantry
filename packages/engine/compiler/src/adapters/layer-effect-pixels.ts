import {
  blurKernel,
  blurOffsets,
  intersectLayerBounds,
  spatialPasses,
  type ReadableOutput,
  type SpatialLayerEffect
} from './layer-effects.ts'

type Bounds = ReadableOutput['bounds']
type Pixels = Readonly<{ bounds: Bounds; rgba: Uint8ClampedArray }>
const linear = Float32Array.from({ length: 256 }, (_, b) => {
  const c = b / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

function encode(linear: number) {
  return 255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055)
}

function cut(input: Pixels, bounds: Bounds): Pixels {
  if (
    input.bounds.x === bounds.x &&
    input.bounds.y === bounds.y &&
    input.bounds.width === bounds.width &&
    input.bounds.height === bounds.height
  )
    return input
  const rgba = new Uint8ClampedArray(bounds.width * bounds.height * 4)
  for (let y = 0; y < bounds.height; y++) {
    const from = ((bounds.y - input.bounds.y + y) * input.bounds.width + bounds.x - input.bounds.x) * 4
    rgba.set(input.rgba.subarray(from, from + bounds.width * 4), y * bounds.width * 4)
  }
  return { bounds, rgba }
}

function filtered(input: Pixels, bounds: Bounds, radius: number, glow?: { base: Pixels; gain: number }): Pixels {
  const offsets = blurOffsets(radius)
  const src = input.bounds
  // Horizontal intermediate uses only final output columns and the source
  // rows (vertical convolution cannot affect any other row).
  const horizontal = new Float32Array(bounds.width * src.height * 4)
  for (let row = 0; row < src.height; row++) {
    for (let col = 0; col < bounds.width; col++) {
      const i = (row * bounds.width + col) * 4
      for (let k = 0; k < 5; k++) {
        const x = col + bounds.x - src.x + offsets[k]!
        if (x < 0 || x >= src.width) continue
        const j = (row * src.width + x) * 4
        const a = (input.rgba[j + 3]! / 255) * blurKernel[k]!
        horizontal[i]! += linear[input.rgba[j]!]! * a
        horizontal[i + 1]! += linear[input.rgba[j + 1]!]! * a
        horizontal[i + 2]! += linear[input.rgba[j + 2]!]! * a
        horizontal[i + 3]! += a
      }
    }
  }

  const rgba = new Uint8ClampedArray(bounds.width * bounds.height * 4)
  for (let row = 0; row < bounds.height; row++) {
    for (let col = 0; col < bounds.width; col++) {
      const i = (row * bounds.width + col) * 4
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let k = 0; k < 5; k++) {
        const y = row + bounds.y - src.y + offsets[k]!
        if (y < 0 || y >= src.height) continue
        const j = (y * bounds.width + col) * 4
        const w = blurKernel[k]!
        r += horizontal[j]! * w
        g += horizontal[j + 1]! * w
        b += horizontal[j + 2]! * w
        a += horizontal[j + 3]! * w
      }
      if (glow) {
        const opacity = Math.min(1, Math.max(r, g, b) * glow.gain)
        r = Math.min(r * glow.gain, 1)
        g = Math.min(g * glow.gain, 1)
        b = Math.min(b * glow.gain, 1)
        const px = col + bounds.x - glow.base.bounds.x
        const py = row + bounds.y - glow.base.bounds.y
        let baseAlpha = 0
        if (px >= 0 && py >= 0 && px < glow.base.bounds.width && py < glow.base.bounds.height) {
          const j = (py * glow.base.bounds.width + px) * 4
          const rgba = glow.base.rgba
          baseAlpha = rgba[j + 3]! / 255
          r += linear[rgba[j]!]! * baseAlpha
          g += linear[rgba[j + 1]!]! * baseAlpha
          b += linear[rgba[j + 2]!]! * baseAlpha
        }
        a = baseAlpha + opacity * (1 - baseAlpha)
      }
      rgba[i + 3] = a * 255
      if (rgba[i + 3]) {
        rgba[i] = encode(Math.min(r, a) / a)
        rgba[i + 1] = encode(Math.min(g, a) / a)
        rgba[i + 2] = encode(Math.min(b, a) / a)
      }
    }
  }
  return { bounds, rgba }
}

/** Runs on actual owner-issued straight sRGB data, not a DOM capture or a synthetic opaque copy. */
export function effectPixels(
  output: ReadableOutput,
  bytes: Uint8ClampedArray,
  chain: readonly SpatialLayerEffect[],
  fits: (size: ReadableOutput['size']) => boolean,
  canvas?: Bounds,
  emissive?: Uint8ClampedArray
): Pixels {
  const { bounds } = output
  if (
    output.size.pixelRatio !== 1 ||
    output.colorSpace !== 'srgb' ||
    output.alpha !== 'straight' ||
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) ||
    bytes.length !== bounds.width * bounds.height * 4 ||
    (emissive !== undefined && emissive.length !== bytes.length)
  )
    throw Object.assign(new Error(output.id + ': expected straight sRGB native pixel data'), {
      code: 'E_DOMAIN_LAYER_EFFECT'
    })

  const plan = spatialPasses(output, chain, fits, canvas, emissive !== undefined)
  let pixels: Pixels = { bounds, rgba: bytes }
  for (const pass of plan.passes) {
    const extent = pass.outputBounds
    if (!extent.width || !extent.height) return { bounds: extent, rgba: new Uint8ClampedArray() }
    if (pass.effect.kind === 'crop') pixels = cut(pixels, extent)
    else if (pass.effect.kind === 'blur' && pass.readFootprintPx)
      pixels = filtered(pixels, extent, pass.readFootprintPx)
    else if (pass.effect.kind === 'glow' && pass.effect.gain) {
      const light = { bounds, rgba: emissive! }
      const source = pass.sourceClip ? cut(light, intersectLayerBounds(bounds, pass.sourceClip)) : light
      pixels = filtered(source, extent, pass.readFootprintPx, { base: pixels, gain: pass.effect.gain })
    }
  }
  return pixels
}
