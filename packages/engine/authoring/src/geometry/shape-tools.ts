import { bisectLeft } from 'd3-array'
import { rngStream } from '@framegantry/det'
import { fail } from '../errors.ts'
import { assertPoly, dist, signedArea, type Poly, type Pt } from '../types.ts'
import { preparePath } from './spline.ts'
import { fitContours } from './contour-fit.ts'

interface RingPair {
  from: Poly
  to: Poly
  count?: number
  hole?: boolean
  anchor?: readonly [number, number]
  collapse?: Pt
}

function geometryError(path: string, message: string): never {
  return fail('E_AUTHORING_MORPH', path, message)
}
function canonical(points: Poly, hole: boolean, index: number | undefined, path: string) {
  const ring = assertPoly(points, path, 'E_AUTHORING_MORPH')
  const origin = ring[0]!
  if (dist(origin, ring.at(-1)!) === 0) ring.pop()
  const area = signedArea(ring.map((p) => ({ x: p.x - origin.x, y: p.y - origin.y })))
  if (!Number.isFinite(area) || area === 0) geometryError(path, 'expected a nondegenerate ring')
  if (index !== undefined && (!Number.isSafeInteger(index) || index < 0 || index >= ring.length))
    geometryError(path, 'invalid feature anchor')
  let start = index ?? 0
  if (index === undefined)
    for (let i = 1; i < ring.length; i++) {
      const p = ring[i]!,
        s = ring[start]!
      if (p.x < s.x || (p.x === s.x && p.y < s.y)) start = i
    }
  // 先固定接缝，绕向反转不应使锚点滑移。
  const reverse = hole ? area > 0 : area < 0
  const direction = reverse ? -1 : 1
  return ring.map((_, i) => ring[(start + i * direction + ring.length) % ring.length]!)
}

function prepareMorph(pairs: readonly RingPair[]) {
  if (!Array.isArray(pairs) || !pairs.length) geometryError('/rings', 'expected explicit source/target pairs')
  const prepared = pairs.map((pair: RingPair, index) => {
    const path = '/rings/' + index
    if (!Array.isArray(pair?.from) || !Array.isArray(pair?.to) || (!pair.from.length && !pair.to.length))
      geometryError(path, 'missing source or target')
    const { from, to, anchor, collapse, hole = false, count = Math.max(from.length, to.length) } = pair
    const shrinking = !from.length || !to.length
    if (!Number.isSafeInteger(count) || count < 3 || count > 0xffffffff || typeof hole !== 'boolean')
      geometryError(path, 'invalid sample count or winding')
    if (
      shrinking !== !!collapse ||
      (shrinking && (!Number.isFinite(collapse?.x) || !Number.isFinite(collapse?.y) || anchor))
    )
      geometryError(path, 'provide a collapse point only for an empty endpoint')
    if (anchor !== undefined && (!Array.isArray(anchor) || anchor.length !== 2 || !anchor.every(Number.isSafeInteger)))
      geometryError(path, 'expected two feature indices')
    function sample(ring: Poly, feature?: number) {
      if (!ring.length) return Array.from({ length: count }, () => ({ ...collapse! }))
      const line = preparePath({ spline: { closed: true, points: canonical(ring, hole, feature, path) } })
      return Array.from({ length: count }, (_, i) => line.at(i / count).position)
    }
    const a = sample(from, anchor?.[0]),
      b = sample(to, anchor?.[1])
    let best = Infinity,
      shift = 0
    if (!anchor && !shrinking)
      for (let k = 0; k < count; k++) {
        let cost = 0
        for (let i = 0; i < count && cost < best; i++) cost += dist(a[i]!, b[(i + k) % count]!) ** 2
        if (!Number.isFinite(cost)) geometryError(path, 'unrepresentable matching cost')
        if (cost < best) {
          best = cost
          shift = k
        }
        if (!best) break
      }
    return { a, b, shift }
  })
  return (t: number) => {
    if (!Number.isFinite(t) || t < 0 || t > 1) geometryError('/progress', 'expected progress in [0,1]')
    return prepared.map(({ a, b, shift }) =>
      a.map((p, i) => {
        const q = b[(i + shift) % b.length]!
        return { x: p.x * (1 - t) + q.x * t, y: p.y * (1 - t) + q.y * t }
      })
    )
  }
}

interface Stroke {
  points: Poly
  seed: number
  id: string
  drawing: number
  width: number
  amplitude: number
  spacing: number
  zoom?: number
  space?: 'screen' | 'design'
  progress?: number
}
function prepareStroke(input: Omit<Stroke, 'drawing' | 'progress' | 'zoom'>) {
  const { seed, id, width, amplitude, spacing, space = 'design' } = input
  if (
    ![width, spacing].every((v) => Number.isFinite(v) && v > 0) ||
    !Number.isFinite(seed) ||
    !Number.isFinite(amplitude) ||
    amplitude < 0 ||
    typeof id !== 'string' ||
    !id ||
    !['screen', 'design'].includes(space)
  )
    fail('E_AUTHORING_STROKE', '/stroke', 'invalid stroke metrics or identity')
  const points = assertPoly(input.points, '/points', 'E_AUTHORING_STROKE', 2).filter(
    (p, i, ps) => i === 0 || dist(p, ps[i - 1]!) > 0
  )
  const path = preparePath({ points })
  const n = Math.ceil(path.length / spacing)
  if (!Number.isSafeInteger(n) || n + points.length > 0x7fffffff)
    fail('E_AUTHORING_STROKE', '/spacing', 'unrepresentable spacing')
  const corners: number[] = []
  // 不漏掉折角，扰动按距离求值，增补共线点不消耗额外随机数。
  let d = 0
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!,
      b = points[i]!,
      c = points[i + 1]!
    d += dist(a, b)
    if (
      (b.x - a.x) * (c.y - b.y) !== (b.y - a.y) * (c.x - b.x) ||
      (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0
    )
      corners.push(d / path.length)
  }
  // 折角使用入射法线。笔尖只在已扰动的相邻点之间推进，换段时不突然改用另一条法线。
  const positions = new Set<number>([0, 1, ...corners])
  for (let i = 1; i < n; i++) positions.add((i * spacing) / path.length)
  const knots = [...positions].sort((a, b) => a - b)
  const line = knots.map((s) => path.at(s))
  return ({ drawing, zoom = 1, progress = 1 }: Pick<Stroke, 'drawing' | 'progress' | 'zoom'>) => {
    const scale = space === 'screen' ? zoom : 1
    if (
      !Number.isSafeInteger(drawing) ||
      drawing < 0 ||
      !Number.isFinite(progress) ||
      progress < 0 ||
      progress > 1 ||
      !Number.isFinite(zoom) ||
      zoom <= 0 ||
      !Number.isFinite(width / scale) ||
      !Number.isFinite(amplitude / scale)
    )
      fail('E_AUTHORING_STROKE', '/stroke', 'invalid drawing or scale')
    const stream = rngStream(seed, JSON.stringify([id, drawing]))
    const last = bisectLeft(knots, progress)
    const samples: Poly = []
    for (let k = 0; k <= last; k++) {
      const { position, tangent, s } = line[k]!
      const u = (s * path.length) / spacing,
        i = Math.floor(u),
        t = u - i
      const offset = (2 * (stream.at(i) * (1 - t) + stream.at(i + 1) * t) - 1) * (amplitude / scale)
      const x = position.x - tangent.y * offset,
        y = position.y + tangent.x * offset
      if (!Number.isFinite(x) || !Number.isFinite(y)) fail('E_AUTHORING_STROKE', '/stroke', 'unrepresentable offset')
      if (s > progress) {
        const a = samples[k - 1]!,
          start = knots[k - 1]!,
          f = (progress - start) / (s - start)
        samples.push({ x: a.x * (1 - f) + x * f, y: a.y * (1 - f) + y * f })
      } else samples.push({ x, y })
    }
    return { points: samples, tip: { ...samples.at(-1)! }, width: width / scale }
  }
}

function stroke(input: Stroke) {
  return prepareStroke(input)(input)
}
export const shapeTools = Object.freeze({ preparePath, prepareMorph, fitContours, prepareStroke, stroke })
