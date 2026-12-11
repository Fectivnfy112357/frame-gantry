import { parseHex } from './color.ts'
import { createImage, RasterError, type RasterImage } from './image.ts'
import { COVERAGE_BYTE_LIMIT, coverageMask, coveragePeakBytes } from './polygon.ts'

type Point = readonly [number, number]
type Polygon = readonly Point[]
type RgbOffset = readonly [number, number, number]

export interface MaterialLayer {
  contour: Polygon
  /** 所有遮罩相交，所有开口从覆盖中扣除。 */
  clips?: readonly Polygon[]
  openings?: readonly Polygon[]
  /** 按等距色标插值。方向使用本层包围盒内的归一化空间。 */
  colors: readonly string[]
  direction?: Point
  opacity?: number
  light?: { direction: Point; from: RgbOffset; to: RgbOffset }
}

export interface MaterialScene {
  width: number
  height: number
  /** 从后到前。默认透明底。 */
  layers: readonly MaterialLayer[]
  background?: string
  subsamples?: 1 | 2 | 4 | 8
}

function checkPolygon(polygon: Polygon) {
  if (
    !Array.isArray(polygon) ||
    polygon.length < 3 ||
    polygon.some((point) => !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))
  ) {
    throw new RasterError('E_RASTER_POLY', 'material polygon needs at least three finite [x, y] points')
  }
}

function axis(direction: Point): Point {
  const [x, y] = direction
  const extent = Math.abs(x) + Math.abs(y)
  if (direction.length !== 2 || !Number.isFinite(extent) || extent === 0) {
    throw new RasterError('E_RASTER_MATERIAL', 'material direction must be a finite, nonzero pair')
  }
  return [x / extent, y / extent]
}

function clamp(value: number, max: number): number {
  return Math.max(0, Math.min(max, value))
}

export function compositeMaterials(scene: MaterialScene): RasterImage {
  const { width, height, layers, subsamples = 4 } = scene
  if (![1, 2, 4, 8].includes(subsamples)) {
    throw new RasterError('E_RASTER_SUBSAMPLES', 'material subsamples must be 1, 2, 4 or 8')
  }
  const samples = coveragePeakBytes(width, height, subsamples)
  // 峰值包含浮点合成缓冲、保留的覆盖掩码和下一张掩码的扫描线工作区。
  const peakBytes = samples * (4 * Float64Array.BYTES_PER_ELEMENT + 9) + width * height * 4
  if (peakBytes > COVERAGE_BYTE_LIMIT) {
    throw new RasterError('E_RASTER_MEMORY', 'material scene would need ' + peakBytes + ' bytes')
  }
  const prepared = layers.map((layer) => {
    checkPolygon(layer.contour)
    for (const polygon of [...(layer.clips ?? []), ...(layer.openings ?? [])]) checkPolygon(polygon)
    if (!Array.isArray(layer.colors) || !layer.colors.length) {
      throw new RasterError('E_RASTER_MATERIAL', 'material needs at least one color stop')
    }
    const opacity = layer.opacity ?? 1
    if (!(opacity >= 0 && opacity <= 1)) throw new RasterError('E_RASTER_MATERIAL', 'opacity must fit within [0, 1]')
    const light = layer.light
    if (
      light &&
      [light.from, light.to].some(
        (rgb) => rgb.length !== 3 || rgb.some((value) => !Number.isFinite(value) || Math.abs(value) > 255)
      )
    ) {
      throw new RasterError('E_RASTER_MATERIAL', 'light offsets must contain three finite channels within [-255, 255]')
    }
    return {
      layer,
      colors: layer.colors.map(parseHex),
      direction: axis(layer.direction ?? [0, 1]),
      lightAxis: light ? axis(light.direction) : undefined,
      opacity
    }
  })
  const bg = parseHex(scene.background ?? '#00000000')
  const alpha = bg.a / 255
  const buffer = new Float64Array(samples * 4)
  for (let i = 0; i < buffer.length; i += 4) buffer.set([bg.r * alpha, bg.g * alpha, bg.b * alpha, alpha], i)
  const stride = width * subsamples
  const sampleRows = height * subsamples
  const mask = (polygon: Polygon) =>
    coverageMask(
      stride,
      sampleRows,
      polygon.map(([x, y]) => [x * subsamples - 0.5, y * subsamples - 0.5]),
      { subsamples: 1 }
    ).coverage
  for (const { layer, colors, direction, lightAxis, opacity } of prepared) {
    if (!opacity) continue
    const coverage = mask(layer.contour)
    for (const [polygons, keep] of [
      [layer.clips ?? [], 1],
      [layer.openings ?? [], 0]
    ] as const) {
      for (const polygon of polygons) {
        const cut = mask(polygon)
        for (let i = 0; i < samples; i++) if (cut[i] !== keep) coverage[i] = 0
      }
    }
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (const [x, y] of layer.contour) {
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    if (left === right || top === bottom) continue
    const light = layer.light
    for (let sample = 0; sample < samples; sample++) {
      if (!coverage[sample]) continue
      const u = (((sample % stride) + 0.5) / subsamples - left) / (right - left) - 0.5
      const v = ((Math.floor(sample / stride) + 0.5) / subsamples - top) / (bottom - top) - 0.5
      const level = clamp(0.5 + u * direction[0] + v * direction[1], 1) * (colors.length - 1)
      const low = colors[Math.floor(level)]!
      const high = colors[Math.ceil(level)]!
      const t = level % 1
      const lightT = lightAxis ? clamp(0.5 + u * lightAxis[0] + v * lightAxis[1], 1) : 0
      const sourceAlpha = ((low.a + (high.a - low.a) * t) * opacity) / 255
      const at = sample * 4
      for (const [c, channel] of (['r', 'g', 'b'] as const).entries()) {
        const shift = light ? light.from[c]! + (light.to[c]! - light.from[c]!) * lightT : 0
        const value = clamp(low[channel] + (high[channel] - low[channel]) * t + shift, 255)
        buffer[at + c] = value * sourceAlpha + buffer[at + c]! * (1 - sourceAlpha)
      }
      buffer[at + 3] = sourceAlpha + buffer[at + 3]! * (1 - sourceAlpha)
    }
  }
  const image = createImage(width, height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let sy = 0; sy < subsamples; sy++)
        for (let sx = 0; sx < subsamples; sx++) {
          const at = ((y * subsamples + sy) * stride + x * subsamples + sx) * 4
          r += buffer[at]!
          g += buffer[at + 1]!
          b += buffer[at + 2]!
          a += buffer[at + 3]!
        }
      if (a > 0) image.data.set([r / a, g / a, b / a, (a * 255) / (subsamples * subsamples)], (y * width + x) * 4)
    }
  return image
}
