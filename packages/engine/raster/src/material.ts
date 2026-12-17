import { firstContourSample, prepareContourSpans } from '@framegantry/det'
import { depthFragments, DEPTH_CONTACT_RADIUS } from './depth-fragments.ts'
import { prepareRelief, type Relief } from './relief.ts'
import { prepareCoats, type Coat } from './coats.ts'
import { parseHex } from './color.ts'
import { bytesOf, createImage, RasterError, type RasterImage } from './image.ts'
import { COVERAGE_BYTE_LIMIT, coveragePeakBytes } from './polygon.ts'

type Point = readonly [number, number]
type Polygon = readonly Point[]
type RgbOffset = readonly [number, number, number]

export interface MaterialLayer {
  id?: string
  contour: Polygon
  /** 所有遮罩相交，所有开口从覆盖中扣除。 */
  clips?: readonly Polygon[]
  clipTo?: string
  openings?: readonly Polygon[]
  /** 按等距色标插值。方向使用本层包围盒内的归一化空间。 */
  colors: readonly string[]
  materialSpace?: Polygon
  direction?: Point
  /** 在材质包围盒内从中心到椭圆边缘插值。 */
  gradient?: 'linear' | 'radial'
  relief?: Relief
  coats?: readonly Coat[]
  /** Internal projected material frame, produced by a single authoring surface for all layers. */
  projection?: (
    x: number,
    y: number
  ) => {
    point: Point
    depth: number
    normal: readonly [number, number, number]
    inverseY?: Point
  }
  projectionLight?: Point
  materialEllipse?: { center: Point; radius: number; innerRadius?: number }
  opacity?: number
  contactShadow?: { from: string; radius: number; strength: number }
  light?: { direction: Point; from: RgbOffset; to: RgbOffset }
}

export interface MaterialScene {
  width: number
  height: number
  /** 从后到前。默认透明底。 */
  layers: readonly MaterialLayer[]
  background?: string
  subsamples?: 1 | 2 | 4 | 8
  depthContact?: number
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

// Retain only row spans, not full masks. Placement, clipping, and material
// remain separate: equal contour bytes on the same lattice reuse crossings.
const sampleSpanLimit = 8192
const sampleSpanCache = new Map<string, { polygon: Polygon; spans: number[]; cost: number }>()
let retainedSampleSpans = 0

// 逐样本合成需要半开区间和精确的采样中心，整数填多边形会把边界向左偏一列。
function sampleMask(polygon: Polygon, stride: number, rows: number, scale: number, x0: number, y0: number): Uint8Array {
  const coverage = new Uint8Array(stride * rows)
  const key = JSON.stringify([stride, rows, scale, x0, y0, polygon.length, ...polygon[0]!])
  const cached = sampleSpanCache.get(key)
  if (cached?.polygon.every(([x, y], i) => Object.is(x, polygon[i]![0]) && Object.is(y, polygon[i]![1]))) {
    for (let i = 0; i < cached.spans.length; i += 2) coverage.fill(1, cached.spans[i], cached.spans[i + 1])
    sampleSpanCache.delete(key)
    sampleSpanCache.set(key, cached)
    return coverage
  }
  if (cached) {
    retainedSampleSpans -= cached.cost
    sampleSpanCache.delete(key)
  }
  const spans = prepareContourSpans([polygon], 'evenodd')
  const centerAt = (col: number) => x0 + (col + 0.5) / scale
  const baseCost = polygon.length * 2 + 64
  let ranges: number[] | undefined = baseCost <= sampleSpanLimit ? [] : undefined
  for (let row = 0; row < rows; row++) {
    const y = y0 + (row + 0.5) / scale
    if (
      !spans(y, (from, to) => {
        const start = firstContourSample(stride, from, centerAt, Math.ceil(from * scale - 0.5) - x0 * scale)
        const end = firstContourSample(stride, to, centerAt, Math.ceil(to * scale - 0.5) - x0 * scale)
        if (end <= start) return
        const beginSample = row * stride + start
        const endSample = row * stride + end
        coverage.fill(1, beginSample, endSample)
        if (ranges && baseCost + ranges.length + 2 <= sampleSpanLimit) ranges.push(beginSample, endSample)
        else ranges = undefined
      })
    )
      throw new RasterError('E_RASTER_POLY', 'material sample crossing is not representable')
  }
  if (ranges) {
    const cost = baseCost + ranges.length
    while (retainedSampleSpans + cost > sampleSpanLimit) {
      const oldest = sampleSpanCache.keys().next().value!
      retainedSampleSpans -= sampleSpanCache.get(oldest)!.cost
      sampleSpanCache.delete(oldest)
    }
    sampleSpanCache.set(key, { polygon: polygon.map(([x, y]) => [x, y]), spans: ranges, cost })
    retainedSampleSpans += cost
  }
  return coverage
}

// 双向扫描用 3/4 步长近似欧氏距离，开销与投影半径无关。
function shadowDistances(coverage: Uint8Array, stride: number): Float32Array {
  const field = Float32Array.from(coverage, (covered) => (covered ? 0 : Infinity))
  for (const step of [1, -1]) {
    const row = stride * step
    for (let i = step === 1 ? 0 : field.length - 1; i >= 0 && i < field.length; i += step) {
      const column = i % stride
      const previousColumn = step === 1 ? column > 0 : column < stride - 1
      const nextColumn = step === 1 ? column < stride - 1 : column > 0
      field[i] = Math.min(
        field[i]!,
        previousColumn ? (field[i - step] ?? Infinity) + 3 : Infinity,
        (field[i - row] ?? Infinity) + 3,
        previousColumn ? (field[i - row - step] ?? Infinity) + 4 : Infinity,
        nextColumn ? (field[i - row + step] ?? Infinity) + 4 : Infinity
      )
    }
  }
  return field
}

export function compositeMaterials(scene: MaterialScene): RasterImage {
  return renderMaterials(scene).image
}

/** 返回命名图层在每个输出像素中的可见 alpha 权重，顺序与 RGBA 像素一致。 */
export function inspectMaterials(
  scene: MaterialScene,
  layerId: string
): {
  image: RasterImage
  contribution: Float32Array
} {
  const result = renderMaterials(scene, layerId)
  return { image: result.image, contribution: result.contribution! }
}

function checkBudget(scene: MaterialScene, layerId?: string) {
  const { width, height, layers, subsamples = 4 } = scene
  if (![1, 2, 4, 8].includes(subsamples)) {
    throw new RasterError('E_RASTER_SUBSAMPLES', 'material subsamples must be 1, 2, 4 or 8')
  }
  const samples = coveragePeakBytes(width, height, subsamples)
  // 最多同时保留接收层和投影源的覆盖掩码，以及距离场。
  const maskBytes = layers.some((layer) => layer.contactShadow) ? 6 : 2
  const traceBytes = layerId === undefined ? 0 : Float32Array.BYTES_PER_ELEMENT
  const peakBytes =
    samples * (4 * Float64Array.BYTES_PER_ELEMENT + maskBytes + traceBytes) + width * height * (4 + traceBytes)
  if (peakBytes > COVERAGE_BYTE_LIMIT) {
    throw new RasterError('E_RASTER_MEMORY', 'material scene would need ' + peakBytes + ' bytes')
  }
  return samples
}

function polygonBounds(points: Polygon) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const [x, y] of points) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return { minX, minY, maxX, maxY }
}

function prepare(scene: MaterialScene, layerId?: string) {
  const { width, height, layers } = scene
  const named = new Map<string, number>()
  layers.forEach((layer, index) => {
    if (layer.id === undefined) return
    if (!layer.id || named.has(layer.id))
      throw new RasterError('E_RASTER_MATERIAL', 'layer IDs must be unique and nonempty')
    named.set(layer.id, index)
  })
  const tracked = layerId === undefined ? undefined : named.get(layerId)
  if (layerId !== undefined && tracked === undefined) {
    throw new RasterError('E_RASTER_MATERIAL', 'unknown layer for inspection: ' + layerId)
  }
  const projected = layers.some((layer) => layer.projection !== undefined)
  const depthContact = scene.depthContact ?? 0
  if (!(depthContact >= 0 && depthContact <= 1) || (depthContact && !projected && layers.length))
    throw new RasterError('E_RASTER_MATERIAL', 'depth contact requires projected layers and strength within [0,1]')
  if (projected && layers.some((layer) => typeof layer.projection !== 'function' || layer.contactShadow))
    throw new RasterError(
      'E_RASTER_MATERIAL',
      'a depth scene requires projection for every layer without painter-order contact shadows'
    )
  const prepared = layers.map((layer, index) => {
    const parent = layer.clipTo === undefined ? undefined : named.get(layer.clipTo)
    if (layer.clipTo !== undefined && (parent === undefined || parent >= index)) {
      throw new RasterError('E_RASTER_MATERIAL', 'clipTo needs an earlier layer: ' + layer.clipTo)
    }
    const shadow = layer.contactShadow
    const caster = shadow ? named.get(shadow.from) : undefined
    if (
      shadow &&
      (caster === undefined ||
        caster <= index ||
        !(shadow.radius > 0 && shadow.radius <= Math.hypot(width, height)) ||
        !(shadow.strength >= 0 && shadow.strength <= 1))
    ) {
      throw new RasterError(
        'E_RASTER_MATERIAL',
        'contact shadow needs a later layer, a positive radius within the canvas diagonal, and strength within [0, 1]'
      )
    }
    checkPolygon(layer.contour)
    if (layer.gradient !== undefined && layer.gradient !== 'linear' && layer.gradient !== 'radial')
      throw new RasterError('E_RASTER_MATERIAL', 'unknown gradient')
    if (layer.materialSpace) checkPolygon(layer.materialSpace)
    const ellipse = layer.materialEllipse
    if (
      ellipse &&
      (!ellipse.center.every(Number.isFinite) ||
        ellipse.center.length !== 2 ||
        !(ellipse.radius > (ellipse.innerRadius ?? 0)) ||
        !Number.isFinite(ellipse.radius) ||
        (ellipse.innerRadius ?? 0) < 0)
    )
      throw new RasterError('E_RASTER_MATERIAL', 'invalid radial material interval')
    for (const polygon of [...(layer.clips ?? []), ...(layer.openings ?? [])]) checkPolygon(polygon)
    if (!Array.isArray(layer.colors) || !layer.colors.length) {
      throw new RasterError('E_RASTER_MATERIAL', 'material needs at least one color stop')
    }
    const opacity = layer.opacity ?? 1
    if (!(opacity >= 0 && opacity <= 1)) throw new RasterError('E_RASTER_MATERIAL', 'opacity must fit within [0, 1]')
    const relief =
      layer.relief &&
      prepareRelief(layer.relief, Array.isArray(layer.coats) && layer.coats.some((c) => c?.waves !== undefined))
    if (layer.coats !== undefined && !relief)
      throw new RasterError('E_RASTER_MATERIAL', 'coats require relief coordinates')
    if (layer.relief && !relief) throw new RasterError('E_RASTER_MATERIAL', 'invalid relief frame or optical inputs')
    const light = layer.light
    if (
      light &&
      [light.from, light.to].some(
        (rgb) => rgb.length !== 3 || rgb.some((value) => !Number.isFinite(value) || Math.abs(value) > 255)
      )
    ) {
      throw new RasterError('E_RASTER_MATERIAL', 'light offsets must contain three finite channels within [-255, 255]')
    }
    const coverageBounds = polygonBounds(layer.contour)
    // Material space is not the visible contour. It is fixed for all tiles,
    // including tiles whose coverage is clipped or cut by an opening.
    const materialBounds = layer.materialSpace ? polygonBounds(layer.materialSpace) : coverageBounds
    const projectionLight = layer.projectionLight
    const azimuth = ((projectionLight?.[0] ?? 0) * Math.PI) / 180
    const altitude = ((projectionLight?.[1] ?? 90) * Math.PI) / 180
    const ray = [
      Math.cos(azimuth) * Math.cos(altitude),
      Math.sin(azimuth) * Math.cos(altitude),
      Math.sin(altitude)
    ] as const
    return {
      ray,
      ...coverageBounds,
      materialBounds,
      layer,
      index,
      caster,
      parent,
      colors: layer.colors.map(parseHex),
      coats: layer.coats === undefined ? undefined : prepareCoats(layer.coats),
      direction: axis(layer.direction ?? [0, 1]),
      relief,
      lightAxis: light ? axis(light.direction) : undefined,
      opacity
    }
  })
  const bg = parseHex(scene.background ?? '#00000000')
  return { prepared, bg, tracked, projected, depthContact }
}

function renderMaterials(scene: MaterialScene, layerId?: string) {
  const samples = checkBudget(scene, layerId)
  const plan = prepare(scene, layerId)
  return paint(plan, plan.prepared, 0, 0, scene.width, scene.height, scene.subsamples ?? 4, samples)
}

type Plan = ReturnType<typeof prepare>
function paint(
  { prepared, bg, tracked, projected, depthContact }: Plan,
  visible: Plan['prepared'],
  x0: number,
  y0: number,
  width: number,
  height: number,
  subsamples: number,
  samples: number
) {
  const alpha = bg.a / 255
  const buffer = new Float64Array(samples * 4)
  const trace = tracked === undefined ? undefined : new Float32Array(samples)
  const fragments = projected
    ? depthFragments(
        samples,
        COVERAGE_BYTE_LIMIT - samples * 38 - width * height * 4,
        depthContact ? { strength: depthContact, stride: width * subsamples, scale: subsamples } : undefined
      )
    : undefined
  for (let i = 0; i < buffer.length; i += 4) buffer.set([bg.r * alpha, bg.g * alpha, bg.b * alpha, alpha], i)
  const stride = width * subsamples
  const sampleRows = height * subsamples
  const mask = (polygon: Polygon) => sampleMask(polygon, stride, sampleRows, subsamples, x0, y0)
  const coverageOf = (entry: (typeof prepared)[number]) => {
    const coverage = mask(entry.layer.contour)
    const apply = (polygon: Polygon, keep: number) => {
      const cut = mask(polygon)
      for (let i = 0; i < samples; i++) if (cut[i] !== keep) coverage[i] = 0
    }
    const extras = (layer: MaterialLayer) => {
      for (const clip of layer.clips ?? []) apply(clip, 1)
      for (const opening of layer.openings ?? []) apply(opening, 0)
    }
    extras(entry.layer)
    for (let parent = entry.parent; parent !== undefined;) {
      const ancestor = prepared[parent]!
      apply(ancestor.layer.contour, 1)
      extras(ancestor.layer)
      parent = ancestor.parent
    }
    return coverage
  }
  const rgb = new Float64Array(3)
  for (const entry of visible) {
    const { layer, index, colors, direction, lightAxis, opacity, caster, relief, ray } = entry
    if (!opacity) continue
    const coverage = coverageOf(entry)
    const shadow = layer.contactShadow
    const source = caster === undefined ? undefined : prepared[caster]
    const distance =
      shadow && source?.opacity && source.colors.some((color) => color.a)
        ? shadowDistances(coverageOf(source), stride)
        : undefined
    const range = (shadow?.radius ?? 0) * subsamples * 3
    const { minX: left, minY: top, maxX: right, maxY: bottom } = entry.materialBounds
    if (left === right || top === bottom) continue
    const light = layer.light
    for (let sample = 0; sample < samples; sample++) {
      if (!coverage[sample]) continue
      const px = x0 + ((sample % stride) + 0.5) / subsamples
      const py = y0 + (Math.floor(sample / stride) + 0.5) / subsamples
      const placement = layer.projection?.(px, py)
      const materialX = placement?.point[0] ?? px
      const materialY = placement?.point[1] ?? py
      const u = (px - left) / (right - left) - 0.5
      const v = (py - top) / (bottom - top) - 0.5
      const ellipse = layer.materialEllipse
      const position =
        layer.gradient !== 'radial'
          ? 0.5 + u * direction[0] + v * direction[1]
          : ellipse
            ? (Math.hypot(materialX - ellipse.center[0], materialY - ellipse.center[1]) - (ellipse.innerRadius ?? 0)) /
              (ellipse.radius - (ellipse.innerRadius ?? 0))
            : 2 * Math.hypot(u, v)
      const level = clamp(position, 1) * (colors.length - 1)
      const low = colors[Math.floor(level)]!
      const high = colors[Math.ceil(level)]!
      const t = level % 1
      const lightT = lightAxis ? clamp(0.5 + u * lightAxis[0] + v * lightAxis[1], 1) : 0
      const local = relief?.(materialX, materialY)
      const n = placement?.normal
      const facing = n
        ? 0.52 + 0.58 * Math.max(0, (n[0] * ray[0] + n[1] * ray[1] + n[2] * ray[2]) / Math.hypot(...n))
        : 1
      const sourceAlpha = ((low.a + (high.a - low.a) * t) * opacity * (1 - (local?.transmit ?? 0))) / 255
      const shade =
        distance && shadow && distance[sample]! < range
          ? 1 - (1 - distance[sample]! / range) * shadow.strength * source!.opacity
          : 1
      const at = sample * 4
      for (const [c, channel] of (['r', 'g', 'b'] as const).entries()) {
        rgb[c] = low[channel] + (high[channel] - low[channel]) * t
      }
      if (local && entry.coats) entry.coats(rgb, local, placement?.inverseY)
      for (let c = 0; c < 3; c++) {
        const shift = light ? light.from[c]! + (light.to[c]! - light.from[c]!) * lightT : 0
        const value = clamp((rgb[c]! + shift) * (local?.shade ?? 1), 255)
        rgb[c] = value * shade * facing
        if (!fragments) buffer[at + c] = rgb[c]! * sourceAlpha + buffer[at + c]! * (1 - sourceAlpha)
      }
      if (fragments && placement) {
        fragments.add(sample, placement.depth, index, sourceAlpha, rgb[0]!, rgb[1]!, rgb[2]!)
        continue
      }
      if (trace) trace[sample] = index === tracked ? sourceAlpha : trace[sample]! * (1 - sourceAlpha)
      buffer[at + 3] = sourceAlpha + buffer[at + 3]! * (1 - sourceAlpha)
    }
  }
  fragments?.paint(buffer, trace, tracked)
  const image = createImage(width, height)
  const contribution = trace ? new Float32Array(width * height) : undefined
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        weight = 0
      for (let sy = 0; sy < subsamples; sy++)
        for (let sx = 0; sx < subsamples; sx++) {
          const at = ((y * subsamples + sy) * stride + x * subsamples + sx) * 4
          r += buffer[at]!
          g += buffer[at + 1]!
          b += buffer[at + 2]!
          a += buffer[at + 3]!
          if (trace) weight += trace[at / 4]!
        }
      if (contribution) contribution[y * width + x] = weight / (subsamples * subsamples)
      if (a > 0) bytesOf(image).set([r / a, g / a, b / a, (a * 255) / (subsamples * subsamples)], (y * width + x) * 4)
    }
  return { image, contribution }
}

// 先排除轴向分离，再沿线段法向检验。长斜线不能把整个包围盒都标成精细区域。
function touches(poly: Polygon, x: number, y: number, right: number, bottom: number) {
  let a = poly[poly.length - 1]!
  for (const b of poly) {
    if (
      Math.max(a[0], b[0]) > x &&
      Math.min(a[0], b[0]) < right &&
      Math.max(a[1], b[1]) > y &&
      Math.min(a[1], b[1]) < bottom
    ) {
      const dx = b[0] - a[0],
        dy = b[1] - a[1]
      const distance = Math.abs(dx * (y + bottom - 2 * a[1]) - dy * (x + right - 2 * a[0]))
      if (distance <= Math.abs(dx) * (bottom - y) + Math.abs(dy) * (right - x)) return true
    }
    a = b
  }
  return false
}

/** 只分配一块采样缓冲。引用仍在整幅已校验的图层表中解析，离屏层也必须合法。 */
export function compositeTiled(scene: MaterialScene, adaptive = false) {
  const { width, height, subsamples = 2 } = scene
  if (coveragePeakBytes(width, height, 1) * 4 > COVERAGE_BYTE_LIMIT)
    throw new RasterError('E_RASTER_MEMORY', 'tiled output exceeds RGBA byte limit')
  if (![1, 2, 4, 8].includes(subsamples))
    throw new RasterError('E_RASTER_SUBSAMPLES', 'material subsamples must be 1, 2, 4 or 8')
  const plan = prepare(scene)
  const image = createImage(width, height),
    dest = bytesOf(image)
  const size = adaptive ? 32 : 64
  let tiles = 0,
    refined = 0,
    positions = 0
  for (let y = 0; y < height; y += size) {
    const bottom = Math.min(height, y + size)
    const neighbors = plan.depthContact ? DEPTH_CONTACT_RADIUS : 0
    const band = plan.prepared.filter((l) => l.minY < bottom + neighbors && l.maxY > y - neighbors)
    for (let x = 0; x < width; x += size) {
      const right = Math.min(width, x + size)
      const visible = band.filter((l) => l.minX < right + neighbors && l.maxX > x - neighbors)
      const edge = (p: Polygon) => touches(p, x, y, right, bottom)
      let margin = neighbors,
        fine = !adaptive || neighbors > 0
      for (const { layer } of visible) {
        // 距离场只影响半径内的像素，边缘块的扩展区不能采集画布外的投影源。
        if (layer.contactShadow) margin = Math.max(margin, Math.ceil(layer.contactShadow.radius))
        if (
          !fine &&
          (layer.contactShadow ||
            layer.clipTo !== undefined ||
            plan.projected ||
            edge(layer.contour) ||
            layer.clips?.some(edge) ||
            layer.openings?.some(edge))
        )
          fine = true
      }
      const left = Math.max(0, x - margin),
        top = Math.max(0, y - margin)
      const w = Math.min(width, right + margin) - left,
        h = Math.min(height, bottom + margin) - top
      const scale = fine ? subsamples : 1
      const samples = checkBudget({ width: w, height: h, layers: visible.map((v) => v.layer), subsamples: scale })
      const source = bytesOf(paint(plan, visible, left, top, w, h, scale, samples).image)
      for (let row = y; row < bottom; row++) {
        const offset = ((row - top) * w + x - left) * 4
        dest.set(source.subarray(offset, offset + 4 * (right - x)), (row * width + x) * 4)
      }
      tiles++
      if (scale > 1) refined++
      positions += samples
    }
  }
  return { image, tiles, refined, positions }
}
