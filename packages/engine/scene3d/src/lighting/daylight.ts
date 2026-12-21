import type { Vec3 } from '@framegantry/schema'
import { boundsCorners, type LightBounds, towardsLight } from './exposure.ts'
import { hasTerrainBandRender, TERRAIN_BAND_COORDINATE } from '../materials/terrain-band-render.ts'

/** Daylight reads the existing environment direction; it does not infer it from a lamp. */
export function daylightIncidence(
  THREE: any,
  input: {
    towardsSun: Vec3
    opening: LightBounds
    receiver: { point: Vec3; normal: Vec3 }
  }
): { direction: Vec3; footprint: Vec3[] } {
  const light = towardsLight(THREE, input.towardsSun).negate()
  const normal = towardsLight(THREE, input.receiver.normal)
  if (input.receiver.point.length !== 3 || !input.receiver.point.every(Number.isFinite))
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: invalid receiving plane')
  const plane = new THREE.Vector3(...input.receiver.point)
  const corners = boundsCorners(input.opening).map((point) => new THREE.Vector3(...point))
  if (corners.every((corner) => corner.equals(corners[0])))
    throw new Error('E_DOMAIN_LIGHT_BOUNDS: opening must have a nonempty footprint')
  const denominator = light.dot(normal)
  // An aligned or back-facing surface receives no direct light.
  if (!(denominator < 0)) return { direction: light.toArray(), footprint: [] }
  const footprint: Vec3[] = []
  const distances = corners.map((corner) => plane.clone().sub(corner).dot(normal) / denominator)
  if (!distances.every(Number.isFinite)) throw new Error('E_DOMAIN_LIGHT_BOUNDS: incidence is unrepresentable')
  // Clip the opening bounds at the receiver instead of extrapolating rays
  // backwards. Corner order follows the three binary axes in boundsCorners.
  for (let index = 0; index < corners.length; index++) {
    const distance = distances[index]!
    if (distance >= 0) {
      const point = corners[index].clone().addScaledVector(light, distance).toArray() as Vec3
      if (!point.every(Number.isFinite)) throw new Error('E_DOMAIN_LIGHT_BOUNDS: incidence is unrepresentable')
      if (!footprint.some((p) => p.every((value, axis) => value === point[axis]))) footprint.push(point)
    }
    for (const bit of [1, 2, 4]) {
      const other = index ^ bit
      if (other <= index || distances[other]! < 0 === distance < 0 || !distance || !distances[other]) continue
      const point = corners[index]
        .clone()
        .lerp(corners[other], distance / (distance - distances[other]!))
        .toArray() as Vec3
      if (!point.every(Number.isFinite)) throw new Error('E_DOMAIN_LIGHT_BOUNDS: incidence is unrepresentable')
      if (!footprint.some((p) => p.every((value, axis) => value === point[axis]))) footprint.push(point)
    }
  }
  return { direction: light.toArray(), footprint }
}

export type DaylightOpening = Readonly<{
  opening: LightBounds
  receiver: LightBounds & { normal: Vec3 }
}>

// Compiler and scene vendor are separate bundles in the same renderer.
export const daylightProof = Symbol.for('framegantry.directional-daylight')
export const daylightShadowLayer = 31
export const daylightShadowMask = (1 << daylightShadowLayer) >>> 0

type Point = [number, number]

function rectangle(bounds: LightBounds) {
  boundsCorners(bounds)
  const axes = [0, 1, 2].filter((i) => bounds.min[i] !== bounds.max[i])
  if (axes.length !== 2) throw new Error('E_DOMAIN_DAYLIGHT_APERTURE: expected a nonempty planar rectangle')
  const [u, v] = axes as [number, number]
  const axis = 3 - u - v
  return { axis, u, v, min: [bounds.min[u]!, bounds.min[v]!] as Point, max: [bounds.max[u]!, bounds.max[v]!] as Point }
}

function hull(points: Point[]): Point[] {
  const sorted = [...points].sort(([x, y], [a, b]) => x - a || y - b)
  const orient = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  const edge = (points: Point[]) => {
    const out: Point[] = []
    for (const p of points) {
      while (out.length >= 2 && orient(out.at(-2)!, out.at(-1)!, p) <= 0) out.pop()
      out.push(p)
    }
    return out.slice(0, -1)
  }
  return [...edge(sorted), ...edge(sorted.reverse())]
}

function clipToRectangle(polygon: Point[], min: Point, max: Point) {
  for (const [axis, bound, sign] of [
    [0, min[0], 1],
    [0, max[0], -1],
    [1, min[1], 1],
    [1, max[1], -1]
  ] as const) {
    const out: Point[] = []
    for (const [i, point] of polygon.entries()) {
      const prior = polygon.at(i - 1)!
      const a = sign * (prior[axis] - bound)
      const b = sign * (point[axis] - bound)
      if (a < 0 !== b < 0) {
        const other = axis === 0 ? 1 : 0
        const crossing: Point = [0, 0]
        crossing[axis] = bound
        crossing[other] = prior[other] + (a / (a - b)) * (point[other] - prior[other])
        out.push(crossing)
      }
      if (b >= 0) out.push(point)
    }
    polygon = out
  }
  return hull(polygon)
}

function overlaps(a: Point[], b: Point[]) {
  if (a.length < 3 || b.length < 3) return false
  const axes = (polygon: Point[]) =>
    polygon.map((p, i): Point => {
      const next = polygon[(i + 1) % polygon.length]!
      return [next[1] - p[1], p[0] - next[0]]
    })
  return [...axes(a), ...axes(b)].every(([x, y]) => {
    const project = ([u, v]: Point) => x * u + y * v
    const lit = a.map(project)
    const receiver = b.map(project)
    return Math.max(...lit) > Math.min(...receiver) && Math.max(...receiver) > Math.min(...lit)
  })
}
/** Project the authored opening onto the receiver and derive the shadow-only
 * aperture surround from the inverse projection of that exact receiving range. */
export function planDaylightOpening(T: typeof import('three'), towardsSun: Vec3, spec: DaylightOpening) {
  const aperture = rectangle(spec.opening)
  const receiver = rectangle(spec.receiver)
  const normal = spec.receiver.normal
  if (normal.some((value, axis) => (axis === receiver.axis ? !value : value !== 0)))
    throw new Error('E_DOMAIN_DAYLIGHT_RECEIVER: receiver normal must be perpendicular to its rectangle')
  const { direction, footprint } = daylightIncidence(T, {
    towardsSun,
    opening: spec.opening,
    receiver: { point: spec.receiver.min, normal }
  })
  const incident = direction[aperture.axis]!
  if (incident === 0) throw new Error('E_DOMAIN_DAYLIGHT_APERTURE: light is parallel to the opening')
  const floor = spec.opening.min[aperture.axis]!
  const toOpening = (point: Vec3) => {
    const distance = (point[aperture.axis]! - floor) / incident
    if (!(distance > 0) || !Number.isFinite(distance))
      throw new Error('E_DOMAIN_DAYLIGHT_RECEIVER: the opening must be upstream of the entire receiving rectangle')
    return [
      point[aperture.u]! - distance * direction[aperture.u]!,
      point[aperture.v]! - distance * direction[aperture.v]!
    ] as Point
  }
  const lit = clipToRectangle(hull(footprint.map((p) => [p[receiver.u]!, p[receiver.v]!])), receiver.min, receiver.max)
  if (lit.length < 3) throw new Error('E_DOMAIN_DAYLIGHT_COVERAGE: opening does not light the receiving rectangle')
  const addressed = boundsCorners(spec.receiver).map(toOpening)
  if (!addressed.flat().every(Number.isFinite))
    throw new Error('E_DOMAIN_DAYLIGHT_COVERAGE: receiving projection is not representable')
  const u0 = Math.min(...addressed.map(([u]) => u))
  const u1 = Math.max(...addressed.map(([u]) => u))
  const v0 = Math.min(...addressed.map(([, v]) => v))
  const v1 = Math.max(...addressed.map(([, v]) => v))
  const [a0, b0] = aperture.min
  const [a1, b1] = aperture.max
  const low = Math.max(u0, a0)
  const high = Math.min(u1, a1)
  const vertices: number[] = []
  for (const [l, b, r, t] of [
    [u0, v0, Math.min(u1, a0), v1],
    [Math.max(u0, a1), v0, u1, v1],
    [low, v0, high, Math.min(v1, b0)],
    [low, Math.max(v0, b1), high, v1]
  ] as const) {
    if (!(l < r && b < t)) continue
    const [fl, fb, fr, ft, fy] = [l, b, r, t, floor].map(Math.fround)
    if (![fl, fb, fr, ft, fy].every(Number.isFinite) || !(fl! < fr! && fb! < ft!))
      throw new Error('E_DOMAIN_DAYLIGHT_COVERAGE: aperture surround cannot be represented by the shadow geometry')
    for (const [u, v] of [
      [l, b],
      [r, b],
      [l, t],
      [r, b],
      [r, t],
      [l, t]
    ] as Point[]) {
      const point: Vec3 = [0, 0, 0]
      point[aperture.u] = u
      point[aperture.v] = v
      point[aperture.axis] = floor
      vertices.push(...point)
    }
  }
  return { direction, vertices, lit }
}

/** Bound the proof to actual drawn triangles, not a coincident box. For an
 * unchanged adopted mesh and receiver, cache only this geometric yes/no. */
export function bindDaylightReceiverProof(T: typeof import('three')) {
  const checked = new WeakMap<object, { keys: readonly unknown[]; result: boolean }>()
  return (object: any, sceneInverse: any, receiver: DaylightOpening['receiver'], lit: Point[]) => {
    const material = object.material
    const geometry = object.geometry
    const positions = geometry.attributes.position
    const band = hasTerrainBandRender(object)
    const coordinates = geometry.getAttribute(TERRAIN_BAND_COORDINATE)
    if (
      !object.isMesh ||
      object.isSkinnedMesh ||
      object.isInstancedMesh ||
      object.isBatchedMesh ||
      object.morphTargetInfluences?.length ||
      !positions?.count ||
      Array.isArray(material) ||
      !material?.visible ||
      !material.colorWrite ||
      material.transparent ||
      material.opacity !== 1 ||
      material.alphaMap ||
      material.alphaTest ||
      material.alphaHash ||
      material.wireframe ||
      material.displacementMap ||
      material.clippingPlanes?.length ||
      object.onBeforeRender !== T.Object3D.prototype.onBeforeRender ||
      (material.onBeforeCompile !== T.Material.prototype.onBeforeCompile &&
        !(band && coordinates?.itemSize === 2 && coordinates.count === positions.count))
    )
      return false
    const index = geometry.index
    const range = geometry.drawRange
    object.updateWorldMatrix(true, false)
    const matrix = sceneInverse.clone().multiply(object.matrixWorld)
    const handedness = Math.sign(matrix.determinant())
    if (handedness !== 1 && handedness !== -1) return false
    const keys = [
      receiver,
      lit,
      positions,
      positions.isInterleavedBufferAttribute ? positions.data.version : positions.version,
      index,
      index?.version,
      range.start,
      range.count,
      material.side,
      ...matrix.elements
    ]
    const cached = checked.get(object)
    if (cached?.keys.every((value, i) => Object.is(value, keys[i]))) return cached.result
    const { u, v, axis } = rectangle(receiver)
    const plane = receiver.min[axis]!
    const end = Math.min(range.start + range.count, index?.count ?? positions.count)
    const vertex = new T.Vector3()
    let found = false
    for (let i = range.start; i + 2 < end; i += 3) {
      const triangle: Point[] = []
      for (let j = i; j < i + 3; j++) {
        vertex.fromBufferAttribute(positions, index ? index.getX(j) : j).applyMatrix4(matrix)
        const point = vertex.toArray()
        const maxAbs = Math.max(1, Math.abs(plane), ...point.map(Math.abs))
        // Allow only floating-point transform roundoff on the adopted plane.
        if (!point.every(Number.isFinite) || Math.abs(point[axis]! - plane) > 32 * Number.EPSILON * maxAbs) break
        triangle.push([point[u]!, point[v]!])
      }
      if (triangle.length !== 3) continue
      const [[ax, ay], [bx, by], [cx, cy]] = triangle as [Point, Point, Point]
      const area = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) * (axis === 1 ? -1 : 1)
      if (!Number.isFinite(area) || area === 0) continue
      const facesLight = Math.sign(area) * handedness === Math.sign(receiver.normal[axis]!)
      if (material.side !== T.DoubleSide && facesLight !== (material.side !== T.BackSide)) continue
      if (overlaps(triangle, lit)) {
        found = true
        break
      }
    }
    checked.set(object, { keys, result: found })
    return found
  }
}
