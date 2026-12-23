import type { Vec3 } from '@framegantry/schema'
import { createAtmosphere } from './atmosphere.ts'
import { fieldRegistry, type NoiseField } from './periodic-noise.ts'

type RGB = Readonly<Vec3>
type Sky = {
  width: number
  zenith: RGB
  horizon: RGB
  horizonWidthDeg?: number
  ground: RGB
  sun: { elevation: number; azimuth: number; radiusDeg: number; disc: RGB; halo: RGB }
  clouds?: {
    seed: number
    coverage: number
    scale: number
    azimuth: number
    stretch: number
    color: RGB
    detail?: number
  }
}

function invalid(message: string): never {
  throw Error('E_SKY: ' + message)
}

function check(input: Sky) {
  if (!input || !Number.isInteger(input.width) || input.width < 128 || input.width > 2048 || input.width % 2)
    invalid('expected even panorama width 128..2048')
  const { sun, clouds, ground, zenith, horizon } = input
  if (
    input.horizonWidthDeg !== undefined &&
    !(Number.isFinite(input.horizonWidthDeg) && input.horizonWidthDeg > 0 && input.horizonWidthDeg <= 90)
  )
    invalid('expected horizon half width in (0, 90] degrees')
  if (
    !sun ||
    !Number.isFinite(sun.azimuth) ||
    !Number.isFinite(sun.elevation) ||
    Math.abs(sun.elevation) > 90 ||
    !(Number.isFinite(sun.radiusDeg) && sun.radiusDeg > 0 && sun.radiusDeg <= 90)
  )
    invalid('invalid sun angles')
  if (
    clouds !== undefined &&
    (!clouds ||
      !Number.isSafeInteger(clouds.seed) ||
      !Number.isFinite(clouds.azimuth) ||
      !Number.isFinite(clouds.coverage) ||
      clouds.coverage < 0 ||
      clouds.coverage > 1 ||
      (clouds.detail !== undefined && (!Number.isFinite(clouds.detail) || clouds.detail < 0 || clouds.detail > 1)) ||
      !Number.isFinite(clouds.scale) ||
      clouds.scale <= 0 ||
      clouds.scale > 128 ||
      !Number.isFinite(clouds.stretch) ||
      clouds.stretch < 1)
  )
    invalid('invalid cloud layer')
  for (const rgb of [sun.disc, sun.halo, zenith, horizon, ground, ...(clouds ? [clouds.color] : [])]) {
    if (!Array.isArray(rgb) || rgb.length !== 3 || [...rgb].some((v) => !Number.isFinite(v) || v < 0 || v > 65504))
      invalid('expected nonnegative linear RGB in half float range')
  }
}

// 在云层的局部风轴上扰动坐标，再斜向叠加细纹。远处纵向投影压缩，
// 用全景纹素在云层上的足迹逐步舍去高频，减少地平线处的摩尔纹。
function wisps(field: NoiseField, u: number, v: number, broad: number, footprint: number) {
  const flow = field.sampleAt([u * 0.72 + v * 0.51, v * 0.72 - u * 0.51, 0.85])
  const eddies = field.sampleAt([u * 2.1 - v * 1.7, v * 2.1 + u * 1.7, 0.48]) - 0.5
  const a = u + (flow - 0.5) * 0.42 + eddies * 0.27
  const b = v + (broad - 0.5) * 0.19 - eddies * 0.13
  const body = field.sampleAt([a, b, 0.31 + (flow - 0.5) * 0.35])
  let signal = (body - 0.5) * 0.98 + (flow - 0.5) * 0.76
  for (let frequency = 3.7, weight = 0.49; frequency < 50; frequency *= 2.27, weight *= 0.88) {
    const unresolved = footprint * frequency * 2
    if (unresolved >= 1) break
    const value = field.sampleAt([(a * 0.8 + b * 0.6) * frequency, (b * 0.8 - a * 0.6) * frequency, 0.17 + eddies])
    signal += (value - 0.5) * weight * (1 - unresolved * unresolved)
  }
  return 0.5 + signal
}

function bake(T: any, input: Sky, direction: RGB, field?: NoiseField) {
  const { width, zenith, horizon, ground, sun, clouds } = input
  const height = width / 2
  const pixels = new Uint16Array(width * height * 4)
  const { toHalfFloat: half } = T.DataUtils
  const { smoothstep, lerp, degToRad } = T.MathUtils
  const radius = degToRad(sun.radiusDeg)
  const halfWidth = input.horizonWidthDeg
  const rotation = degToRad((clouds?.azimuth ?? 0) % 360)
  const east = Math.sin(rotation),
    north = Math.cos(rotation)
  const footprint = Math.PI / width
  const [sx, sy, sz] = direction
  // Three 经纬方向：U=.5 指向 +X，U=.75 指向 +Z，V 从南极扫到北极。
  for (let j = 0; j < height; j++) {
    const latitude = ((j + 0.5) / height - 0.5) * Math.PI
    const y = Math.sin(latitude),
      horizontal = Math.cos(latitude)
    const fade = smoothstep(y, -0.075, 0)
    const t =
      halfWidth === undefined
        ? 1 - Math.exp(-Math.max(0, y) * 4.5)
        : 1 - Math.exp(-Math.LN2 * ((Math.max(0, latitude) * (180 / Math.PI)) / halfWidth) ** 2)
    for (let i = 0; i < width; i++) {
      const longitude = ((i + 0.5) / width - 0.5) * Math.PI * 2
      const x = horizontal * Math.cos(longitude),
        z = horizontal * Math.sin(longitude)
      const angle = Math.acos(Math.max(-1, Math.min(1, x * sx + y * sy + z * sz)))
      const disc =
        (1 - smoothstep(angle, radius - footprint, radius + footprint)) * Math.min(1, (radius / footprint) ** 2)
      const halo = Math.exp(-3.8 * angle)
      let cloud = 0
      if (clouds && field && y > 0) {
        // 用方向和有限高度投影云层，避免极点或经度接缝两侧取到不同随机值。
        const frequency = clouds.scale / (y + 0.14)
        const u = ((x * east + z * north) * frequency) / clouds.stretch,
          v = (x * north - z * east) * frequency
        const broad = field.sampleAt([u, v, 0.31])
        const detail = clouds.detail ?? 0
        let opacity = 0
        if (detail < 1) {
          const noise = broad * 0.73 + field.sampleAt([u * 2.8, v * 2.8, 0.67]) * 0.27
          opacity = smoothstep(noise + clouds.coverage, 0.86, 1.14)
        }
        if (detail > 0) {
          // 投影半径为 cos(latitude)/(y+.14)。取经纬两轴局部放大率的几何平均，
          // 兼顾远云沿水平方向仍可分辨的纹理与径向压缩。
          const spacing =
            2 * footprint * frequency * Math.sqrt((horizontal * (1 + y * 0.14)) / (y + 0.14) / clouds.stretch)
          const density = Math.max(0, wisps(field, u, v, broad, spacing) + clouds.coverage - 0.94)
          opacity = lerp(opacity, 1 - Math.exp(-6 * density), detail)
        }
        cloud = smoothstep(y, 0, 0.085) * opacity
      }
      const p = (j * width + i) * 4
      for (let k = 0; k < 3; k++) {
        const clear = lerp(horizon[k], zenith[k], t) + sun.halo[k]! * halo + sun.disc[k]! * disc
        const radiance = lerp(ground[k], lerp(clear, clouds?.color[k] ?? clear, cloud), fade)
        if (!Number.isFinite(radiance) || radiance > 65504) invalid('radiance exceeds half float range')
        pixels[p + k] = half(radiance)
      }
      pixels[p + 3] = half(1)
    }
  }
  return pixels
}

export function mountedSky(T: any, retain?: (resource: { dispose(): void }) => void) {
  return (input: Sky) => {
    if (!retain) invalid('expected mounted owner')
    check(input)
    const { sun, clouds, width } = input
    const { sunDirection } = createAtmosphere({ sun: { elevation: sun.elevation, azimuth: sun.azimuth % 360 } })
    const field = clouds?.coverage
      ? fieldRegistry(T, retain).noise3d({ seed: clouds.seed, size: 48, cells: 3, octaves: 4, gain: 0.59 })
      : undefined
    let pixels: Uint16Array
    try {
      pixels = bake(T, input, sunDirection, field)
    } finally {
      field?.dispose()
    }
    const texture = new T.DataTexture(pixels, width, width / 2, T.RGBAFormat, T.HalfFloatType)
    texture.mapping = T.EquirectangularReflectionMapping
    texture.wrapS = T.RepeatWrapping
    texture.magFilter = texture.minFilter = T.LinearFilter
    texture.colorSpace = T.LinearSRGBColorSpace
    texture.needsUpdate = true
    try {
      retain(texture)
      return { texture, sunDirection }
    } catch (error) {
      texture.dispose()
      throw error
    }
  }
}
