import { rngStream } from '@framegantry/det'
import { fail } from '../errors.ts'
import { MAX_INSTANCES, solvePatternAt, type PartInstance } from './part-pattern.ts'
import { sectionFrame, arcParameter } from './part-cross-sections.ts'
import { solveAttachments, type Binding } from './part-attachment.ts'
import { materialKinds } from './part-coats.ts'
import { partRegions } from './part-regions.ts'
import { surfaceWaves } from './part-waves.ts'
import { partLinkages, bindLink } from './part-linkages.ts'
import { projectedOutlineCache } from './projected-outline.ts'

type Pair = [number, number]
type Viewport = { width: number; height: number; seed?: number }
const groupsLimit = 12
const instancesLimit = 1400
const patternFields = new Set([
  'coats',
  'spine',
  'count',
  'length',
  'width',
  'radius',
  'bend',
  'startAngle',
  'sweepAngle',
  'progression',
  'partTurn',
  'stepAngle',
  'band',
  'distribution',
  'orientation',
  'profile',
  'profileBias',
  'curl',
  'ridge',
  'transmission',
  'ribs',
  'marks',
  'reliefStrength',
  'finish',
  'variation',
  'cap',
  'capLength',
  'densityBias',
  'innerRadius',
  'outerScale',
  'neighborSpacing'
])
const sharedFields = new Set([
  'fitPadding',
  'fitAlignment',
  'linkages',
  'surfaceWaves',
  'regions',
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
  'surfaceRings',
  'surfaceContact',
  'surfaceGroups'
])
export const partInputFields: ReadonlySet<string> = new Set([
  ...sharedFields,
  ...patternFields,
  'material',
  'layoutAspect',
  'occlusion',
  'depthOrder'
])
type DepthSample = { point: Pair; depth: number; normal: [number, number, number]; inverseY: Pair }
type Projection = (x: number, y: number) => DepthSample
export interface SurfacePart extends PartInstance {
  material: string
  rim?: string
  materialEllipse?: { center: Pair; radius: number; innerRadius?: number }
  projection: Projection
  clips?: Pair[][]
}

// 在承托面上用根截面作直径，半圆向段的反方向展开，随后与主体一起投影。
function roundJoint(points: Pair[], dx: number, dy: number): Pair[] {
  const a = points[0]!,
    b = points.at(-1)!
  const mx = (a[0] + b[0]) / 2,
    my = (a[1] + b[1]) / 2
  const radius = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2
  const count = Math.max(6, Math.min(96, Math.ceil(Math.PI * Math.sqrt(radius))))
  const arc: Pair[] = []
  for (let i = 1; i < count; i++) {
    const u = (Math.PI * i) / count,
      c = Math.cos(u),
      distance = radius * Math.sin(u)
    arc.push([mx + (b[0] - mx) * c - dx * distance, my + (b[1] - my) * c - dy * distance])
  }
  return [...points, ...arc]
}

const cachedOutline = projectedOutlineCache()

/** Same orthographic coordinate field for carrier, part roots, part contours and material sampling. */
export function solvePartSurface(
  slots: Readonly<Record<string, unknown>>,
  viewport: Viewport,
  reuseOutline = cachedOutline
): SurfacePart[] {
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
  const rawRings = slots.surfaceRings ?? []
  if (!Array.isArray(rawRings) || rawRings.length > 3)
    return reject('surfaceRings', 'expected at most three radial bands')
  const rings = rawRings
    .map((raw, i) => {
      const path = 'surfaceRings/' + i
      if (
        !raw ||
        typeof raw !== 'object' ||
        Array.isArray(raw) ||
        Object.keys(raw).some((k) => !['at', 'span', 'height'].includes(k))
      )
        return reject(path, 'expected at, span and height')
      const at = number(path + '/at', raw.at, 0.75, 0, 1)
      const span = number(path + '/span', raw.span, 0.18, 0.04, 0.49)
      if (at - span < 0 || at + span > 1) return reject(path + '/span', 'band must fit on carrier')
      const height = number(path + '/height', raw.height, 0.025, -0.15, 0.15)
      return { at, span, height }
    })
    .sort((a, b) => a.at - b.at)
  if (rings.some((ring, i) => i > 0 && rings[i - 1]!.at + rings[i - 1]!.span > ring.at - ring.span))
    return reject('surfaceRings', 'radial bands must not overlap')
  const waves = surfaceWaves(slots.surfaceWaves, size, reject)
  const surface = [
    cx,
    cy,
    cs,
    sn,
    radius,
    crown,
    rings.map(({ at, span, height }) => [at, span, height]),
    waves?.identity
  ]
  const carrierSlope =
    (waves?.slopeY ?? 0) +
    Math.abs(crown) +
    Math.max(0, ...rings.map((r) => ((8 / (3 * Math.sqrt(3))) * Math.abs(r.height)) / r.span))
  // Paraboloid on the carrier, tangent continuation outside it for extending parts.
  // This bounds dZ/dY both inside and outside the disk; the orthographic y map stays one-to-one.
  function base(x: number, y: number): [number, number, number] {
    const r = Math.hypot(x, y)
    let gradient = r <= radius ? -crown / radius : -crown / r
    let height = crown * (r <= radius ? (radius - (r * r) / radius) / 2 : radius - r)
    if (r > 0)
      for (const ring of rings) {
        const phase = (r / radius - ring.at) / ring.span
        if (Math.abs(phase) >= 1) continue
        const edge = 1 - phase * phase
        height += radius * ring.height * edge * edge
        gradient -= (4 * ring.height * phase * edge) / (ring.span * r)
      }
    return waves ? waves.add(x, y, height, gradient * x, gradient * y) : [height, gradient * x, gradient * y]
  }
  function project(
    lift: number,
    dx: number,
    dy: number,
    root: Pair,
    flex?: { strength: number; twist: number; bulge: number; width: number; length: number; axis: Pair }
  ) {
    const amplitude = flex ? (flex.strength * flex.length) / (2 * Math.PI) : 0
    const sample = (x: number, y: number): [number, number, number] => {
      const px = x - root[0],
        py = y - root[1]
      const [z, zx, zy] = base(x, y)
      const height = z + lift + dx * px + dy * py
      if (!flex) return [height, zx + dx, zy + dy]
      const [ux, uy] = flex.axis
      const along = px * ux + py * uy
      if (along <= 0 || along >= flex.length) return [height, zx + dx, zy + dy]
      const phase = (2 * Math.PI * along) / flex.length
      let delta = (1 - Math.cos(phase)) * amplitude
      let dl = Math.sin(phase) * flex.strength
      let dq = 0
      if (flex.twist) {
        const soft = Math.tanh((-px * uy + py * ux) / flex.width)
        const window = (1 - Math.cos(phase)) / 2
        delta += flex.twist * window * flex.width * soft
        dl += (flex.twist * flex.width * soft * Math.sin(phase) * Math.PI) / flex.length
        dq = flex.twist * window * (1 - soft * soft)
      }
      if (flex.bulge) {
        const transverse = (-px * uy + py * ux) / flex.width
        const mound = Math.exp((-transverse * transverse) / 2)
        const window = (1 - Math.cos(phase)) / 2
        const peak = flex.bulge * flex.width
        delta += peak * window * mound
        dl += (peak * mound * Math.sin(phase) * Math.PI) / flex.length
        dq -= flex.bulge * window * mound * transverse
      }
      return [height + delta, zx + dx + dl * ux - dq * uy, zy + dy + dl * uy + dq * ux]
    }
    const twistBound = flex
      ? Math.abs(flex.twist) *
        (((Math.PI * flex.width) / flex.length) * Math.abs(flex.axis[1]) + Math.abs(flex.axis[0]))
      : 0
    const bulgeBound = flex
      ? Math.abs(flex.bulge) *
        (((Math.PI * flex.width) / flex.length) * Math.abs(flex.axis[1]) + Math.exp(-0.5) * Math.abs(flex.axis[0]))
      : 0
    const minDerivative =
      cs -
      Math.abs(sn) *
        (carrierSlope + Math.abs(dy) + Math.abs((flex?.strength ?? 0) * (flex?.axis[1] ?? 0)) + twistBound + bulgeBound)
    if (minDerivative <= 0.035)
      return reject('surfaceGroups', 'combined shape slopes would fold over the projection axis')
    const screen = (x: number, y: number): Pair => {
      x -= cx
      y -= cy
      return [cx + x, cy + cs * y - sn * sample(x, y)[0]]
    }
    const inverse: Projection = (px, py) => {
      const x = px - cx
      const sy = py - cy
      let y = (sy + sn * sample(x, 0)[0]) / cs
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
      const inverseScale = 1 / (cs - sn * slopeY)
      return {
        inverseY: [sn * slopeX * inverseScale, inverseScale],
        point: [px, cy + y],
        depth: sn * y + cs * z,
        normal: [-slopeX, -cs * slopeY - sn, cs - sn * slopeY]
      }
    }
    function outline(points: Pair[]) {
      if (!waves || !sn) return points.map(([x, y]) => screen(x, y))
      // Use the actual bound position and deformation, not a group name or an
      // edit counter. Two equivalent placements may share a result safely.
      const placement = [lift, dx, dy, root, flex]
      return reuseOutline(surface, placement, points, () => waves.project(points, screen, sn))
    }
    return { screen, inverse, sample, outline }
  }
  for (const key of Object.keys(slots))
    if (!sharedFields.has(key)) return reject(key, 'use a named group for part inputs in shared surface mode')
  const groups = slots.surfaceGroups
  if (!Array.isArray(groups) || groups.length < 1 || groups.length > groupsLimit)
    return reject('surfaceGroups', 'expected 1–12 named part groups')
  const frames = new Map<string, Binding[]>()
  const chains = partLinkages(slots.linkages, viewport, reject)
  const regions = partRegions(slots.regions, groups, reject)
  let count = 0
  const plan = groups.map((raw, i) => {
    const path = 'surfaceGroups/' + i
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return reject(path, 'expected a named part group')
    const {
      id,
      visible = true,
      material = 'primary',
      lift,
      rise,
      surfaceFlex,
      surfaceTwist,
      surfaceBulge,
      radialMaterial,
      link,
      attach,
      ...pattern
    } = raw
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id) || frames.has(id))
      return reject(path + '/id', 'expected a unique lowercase group name')
    if (typeof visible !== 'boolean') return reject(path + '/visible', 'expected a boolean')
    if (!materialKinds.has(material)) return reject(path + '/material', 'unknown theme material')
    for (const key of Object.keys(pattern))
      if (!patternFields.has(key)) return reject(path + '/' + key, 'unknown group field')
    let radial: { rim: string; materialEllipse: NonNullable<SurfacePart['materialEllipse']> } | undefined
    if (radialMaterial !== undefined) {
      const key = path + '/radialMaterial'
      if (
        !radialMaterial ||
        typeof radialMaterial !== 'object' ||
        Array.isArray(radialMaterial) ||
        Object.keys(radialMaterial).some((k) => k !== 'to' && k !== 'inner' && k !== 'outer')
      )
        return reject(key, 'expected radial material with to, inner and outer')
      const { to, inner, outer } = radialMaterial
      if (!materialKinds.has(to)) return reject(key + '/to', 'unknown theme material')
      const start = number(key + '/inner', inner, 0, 0, 0.7) * size
      const end = number(key + '/outer', outer, radius / size, 0.002, 0.7) * size
      if (start >= end) return reject(key + '/outer', 'outer radius must exceed inner radius')
      radial = { rim: to, materialEllipse: { center: [cx, cy], innerRadius: start, radius: end } }
    }
    const offset = number(path + '/lift', lift, 0, -0.18, 0.18) * size
    const slope = number(path + '/rise', rise, 0, -0.14, 0.14)
    const strength = number(path + '/surfaceFlex', surfaceFlex, 0, -0.85, 0.85)
    const twist = number(path + '/surfaceTwist', surfaceTwist, 0, -0.65, 0.65)
    const bulge = number(path + '/surfaceBulge', surfaceBulge, 0, 0, 0.9)
    if (cs - Math.abs(sn) * (carrierSlope + Math.abs(slope) + Math.abs(strength)) <= 0.035)
      return reject(path + '/surfaceFlex', 'inclination and surface flex would fold over the projection axis')
    const segment = bindLink(link, chains, raw, path, reject)
    const anchors = segment
      ? [{ root: segment.root, angle: segment.angle, offset: 0, progress: 0, clips: undefined }]
      : solveAttachments(attach, pattern, frames, path, reject)
    const instances = anchors?.length ?? number(path + '/count', pattern.count, 12, 1, MAX_INSTANCES)
    if (!Number.isInteger(instances)) return reject(path + '/count', 'expected an integer')
    count += instances
    if (count > instancesLimit) return reject('surfaceGroups', 'too many part instances (1400)')
    const parts = solvePatternAt(
      {
        ...pattern,
        ...(segment ? { length: segment.length } : {}),
        centerX: cx / width,
        centerY: cy / height,
        lightAngle: slots.lightAngle,
        lightAltitude: slots.lightAltitude
      },
      Number.isSafeInteger(viewport.seed)
        ? { ...viewport, seed: rngStream(viewport.seed!, 'surface-group:' + id).int(0, 0xffffffff) }
        : viewport,
      '/slots/' + path,
      anchors,
      regions.get(id)
    )
    const bindings: Binding[] = []
    const placed = parts.map((part, j) => {
      const { root, angle } = part
      const dx = Math.cos(angle),
        dy = Math.sin(angle)
      const length =
        part.relief?.length ??
        Math.max(...part.contours[0]!.points.map(([x, y]) => (x - root.x) * dx + (y - root.y) * dy))
      const halfWidth = part.relief
        ? part.relief.width * 0.5
        : Math.max(1, ...part.contours[0]!.points.map(([x, y]) => Math.abs(-(x - root.x) * dy + (y - root.y) * dx)))
      const plane = project(
        offset + (anchors?.[j]?.offset ?? 0),
        dx * slope,
        dy * slope,
        [root.x - cx, root.y - cy],
        (strength || twist || bulge) && length > 0
          ? { strength, twist, bulge, width: halfWidth, length, axis: [dx, dy] }
          : undefined
      )
      const clips = anchors?.[j]?.clips
      const parameters = new Map<number, (t: number) => number>()
      const points = part.contours[0]!.points
      const rounded = pattern.cap === 'round'
      // 当前实例的投影边界也可作遮罩，包括仅作为载体的不可见实例。
      const outline = plane.outline(segment?.round ? roundJoint(points, dx, dy) : points)
      bindings.push((at, across, arc, clip) => {
        if (arc && !parameters.has(across)) parameters.set(across, arcParameter(points, rounded, across))
        const frame = sectionFrame(points, rounded, arc ? parameters.get(across)!(at) : at, across)
        const x = frame.root.x - cx,
          y = frame.root.y - cy
        // 附着点取父曲面的真实高度，子曲面会自行叠加一次共享承托。
        return {
          ...frame,
          offset: plane.sample(x, y)[0] - base(x, y)[0],
          ...(clip ? { clips: [...(clips ?? []), outline] } : {})
        }
      })
      // 只补外轮廓。原截面继续驱动子件附着和材质，不把圆接缝计入段长。
      return { part, plane, dx, dy, outline, clips }
    })
    frames.set(id, bindings)
    return { id, visible, material: material as string, radial, placed }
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
    const contour = Array.from({ length: 96 }, (_, i): Pair => {
      const phase = (i * Math.PI) / 48
      return [cx + radius * Math.cos(phase), cy + radius * Math.sin(phase)]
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
      contours: [{ id: 'support/face', points: plane.outline(contour), role: 'support' }]
    })
  }
  for (const { id, visible, material, radial, placed } of plan.sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!visible) continue
    for (const { part, plane, dx, dy, outline, clips } of placed) {
      const { root } = part
      const [x, y] = plane.screen(root.x, root.y),
        [tx, ty] = plane.screen(root.x + dx * 0.01, root.y + dy * 0.01)
      out.push({
        ...part,
        ...(clips ? { clips } : {}),
        id: id + '/' + part.id,
        root: { x, y },
        angle: Math.atan2(ty - y, tx - x),
        material,
        ...radial,
        projection: plane.inverse,
        contours: part.contours.map(({ id: cid, points, clipTo, role }) => ({
          id: id + '/' + cid,
          points: role === 'base' ? outline : plane.outline(points),
          ...(clipTo ? { clipTo: id + '/' + clipTo } : {}),
          role
        }))
      })
    }
  }
  return out
}
