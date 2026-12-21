import { rngStream } from '@framegantry/det'
import type { Vec3 } from '@framegantry/schema'
import { ModelDocError } from '../model-doc.ts'
import type { bindSurfaceQueries } from './surface-selection.ts'

export interface ScatterSpec {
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
  const rejected: { id: string; reason: 'no-surface' | 'excluded'; by?: string }[] = []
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
      const matrix = new T.Matrix4().makeRotationY(yaw).setPosition(...root)
      instances.push({ id, root, matrix })
    }
    rows.delete(z - 1)
  }
  return { instances, rejected }
}
