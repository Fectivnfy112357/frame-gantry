import { rngStream } from '@framegantry/det'
import type { Vec3 } from '@framegantry/schema'
import { ModelDocError } from '../model-doc.ts'
import type { bindSurfaceQueries } from './surface-selection.ts'
import type { mountedDeformation } from './deformed-surface.ts'

type Distribution = {
  densityField?: { unit: string; sampleAt(p: Vec3, seconds: number): number | number[] }
  seconds?: number
  slopeDegrees?: readonly [number, number]
  alignNormal?: boolean
}

function filter(spec: Distribution, normal: Vec3, root: Vec3, draw: number) {
  const [a, b] = spec.slopeDegrees ?? [0, 180]
  const slope = (Math.acos(Math.min(1, Math.max(-1, normal[1]))) * 180) / Math.PI
  if (![a, b, slope].every(Number.isFinite) || a < 0 || a > b || b > 180) throw Error('E_SCATTER_INPUT: invalid slope')
  if (slope < a || slope > b) return 'slope'
  if (spec.densityField) {
    if (spec.densityField.unit !== '1' || !Number.isFinite(spec.seconds))
      throw Error('E_SCATTER_INPUT: expected scalar density and source time')
    const v = spec.densityField.sampleAt(root, spec.seconds!)
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)
      throw Error('E_SCATTER_INPUT: density outside [0,1]')
    if (draw >= v) return 'density'
  }
  return null
}
function pose(T: any, root: Vec3, normal: Vec3, yaw: number, align?: boolean) {
  const m = new T.Matrix4().makeRotationY(yaw)
  if (align)
    m.premultiply(
      new T.Matrix4().makeRotationFromQuaternion(
        new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...normal))
      )
    )
  return m.setPosition(...root)
}

export interface ScatterSpec extends Distribution {
  /** Integer lattice coordinates, half-open on the upper boundaries; adjacent tiles must share the lattice. */
  cells: { x: readonly [number, number]; z: readonly [number, number] }
  surface: Pick<ReturnType<typeof bindSurfaceQueries>, 'support'>
  rayTop: number
  rayBottom: number
  spacing: number
  density: number
  seed: number
  exclude?: readonly { id: string; min: Vec3; max: Vec3 }[]
}

export function scatterOn(T: any, spec: ScatterSpec) {
  const { [0]: x0, [1]: x1 } = spec.cells.x
  const { [0]: z0, [1]: z1 } = spec.cells.z
  const { spacing, density, seed, rayTop, rayBottom, exclude = [] } = spec
  const step = spacing * 2
  const maxDistance = rayTop - rayBottom
  const probability = density * step * step
  if (
    ![x0, x1, z0, z1].every(Number.isSafeInteger) ||
    x0 >= x1 ||
    z0 >= z1 ||
    !Number.isSafeInteger((x1 - x0) * (z1 - z0)) ||
    ![spacing, density, seed, rayTop, rayBottom, maxDistance, step * step].every(Number.isFinite) ||
    spacing <= 0 ||
    step * step === 0 ||
    density < 0 ||
    probability > 1 ||
    rayTop <= rayBottom ||
    ![x0 * step, x1 * step, z0 * step, z1 * step].every(Number.isFinite)
  )
    throw new ModelDocError('E_SCATTER_INPUT', '/scatter', 'invalid lattice, ray window or density/spacing combination')
  for (const [i, { id, min, max }] of exclude.entries())
    if (!id || ![...min, ...max].every(Number.isFinite) || min.some((n, k) => n > max[k]!))
      throw new ModelDocError('E_SCATTER_EXCLUDE', '/exclude/' + i, 'expected finite ordered exclusion bounds')
  function sampleCell(x: number, z: number) {
    const id = x + ':' + z
    const rng = rngStream(seed, 'surface-scatter:' + id)
    if (rng.at(0) >= probability) return null
    return {
      id,
      x: (x + 0.25 + 0.5 * rng.at(1)) * step,
      z: (z + 0.25 + 0.5 * rng.at(2)) * step,
      yaw: rng.at(3) * Math.PI * 2
    }
  }

  function rejectCell(id: string): never {
    throw new ModelDocError(
      'E_SCATTER_PRECISION',
      '/scatter/' + id,
      'cell position or requested spacing is not representable in the native instance buffer'
    )
  }

  function requireInterior(id: string, cell: number, point: number) {
    // Matrix translations ultimately use Float32. Do not silently snap the
    // root to a boundary and let two independently adopted tiles share it.
    const lo = cell * step,
      hi = (cell + 1) * step,
      stored = Math.fround(point)
    if (!(lo < stored && stored < hi) || !(hi - lo >= spacing)) rejectCell(id)
    return stored
  }
  // Compute only lattice samples, not remote tile resources. Positive-X/Z
  // neighbours plus the reflected directions catch either side of a seam
  // even if only one tile was loaded. A three-row cache bounds sampling work.
  const rows = new Map<number, Map<number, ReturnType<typeof sampleCell>>>()
  function cellAt(x: number, z: number) {
    let row = rows.get(z)
    if (!row) rows.set(z, (row = new Map()))
    if (!row.has(x)) row.set(x, sampleCell(x, z))
    return row.get(x)!
  }

  const instances: { id: string; root: Vec3; matrix: any }[] = []
  const rejected: { id: string; reason: 'no-surface' | 'excluded' | 'slope' | 'density'; by?: string }[] = []
  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) {
      const selected = cellAt(x, z)
      if (!selected) continue
      const { id, x: px, z: pz, yaw } = selected
      const storedX = requireInterior(id, x, px)
      const storedZ = requireInterior(id, z, pz)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx === 0 && dz === 0) || !Number.isSafeInteger(x + dx) || !Number.isSafeInteger(z + dz)) continue
          const neighbor = cellAt(x + dx, z + dz)
          if (!neighbor) continue
          const nx = requireInterior(neighbor.id, x + dx, neighbor.x)
          const nz = requireInterior(neighbor.id, z + dz, neighbor.z)
          if (Math.hypot(storedX - nx, storedZ - nz) < spacing) rejectCell(id)
        }
      }
      const hit = spec.surface.support({ origin: [px, rayTop, pz], direction: [0, -1, 0], maxDistance })
      if (!hit) {
        rejected.push({ id, reason: 'no-surface' })
        continue
      }
      // A vertical ray owns X/Z; the adopted surface owns the hit height.
      // Preserve that same ray when a world transform rounds its returned X/Z.
      const root: Vec3 = [px, hit.worldPoint[1], pz]
      const storedY = Math.fround(root[1])
      if (!Number.isFinite(storedY)) rejectCell(id)
      const realized = [storedX, storedY, storedZ]
      const obstacle = exclude
        .filter(({ min, max }) => [root, realized].some((point) => point.every((v, k) => min[k]! <= v && v <= max[k]!)))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0]
      if (obstacle) {
        rejected.push({ id, reason: 'excluded', by: obstacle.id })
        continue
      }
      if (spec.densityField || spec.slopeDegrees) {
        const reason = filter(spec, hit.worldNormal, root, rngStream(seed, 'surface-scatter:' + id).at(4))
        if (reason) {
          rejected.push({ id, reason })
          continue
        }
      }
      const matrix = pose(T, root, hit.worldNormal, yaw, spec.alignNormal)
      instances.push({ id, root, matrix })
    }
    rows.delete(z - 1)
  }
  return { instances, rejected }
}

type Snapshot = ReturnType<ReturnType<typeof mountedDeformation>>['at']

/** 面积累计分布只在参考形状上构造。后续保持面和重心，重采样由作者显式更换版号。 */
export function scatterArea(
  T: any,
  spec: Distribution & {
    surface: ReturnType<Snapshot>
    count: number
    seed: number
    revision: string
    exclude?: ScatterSpec['exclude']
  }
) {
  const { surface, count, seed, revision, exclude = [] } = spec
  if (!revision?.trim() || !Number.isSafeInteger(count) || count <= 0 || !Number.isFinite(seed))
    throw Error('E_SCATTER_INPUT: invalid area request')
  const faces = surface
    .triangles()
    .sort((a, b) => (a.surfaceId < b.surfaceId ? -1 : a.surfaceId > b.surfaceId ? 1 : a.faceId - b.faceId))
  let sum = 0
  const ends = faces.map((f) => (sum += f.area))
  if (!Number.isFinite(sum) || sum <= 0) throw Error('E_SCATTER_INPUT: empty reference area')
  for (const { min, max, id } of exclude)
    if (
      !id ||
      min.length !== 3 ||
      max.length !== 3 ||
      ![...min, ...max].every(Number.isFinite) ||
      min.some((x, i) => x > max[i]!)
    )
      throw Error('E_SCATTER_EXCLUDE')
  const selected: { id: string; anchor: Parameters<typeof surface.attach>[0]; yaw: number }[] = []
  const rejected = []
  for (let i = 0; i < count; i++) {
    const id = revision + ':' + i
    const draw = rngStream(seed, 'area-scatter:' + id)
    const x = draw.at(0) * sum
    let lo = 0,
      hi = ends.length - 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (ends[mid]! <= x) lo = mid + 1
      else hi = mid
    }
    const u = Math.sqrt(draw.at(1)),
      v = draw.at(2)
    const anchor = { ...faces[lo]!, barycentric: [1 - u, u * (1 - v), u * v] as Vec3 }
    const { worldPoint: root, worldNormal } = surface.attach(anchor)
    const reason = exclude.some(({ min, max }) => root.every((n, k) => n >= min[k]! && n <= max[k]!))
      ? 'excluded'
      : filter(spec, worldNormal, root, draw.at(3))
    if (reason) rejected.push({ id, reason })
    else selected.push({ id, anchor, yaw: draw.at(4) * 2 * Math.PI })
  }
  const align = spec.alignNormal
  return {
    rejected,
    at(current: ReturnType<Snapshot>) {
      return selected.map(({ id, anchor, yaw }) => {
        const { worldPoint: root, worldNormal } = current.attach(anchor)
        return {
          id,
          anchor: { ...anchor, barycentric: [...anchor.barycentric] as Vec3 },
          root,
          matrix: pose(T, root, worldNormal, yaw, align)
        }
      })
    }
  }
}
