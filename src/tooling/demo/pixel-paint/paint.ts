import { formPath, type PathCmd } from '../../../../packages/engine/authoring/src/geometry/path.ts'
import { paletteRamp } from '../../../../packages/engine/authoring/src/shading/ramp.ts'
import { COVERAGE_BYTE_LIMIT, coverageMask, coveragePeakBytes } from '../../../../packages/engine/raster/src/polygon.ts'
import { parseHex } from '../../../../packages/engine/raster/src/color.ts'
import { hslToRgb, mixRgb, rgbToHsl } from '../../../../packages/engine/authoring/src/shading/color.ts'

interface Shine {
  at: number
  slope: number
  width: number
  strength: number
}
type Tint = readonly [number, number, number]
export type TintField = { topLeft?: Tint; topRight?: Tint; bottomLeft?: Tint; bottomRight?: Tint; center?: Tint }
export type ToneEdge = { at: number; slope: number; softness: number; tint: Tint }

export interface ContourAdjustment {
  radius: number[]
  detail?: number[]
  edge?: number[]
  trim?: number[]
}

export interface Layer {
  path: PathCmd[]
  clip?: PathCmd[]
  knockouts?: PathCmd[][]
  contour?: ContourAdjustment
  clipContour?: ContourAdjustment
  ancestorClips?: { path: PathCmd[]; contour?: ContourAdjustment }[]
  color: string | readonly [string, string, string]
  samples?: number
  outline?: string
  outlineJoins?: Pick<Layer, 'path' | 'contour'>[]
  outlineStrength?: number
  feather?: number
  opacity?: number
  edgeSampling?: 'hard' | 'area'
  materialSampling?: 'area'
  contactShadow?: Pick<Layer, 'path' | 'contour'> & { opening?: PathCmd[]; width: number; strength: number }
  folds?: readonly { at: number; slope: number; width: number; depth: number }[]
  coveragePhase?: 'grid' | 'center'
  surface?: Surface
  materialDetails?: MaterialDetail[]
  materialPose?: MaterialPose
  coverageSamples?: 1 | 2 | 4 | 8
  shine?: Shine
  finish?: {
    across: number
    curve: number
    hueDrift: number
    rim: number
    falloff?: number
    spots?: Array<{ x: number; y: number; rx: number; ry: number; light: number; hue?: number }>
  }
  materialCoordinates?: (x: number, y: number) => readonly [number, number]
  tintField?: TintField
  toneEdge?: ToneEdge
  toneAlong?: { center: number; radius: number; tint: Tint }
}

type Outline = { x: number; y: number }[]

function adjustedOutline(points: Outline, adjustment?: ContourAdjustment): Outline {
  if (!adjustment) return points
  const { radius, detail, edge, trim } = adjustment
  const invalid = (ring: number[]) => ring.length < 3 || ring.some((value) => !Number.isFinite(value) || Math.abs(value) > .35)
  if (invalid(radius) || (detail && invalid(detail)) || (edge && invalid(edge)) || (trim && invalid(trim))) {
    throw new Error('Contour controls require at least three finite adjustments within ±0.35')
  }
  const minX = Math.min(...points.map(({ x }) => x))
  const maxX = Math.max(...points.map(({ x }) => x))
  const minY = Math.min(...points.map(({ y }) => y))
  const maxY = Math.max(...points.map(({ y }) => y))
  const centerX = (minX + maxX) / 2
  const centerY = (minY + maxY) / 2
  const width = Math.max(1e-6, maxX - minX)
  const height = Math.max(1e-6, maxY - minY)
  const ringAt = (angle: number, ring: number[]) => {
    const position = (angle / (Math.PI * 2) + 1) % 1 * ring.length
    const index = Math.floor(position)
    const fraction = position - index
    const t = fraction * fraction * (3 - 2 * fraction)
    return ring[index] * (1 - t) + ring[(index + 1) % ring.length] * t
  }
  // 先细分长直边，避免局部轮廓调整只能推开已有的路径端点。
  const sampled = detail || edge || trim ? points.flatMap((point, i) => {
    const next = points[(i + 1) % points.length]
    const count = Math.max(1, Math.ceil(Math.hypot((next.x - point.x) / width, (next.y - point.y) / height) * 42))
    return Array.from({ length: count }, (_, j) => ({
      x: point.x + (next.x - point.x) * j / count,
      y: point.y + (next.y - point.y) * j / count
    }))
  }) : points
  const arcLength = [0]
  let orientation = 0
  if (edge || trim) {
    for (const [i, point] of sampled.entries()) {
      const next = sampled[(i + 1) % sampled.length]
      arcLength.push(arcLength[i] + Math.hypot((next.x - point.x) / width, (next.y - point.y) / height))
      orientation += point.x * next.y - next.x * point.y
    }
  }
  return sampled.map(({ x, y }, i) => {
    const angle = Math.atan2((y - centerY) / height, (x - centerX) / width)
    const scale = 1 + ringAt(angle, radius) + (detail ? ringAt(angle, detail) : 0)
    const radialX = centerX + (x - centerX) * scale
    const radialY = centerY + (y - centerY) * scale
    if (!edge && !trim) return { x: radialX, y: radialY }
    const previous = sampled[(i + sampled.length - 1) % sampled.length]
    const next = sampled[(i + 1) % sampled.length]
    const dx = (next.x - previous.x) / width
    const dy = (next.y - previous.y) / height
    const length = Math.hypot(dx, dy) || 1
    const position = arcLength[i] / arcLength[sampled.length]
    const push = ((edge ? ringAt(position * Math.PI * 2, edge) : 0)
      + (trim ? ringAt(position * Math.PI * 2, trim) : 0)) * Math.sign(orientation)
    return { x: radialX + dy * push * width / length, y: radialY - dx * push * height / length }
  })
}

export interface Surface {
  columns: number
  rows: number
  controls: [number, number, number][]
}

export interface MaterialDetail {
  u: number
  v: number
  radiusU: number
  radiusV: number
  angle?: number
  hardness?: number
  tint: [number, number, number]
}

export interface MaterialPose {
  shiftU: number
  shiftV: number
  stretchU: number
  stretchV: number
  shear: number
}

export function detailWeight(u: number, v: number, detail: Omit<MaterialDetail, 'tint'>): number {
  const dx = u - detail.u
  const dy = v - detail.v
  const angle = detail.angle ?? 0
  const cosine = angle ? Math.cos(angle) : 1
  const sine = angle ? Math.sin(angle) : 0
  const distance = ((dx * cosine + dy * sine) / detail.radiusU) ** 2
    + ((-dx * sine + dy * cosine) / detail.radiusV) ** 2
  const hardness = detail.hardness ?? 0
  const falloff = Math.max(0, 1 - Math.max(0, distance - hardness) / (1 - hardness))
  return falloff ** 2
}

export interface MaterialContribution {
  layer: number
  u: number
  v: number
  weight: number
}

function compositeContribution(previous: MaterialContribution[] | undefined, item: MaterialContribution) {
  const visible = item.weight === 1 ? [] : (previous ?? []).map(({ weight, ...source }) =>
    ({ ...source, weight: weight * (1 - item.weight) })).filter(({ weight }) => weight > .001)
  visible.push(item)
  return visible
}

export function surfaceBasis(u: number, v: number, columns: number, rows: number): number[] {
  const x = Math.max(0, Math.min(columns - 1, u * (columns - 1)))
  const y = Math.max(0, Math.min(rows - 1, v * (rows - 1)))
  return Array.from({ length: columns * rows }, (_, i) =>
    Math.max(0, 1 - Math.abs(x - i % columns)) * Math.max(0, 1 - Math.abs(y - Math.floor(i / columns))))
}

interface PixelArt {
  width: number
  height: number
  background: string
  layers: Layer[]
  edgeSampling?: 'hard' | 'area'
  continuousColor?: boolean
  colorLighting?: { across: number; along: number; strength: number }
  coveragePhase?: 'grid' | 'center'
}

function areaMask(width: number, height: number, samples: number, points: Outline, phase: number) {
  return coverageMask(width * samples, height * samples,
    points.map(({ x, y }) => [x * samples - phase, y * samples - phase]), { subsamples: 1 }).coverage
}

function distanceToContour(points: { x: number; y: number }[], x: number, y: number): number {
  let nearest = Infinity
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lengthSquared = dx * dx + dy * dy
    const t = lengthSquared ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lengthSquared)) : 0
    nearest = Math.min(nearest, Math.hypot(x - a.x - t * dx, y - a.y - t * dy))
  }
  return nearest
}

export function paintPixels({ width, height, background, layers, edgeSampling = 'hard', coveragePhase = 'grid',
  continuousColor = false, colorLighting }: PixelArt, trace?: {
  owner: Int32Array; u: Float32Array; v: Float32Array; contributions?: MaterialContribution[][]
}) {
  const pixels = new Uint8ClampedArray(width * height * 4)
  const bg = parseHex(background)
  if (colorLighting && (
    !Number.isFinite(colorLighting.across) || Math.abs(colorLighting.across) > 1 ||
    !Number.isFinite(colorLighting.along) || Math.abs(colorLighting.along) > 1 ||
    !(colorLighting.strength >= 0 && colorLighting.strength <= 64)
  )) throw new Error('Color lighting direction must fit within [-1, 1] and strength within [0, 64]')
  for (let i = 0; i < pixels.length; i += 4) pixels.set([bg.r, bg.g, bg.b, 255], i)
  // 各层在同一套子像素样本上合成，最后再归并成像素块。
  const samples = 4
  const sampleCount = samples * samples
  const needsArea = layers.some((layer) => layer.materialSampling === 'area' ||
    (layer.edgeSampling ?? edgeSampling) === 'area')
  const areaChannels = needsArea ? coveragePeakBytes(width, height, samples) * 3 : 0
  const areaBytes = areaChannels * (continuousColor ? Float32Array.BYTES_PER_ELEMENT : 1)
  if (areaBytes > COVERAGE_BYTE_LIMIT) throw new Error('Area sampling exceeds the pixel buffer limit')
  const area = areaChannels ? (continuousColor ? new Float32Array(areaChannels) : new Uint8ClampedArray(areaChannels)) : undefined
  const flat = continuousColor && !area ? Float32Array.from(pixels) : pixels
  const samplesTrace = trace && area ? new Map<number, MaterialContribution[]>() : undefined
  if (area) for (let i = 0; i < area.length; i += 3) area.set([bg.r, bg.g, bg.b], i)

  for (const [layerIndex, layer] of layers.entries()) {
    const opacity = layer.opacity ?? 1
    if (!(opacity >= 0 && opacity <= 1)) throw new Error('Layer opacity must be within [0, 1]')
    if (opacity === 0) continue
    const shape = formPath({ cmds: layer.path, closed: true })
    const points = adjustedOutline(shape.points, layer.contour)
    const sampleMaterial = layer.materialSampling === 'area'
    const smoothEdge = sampleMaterial || (layer.edgeSampling ?? edgeSampling) === 'area'
    const phase = (layer.coveragePhase ?? coveragePhase) === 'center' ? .5 : 0
    const subsamples = smoothEdge ? samples : layer.coverageSamples ?? 1
    const toMask = (shape: Outline) => coverageMask(width, height,
      shape.map(({ x, y }) => [x - phase / subsamples, y - phase / subsamples]), { subsamples }).coverage
    const coverage = toMask(points)
    const joinedCoverage = layer.outline && layer.outlineJoins?.map(({ path, contour }) =>
      toMask(adjustedOutline(formPath({ cmds: path, closed: true }).points, contour)))
    const clipPoints = layer.clip
      ? adjustedOutline(formPath({ cmds: layer.clip, closed: true }).points, layer.clipContour) : undefined
    const clip = !smoothEdge && clipPoints ? toMask(clipPoints) : undefined
    const fillSamples = smoothEdge ? areaMask(width, height, samples, points, phase) : undefined
    const clipSamples = smoothEdge && clipPoints ? areaMask(width, height, samples, clipPoints, phase) : undefined
    const ancestorMasks = layer.ancestorClips?.map(({ path, contour }) => {
      const boundary = adjustedOutline(formPath({ cmds: path, closed: true }).points, contour)
      return smoothEdge ? areaMask(width, height, samples, boundary, phase) : toMask(boundary)
    })
    const knockouts = layer.knockouts?.map((path) => {
      const { points: hole } = formPath({ cmds: path, closed: true })
      return smoothEdge ? areaMask(width, height, samples, hole, phase) : toMask(hole)
    })
    const top = Math.min(...shape.points.map(({ y }) => y))
    const bottom = Math.max(...shape.points.map(({ y }) => y))
    const left = Math.min(...shape.points.map(({ x }) => x))
    const right = Math.max(...shape.points.map(({ x }) => x))
    const shadow = layer.contactShadow
    if (shadow && (!(shadow.width > 0 && shadow.width <= 1) || !(shadow.strength >= 0 && shadow.strength <= 1))) {
      throw new Error('Contact shadow width and strength must fit within [0, 1], with positive width')
    }
    const shadowPoints = shadow
      ? adjustedOutline(formPath({ cmds: shadow.path, closed: true }).points, shadow.contour) : undefined
    if (shadow?.opening && coveragePeakBytes(width, height, samples) * 2 > COVERAGE_BYTE_LIMIT) {
      throw new Error('Contact shadow sampling exceeds the pixel buffer limit')
    }
    const shadowCoverage = shadowPoints && shadow?.opening ? areaMask(width, height, samples, shadowPoints, phase) : undefined
    if (shadowCoverage && shadow?.opening) {
      const opening = areaMask(width, height, samples, formPath({ cmds: shadow.opening, closed: true }).points, phase)
      for (let i = 0; i < shadowCoverage.length; i++) if (opening[i]) shadowCoverage[i] = 0
    }
    const shadowWidth = shadow ? shadow.width * Math.min(right - left, bottom - top) : 0
    const shadowBounds = shadowPoints && {
      left: Math.min(...shadowPoints.map((p) => p.x)) - shadowWidth,
      right: Math.max(...shadowPoints.map((p) => p.x)) + shadowWidth,
      top: Math.min(...shadowPoints.map((p) => p.y)) - shadowWidth,
      bottom: Math.max(...shadowPoints.map((p) => p.y)) + shadowWidth
    }
    const shadowDistance = (x: number, y: number): number => {
      if (!shadowCoverage) return distanceToContour(shadowPoints!, x, y)
      const centerX = x * samples - .5 - phase
      const centerY = y * samples - .5 - phase
      const radius = shadowWidth * samples
      const stride = width * samples
      let nearest = radius * radius
      for (let row = Math.max(0, Math.ceil(centerY - radius));
        row <= Math.min(height * samples - 1, Math.floor(centerY + radius)); row++) {
        const dy = (row - centerY) ** 2
        if (dy >= nearest) continue
        for (let column = Math.max(0, Math.ceil(centerX - radius));
          column <= Math.min(stride - 1, Math.floor(centerX + radius)); column++) {
          const distance = (column - centerX) ** 2 + dy
          if (distance < nearest && shadowCoverage[row * stride + column]) nearest = distance
        }
      }
      return Math.sqrt(nearest) / samples
    }
    const feather = (layer.feather ?? 0) * Math.min(right - left, bottom - top)
    const color = layer.color
    const stops = continuousColor && typeof color !== 'string'
      ? color.map((hex) => { const { r, g, b } = parseHex(hex); return [r, g, b] as [number, number, number] }) : undefined
    const tones = typeof color === 'string'
      ? [parseHex(color)]
      : stops ? [] : paletteRamp({
        from: color[0], to: color[2], steps: 3, derivesFrom: 'demo.layer',
        bands: [{ axis: 'y', samples: layer.samples ?? 16,
          stops: [{ at: 0, color: color[0] }, { at: 0.5, color: color[1] }, { at: 1, color: color[2] }] }]
      }).bands[0].colors.map(parseHex)
    const outline = layer.outline ? parseHex(layer.outline) : undefined
    const tintField = layer.tintField
    const controls = tintField
      ? [tintField.topLeft, tintField.topRight, tintField.bottomLeft, tintField.bottomRight, tintField.center] : undefined
    const toneEdge = layer.toneEdge
    const toneAlong = layer.toneAlong
    if (layer.folds?.some(({ at, slope, width, depth }) =>
      !(at >= 0 && at <= 1 && Math.abs(slope) <= 1 && width > 0 && width <= 1 && Math.abs(depth) <= 1))) {
      throw new Error('Fabric fold parameters are outside their permitted range')
    }
    if (toneAlong && (!(toneAlong.center >= 0 && toneAlong.center <= 1)
      || !(toneAlong.radius > 0 && toneAlong.radius <= 1))) {
      throw new Error('Material tone along needs center within [0, 1] and radius within (0, 1]')
    }
    if (toneEdge && (!(toneEdge.at >= 0 && toneEdge.at <= 1) || !(Math.abs(toneEdge.slope) <= 1)
      || !(toneEdge.softness >= 0 && toneEdge.softness <= 1))) {
      throw new Error('Material tone edge position, slope and softness are outside their permitted range')
    }
    if ([...(controls ?? []), toneEdge?.tint, toneAlong?.tint].some((tint) => tint?.some((value, component) =>
      !Number.isFinite(value) || Math.abs(value) > (component === 0 ? 180 : 1)))) {
      throw new Error('Material tint shifts must be finite and fit the HSL component ranges')
    }
    const shadeAt = (x: number, y: number, edge: boolean) => {
      const [u, v] = layer.materialCoordinates?.(x, y) ?? [
        (x - left) / Math.max(1, right - left), (y - top) / Math.max(1, bottom - top)
      ]
      const pose = layer.materialPose
      const materialU = pose ? .5 + (u - .5) * pose.stretchU + (v - .5) * pose.shear + pose.shiftU : u
      const materialV = pose ? .5 + (v - .5) * pose.stretchV + pose.shiftV : v
      const shine = layer.shine
      const band = shine ? Math.max(0, 1 - Math.abs(v - shine.at - shine.slope * (u - 0.5)) / shine.width) : 0
      const finish = layer.finish
      let light = (1 - v) * (finish?.falloff ?? .76) + band * (shine?.strength ?? 0)
      let hue = 0
      if (finish) {
        const center = u - 0.5
        light += finish.across * center + finish.curve * (0.25 - center * center) * 4
        light += finish.rim * (Math.abs(center) * 2) ** 3
        hue = finish.hueDrift * center
        for (const spot of finish.spots ?? []) {
          const distance = ((u - spot.x) / spot.rx) ** 2 + ((v - spot.y) / spot.ry) ** 2
          const weight = Math.max(0, 1 - distance)
          light += spot.light * weight
          hue += (spot.hue ?? 0) * weight
        }
      }
      // 相邻的亮面与背光面共享一条折线，离开折线后平滑回到原材质。
      for (const fold of layer.folds ?? []) {
        const distance = (materialU - fold.at - (materialV - .5) * fold.slope) / fold.width
        if (Math.abs(distance) < 1) {
          const profile = 1 - distance * distance
          light += fold.depth * distance * profile * profile
        }
      }
      const tone = Math.min(1, Math.max(0, light))
      const swatch = tones[Math.round(tone * (tones.length - 1))]
      const [r, g, b] = stops ? (tone < .5
        ? mixRgb(stops[0], stops[1], tone * 2)
        : mixRgb(stops[1], stops[2], tone * 2 - 1))
        : [swatch.r, swatch.g, swatch.b]
      const hsl = hue || controls || toneEdge || toneAlong ? rgbToHsl([r, g, b]) : undefined
      let hueShift = 0
      let saturationShift = 0
      let lightShift = 0
      if (controls) {
        const weights = surfaceBasis(materialU, materialV, 2, 2)
        weights.push(Math.max(0, 1 - 2 * Math.abs(materialU - .5))
          * Math.max(0, 1 - 2 * Math.abs(materialV - .5)))
        for (const [index, tint] of controls.entries()) {
          if (tint) {
            hueShift += tint[0] * weights[index]
            saturationShift += tint[1] * weights[index]
            lightShift += tint[2] * weights[index]
          }
        }
      }
      if (toneEdge) {
        const distance = toneEdge.at + (materialU - .5) * toneEdge.slope - materialV
        const weight = toneEdge.softness === 0 ? Number(distance >= 0)
          : Math.max(0, Math.min(1, .5 + distance / toneEdge.softness))
        hueShift += toneEdge.tint[0] * weight
        saturationShift += toneEdge.tint[1] * weight
        lightShift += toneEdge.tint[2] * weight
      }
      if (toneAlong) {
        const t = Math.max(0, 1 - Math.abs(materialV - toneAlong.center) / toneAlong.radius)
        const weight = t * t * (3 - 2 * t)
        hueShift += toneAlong.tint[0] * weight
        saturationShift += toneAlong.tint[1] * weight
        lightShift += toneAlong.tint[2] * weight
      }
      const fill = hsl ? hslToRgb(hsl.h + hue + hueShift,
        Math.max(0, Math.min(1, hsl.s + saturationShift)), Math.max(0, Math.min(1, hsl.l + lightShift))) : [r, g, b]
      const alpha = opacity * (feather ? Math.min(1, distanceToContour(points, x, y) / feather) : 1)
      if (edge && outline) {
        const strength = layer.outlineStrength ?? 1
        fill[0] += (outline.r - fill[0]) * strength
        fill[1] += (outline.g - fill[1]) * strength
        fill[2] += (outline.b - fill[2]) * strength
      }
      if (layer.surface) {
        const { columns, rows, controls } = layer.surface
        const weights = surfaceBasis(materialU, materialV, columns, rows)
        for (let c = 0; c < 3; c++) {
          const adjustment = controls.reduce((sum, point, k) => sum + point[c] * weights[k], 0)
          fill[c] = Math.max(0, Math.min(255, fill[c] + adjustment))
        }
      }
      if (colorLighting) {
        const { across, along, strength } = colorLighting
        const u = 2 * Math.max(0, Math.min(1, materialU)) - 1
        const v = 2 * Math.max(0, Math.min(1, materialV)) - 1
        const key = u * across + v * along
        const fillLight = -u * along + v * across
        fill[0] += strength * (key * .56 + fillLight * .35)
        fill[1] += strength * (key * .17 + fillLight * .55)
        fill[2] += strength * (-key * .58 + fillLight * .27)
        for (let c = 0; c < 3; c++) fill[c] = Math.max(0, Math.min(255, fill[c]))
      }
      if (layer.materialDetails) {
        for (const detail of layer.materialDetails) {
          const weight = detailWeight(materialU, materialV, detail)
          for (let c = 0; c < 3; c++) fill[c] += detail.tint[c] * weight
        }
        for (let c = 0; c < 3; c++) fill[c] = Math.max(0, Math.min(255, fill[c]))
      }
      if (shadow && shadowBounds && shadowWidth > 0 &&
        x >= shadowBounds.left && x <= shadowBounds.right && y >= shadowBounds.top && y <= shadowBounds.bottom) {
        const t = Math.max(0, 1 - shadowDistance(x, y) / shadowWidth)
        const shade = 1 - shadow.strength * t * t * (3 - 2 * t)
        for (let c = 0; c < 3; c++) fill[c] *= shade
      }
      return { fill, alpha, materialU, materialV }
    }
    const border = smoothEdge ? 0 : 1
    for (let y = border; y < height - border; y++) {
      for (let x = border; x < width - border; x++) {
        const i = y * width + x
        if (smoothEdge ? coverage[i] === 0 : coverage[i] < .5 || (clip && clip[i] < .5)) continue
        if (!smoothEdge && knockouts?.some((mask) => mask[i] >= .5)) continue
        if (!smoothEdge && ancestorMasks?.some((mask) => mask[i] < .5)) continue
        const edge = Boolean(outline && [i - 1, i + 1, i - width, i + width].some((n) =>
          coverage[n] < .5 && (!joinedCoverage || joinedCoverage.every((mask) => !(mask[n] >= .5)))))
        const center = sampleMaterial ? undefined : shadeAt(x + .5, y + .5, edge)
        if (area) {
          for (let sy = 0; sy < samples; sy++) {
            for (let sx = 0; sx < samples; sx++) {
              const index = (y * samples + sy) * width * samples + x * samples + sx
              if ((fillSamples && !fillSamples[index]) || (clipSamples && !clipSamples[index])) continue
              if (smoothEdge && knockouts?.some((mask) => mask[index])) continue
              if (smoothEdge && ancestorMasks?.some((mask) => !mask[index])) continue
              const { fill, alpha, materialU, materialV } = center ??
                shadeAt(x + (sx + .5 + phase) / samples, y + (sy + .5 + phase) / samples, edge)
              if (samplesTrace && alpha > 0) samplesTrace.set(index, compositeContribution(samplesTrace.get(index),
                { layer: layerIndex, u: materialU, v: materialV, weight: alpha }))
              for (let c = 0; c < 3; c++) area[index * 3 + c] += (fill[c] - area[index * 3 + c]) * alpha
            }
          }
          continue
        }
        if (!center) throw new Error('Area material sampling requires an area buffer')
        const { fill, alpha, materialU, materialV } = center
        if (trace && alpha > 0) {
          trace.owner[i] = alpha === 1 ? layerIndex : -1
          trace.u[i] = materialU
          trace.v[i] = materialV
          if (trace.contributions) trace.contributions[i] = compositeContribution(trace.contributions[i],
            { layer: layerIndex, u: materialU, v: materialV, weight: alpha })
        }
        const pixel = i * 4
        for (let channel = 0; channel < 3; channel++) {
          flat[pixel + channel] += (fill[channel] - flat[pixel + channel]) * alpha
        }
      }
    }
  }
  if (area) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const visible = samplesTrace ? new Map<number, MaterialContribution>() : undefined
      if (samplesTrace && visible && trace) {
        for (let sy = 0; sy < samples; sy++) for (let sx = 0; sx < samples; sx++) {
          const index = (y * samples + sy) * width * samples + x * samples + sx
          for (const item of samplesTrace.get(index) ?? []) {
            const weight = item.weight / sampleCount
            const current = visible.get(item.layer) ?? { layer: item.layer, u: 0, v: 0, weight: 0 }
            current.u += item.u * weight
            current.v += item.v * weight
            current.weight += weight
            visible.set(item.layer, current)
          }
        }
        const items = [...visible.values()].sort((a, b) => a.layer - b.layer).map((item) =>
          ({ ...item, u: item.u / item.weight, v: item.v / item.weight }))
        const pixel = y * width + x
        const last = items.at(-1)
        trace.owner[pixel] = last?.weight === 1 ? last.layer : -1
        trace.u[pixel] = last?.u ?? 0
        trace.v[pixel] = last?.v ?? 0
        if (trace.contributions) trace.contributions[pixel] = items
      }
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let sy = 0; sy < samples; sy++) for (let sx = 0; sx < samples; sx++) {
          sum += area[((y * samples + sy) * width * samples + x * samples + sx) * 3 + c]
        }
        pixels[(y * width + x) * 4 + c] = sum / sampleCount
      }
    }
  }
  if (flat !== pixels) pixels.set(flat)
  return { width, height, pixels }
}
