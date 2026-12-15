import { rngStream } from '@framegantry/det'
import { fail } from '../errors.ts'
import { solvePartPattern, type PartInstance } from './part-pattern.ts'

type Pair = [number, number]
type Viewport = { width: number; height: number; seed?: number }
const groupsLimit = 12
const instancesLimit = 1400
const materialKinds = new Set(['primary', 'secondary', 'positive', 'warning', 'neutral'])
const patternFields = new Set([
  'count',
  'length',
  'width',
  'radius',
  'bend',
  'startAngle',
  'partTurn',
  'stepAngle',
  'band',
  'distribution',
  'orientation',
  'profile',
  'curl',
  'ridge',
  'transmission',
  'ribs',
  'finish',
  'variation',
  'cap',
  'capLength',
  'densityBias',
  'innerRadius',
  'outerScale',
  'neighborSpacing'
])
type DepthSample = { point: Pair; depth: number; normal: [number, number, number] }
type Projection = (x: number, y: number) => DepthSample
interface SurfacePart extends PartInstance {
  material: string
  rim?: string
  materialEllipse?: { center: Pair; radius: number }
  projection: Projection
}

/** Same orthographic coordinate field for carrier, part roots, part contours and material sampling. */
export function solvePartSurface(slots: Readonly<Record<string, unknown>>, viewport: Viewport): SurfacePart[] {
  const reject = (field: string, text: string): never => fail('E_AUTHORING_PART_PATTERN', '/slots/' + field, text)
  function number(field: string, value: unknown, fallback: number, min: number, max: number): number {
    if (value === undefined) return fallback
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      return reject(field, 'expected a finite number between ' + min + ' and ' + max)
    return value
  }
  const { width, height } = viewport
  if (![width, height].every((n) => Number.isFinite(n) && n > 0))
    fail('E_AUTHORING_PART_PATTERN', '/viewport', 'expected positive dimensions')
  const size = Math.min(width, height)
  const cx = number('centerX', slots.centerX, 0.5, 0, 1) * width
  const cy = number('centerY', slots.centerY, 0.5, 0, 1) * height
  const tilt = (number('surfaceTilt', slots.surfaceTilt, 0, -50, 50) * Math.PI) / 180
  const cs = Math.cos(tilt),
    sn = Math.sin(tilt)
  const radius = number('supportRadius', slots.supportRadius, 0.14, 0.002, 0.48) * size
  const crown = number('surfaceCrown', slots.surfaceCrown, 0, -0.6, 0.6)
  // Paraboloid on the carrier, tangent continuation outside it for extending parts.
  // This bounds dZ/dY both inside and outside the disk; the orthographic y map stays one-to-one.
  function base(x: number, y: number): [number, number, number] {
    const r = Math.hypot(x, y)
    const gradient = r <= radius ? -crown / radius : -crown / r
    return [crown * (r <= radius ? (radius - (r * r) / radius) / 2 : radius - r), gradient * x, gradient * y]
  }
  function project(
    lift: number,
    dx: number,
    dy: number,
    root: Pair,
    flex?: { strength: number; length: number; axis: Pair }
  ) {
    const amplitude = flex ? (flex.strength * flex.length) / (2 * Math.PI) : 0
    const sample = (x: number, y: number): [number, number, number] => {
      const px = x - root[0],
        py = y - root[1]
      const [z, zx, zy] = base(x, y)
      const height = z + lift + dx * px + dy * py
      if (!flex || !amplitude) return [height, zx + dx, zy + dy]
      const along = px * flex.axis[0] + py * flex.axis[1]
      if (along <= 0 || along >= flex.length) return [height, zx + dx, zy + dy]
      const phase = (2 * Math.PI * along) / flex.length
      const slope = Math.sin(phase) * flex.strength
      return [
        height + (1 - Math.cos(phase)) * amplitude,
        zx + dx + slope * flex.axis[0],
        zy + dy + slope * flex.axis[1]
      ]
    }
    const screen = (x: number, y: number): Pair => {
      x -= cx
      y -= cy
      return [cx + x, cy + cs * y - sn * sample(x, y)[0]]
    }
    const inverse: Projection = (px, py) => {
      const x = px - cx
      const sy = py - cy
      let y = (sy + sn * sample(x, 0)[0]) / cs
      const minDerivative =
        cs - Math.abs(sn) * (Math.abs(crown) + Math.abs(dy) + Math.abs((flex?.strength ?? 0) * (flex?.axis[1] ?? 0)))
      const interval = Math.abs(cs * y - sn * sample(x, y)[0] - sy) / minDerivative + 1e-8
      let lo = y - interval,
        hi = y + interval
      for (let attempt = 0; attempt < 48; attempt++) {
        const [z, , slopeY] = sample(x, y)
        const error = cs * y - sn * z - sy
        if (Math.abs(error) < 1e-8) break
        if (error < 0) lo = y
        else hi = y
        const candidate = y - error / (cs - sn * slopeY)
        y = candidate > lo && candidate < hi ? candidate : (lo + hi) / 2
      }
      const [z, slopeX, slopeY] = sample(x, y)
      return {
        point: [px, cy + y],
        depth: sn * y + cs * z,
        normal: [-slopeX, -cs * slopeY - sn, cs - sn * slopeY]
      }
    }
    return { screen, inverse }
  }
  const sharedFields = new Set([
    'centerX',
    'centerY',
    'lightAngle',
    'lightAltitude',
    'support',
    'supportRadius',
    'supportMaterial',
    'supportRim',
    'surfaceTilt',
    'surfaceCrown',
    'surfaceGroups'
  ])
  for (const key of Object.keys(slots))
    if (!sharedFields.has(key)) return reject(key, 'use a named group for part inputs in shared surface mode')
  const groups = slots.surfaceGroups
  if (!Array.isArray(groups) || groups.length < 1 || groups.length > groupsLimit)
    return reject('surfaceGroups', 'expected 1–12 named part groups')
  const ids = new Set<string>()
  let count = 0
  const plan = groups.map((raw, i) => {
    const path = 'surfaceGroups/' + i
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return reject(path, 'expected a named part group')
    const { id, visible = true, material = 'primary', lift, rise, surfaceFlex, ...pattern } = raw
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id) || ids.has(id))
      return reject(path + '/id', 'expected a unique lowercase group name')
    ids.add(id)
    if (typeof visible !== 'boolean') return reject(path + '/visible', 'expected a boolean')
    if (!materialKinds.has(material)) return reject(path + '/material', 'unknown theme material')
    for (const key of Object.keys(pattern))
      if (!patternFields.has(key)) return reject(path + '/' + key, 'unknown group field')
    const offset = number(path + '/lift', lift, 0, -0.18, 0.18) * size
    const slope = number(path + '/rise', rise, 0, -0.14, 0.14)
    const strength = number(path + '/surfaceFlex', surfaceFlex, 0, -0.85, 0.85)
    if (cs - Math.abs(sn) * (Math.abs(crown) + Math.abs(slope) + Math.abs(strength)) <= 0.035)
      return reject(path + '/surfaceFlex', 'inclination and surface flex would fold over the projection axis')
    const instances = number(path + '/count', pattern.count, 12, 1, 384)
    if (!Number.isInteger(instances)) return reject(path + '/count', 'expected an integer')
    count += instances
    if (count > instancesLimit) return reject('surfaceGroups', 'too many part instances (1400)')
    const parts = solvePartPattern(
      {
        ...pattern,
        centerX: cx / width,
        centerY: cy / height,
        lightAngle: slots.lightAngle,
        lightAltitude: slots.lightAltitude
      },
      Number.isSafeInteger(viewport.seed)
        ? { ...viewport, seed: rngStream(viewport.seed!, 'surface-group:' + id).int(0, 0xffffffff) }
        : viewport
    )
    return { id, visible, material: material as string, offset, slope, strength, parts }
  })
  const out: SurfacePart[] = []
  const carrier = slots.support ?? 'none'
  if (carrier !== 'none' && carrier !== 'ellipse') return reject('support', 'expected none or ellipse')
  if (carrier !== 'none') {
    const material = slots.supportMaterial ?? 'neutral',
      rim = slots.supportRim
    if (!materialKinds.has(String(material)) || (rim !== undefined && !materialKinds.has(String(rim))))
      return reject('supportMaterial', 'unknown theme material')
    const plane = project(0, 0, 0, [0, 0])
    const contour = Array.from({ length: 96 }, (_, i) => {
      const phase = (i * Math.PI) / 48
      return plane.screen(cx + radius * Math.cos(phase), cy + radius * Math.sin(phase))
    })
    const [x, y] = plane.screen(cx, cy)
    out.push({
      id: 'support',
      material: String(material),
      ...(rim !== undefined ? { rim: String(rim) } : {}),
      root: { x, y },
      materialEllipse: { center: [cx, cy], radius },
      angle: 0,
      projection: plane.inverse,
      contours: [{ id: 'support/face', points: contour, role: 'support' }]
    })
  }
  for (const { id, visible, material, offset, slope, strength, parts } of plan.sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!visible) continue
    for (const part of parts) {
      const { root, angle } = part
      const dx = Math.cos(angle),
        dy = Math.sin(angle)
      const length =
        part.relief?.length ??
        Math.max(...part.contours[0]!.points.map(([x, y]) => (x - root.x) * dx + (y - root.y) * dy))
      const plane = project(
        offset,
        dx * slope,
        dy * slope,
        [root.x - cx, root.y - cy],
        strength && length > 0 ? { strength, length, axis: [dx, dy] } : undefined
      )
      const [x, y] = plane.screen(root.x, root.y),
        [tx, ty] = plane.screen(root.x + dx * 0.01, root.y + dy * 0.01)
      out.push({
        ...part,
        id: id + '/' + part.id,
        root: { x, y },
        angle: Math.atan2(ty - y, tx - x),
        material,
        projection: plane.inverse,
        contours: part.contours.map(({ id: cid, points, clipTo, role }) => ({
          id: id + '/' + cid,
          points: points.map(([px, py]) => plane.screen(px, py)),
          ...(clipTo ? { clipTo: id + '/' + clipTo } : {}),
          role
        }))
      })
    }
  }
  return out
}
