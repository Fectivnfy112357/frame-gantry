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
    density < 0 ||
    probability > 1 ||
    rayTop <= rayBottom ||
    ![x0 * step, x1 * step, z0 * step, z1 * step].every(Number.isFinite)
  )
    throw new ModelDocError('E_SCATTER_INPUT', '/scatter', 'invalid lattice, ray window or density/spacing combination')
  for (const [i, { id, min, max }] of exclude.entries())
    if (!id || ![...min, ...max].every(Number.isFinite) || min.some((n, k) => n > max[k]!))
      throw new ModelDocError('E_SCATTER_EXCLUDE', '/exclude/' + i, 'expected finite ordered exclusion bounds')
  const instances: { id: string; root: Vec3; matrix: any }[] = []
  const rejected: { id: string; reason: 'no-surface' | 'excluded'; by?: string }[] = []
  for (let z = z0; z < z1; z++)
    for (let x = x0; x < x1; x++) {
      const id = x + ':' + z
      const rng = rngStream(seed, 'surface-scatter:' + id)
      if (rng.at(0) >= probability) continue
      // Central half-cell jitter leaves at least one full spacing between neighbours.
      const px = (x + 0.25 + 0.5 * rng.at(1)) * step,
        pz = (z + 0.25 + 0.5 * rng.at(2)) * step
      const hit = spec.surface.support({ origin: [px, rayTop, pz], direction: [0, -1, 0], maxDistance })
      if (!hit) {
        rejected.push({ id, reason: 'no-surface' })
        continue
      }
      const root: Vec3 = [...hit.worldPoint]
      const obstacle = exclude
        .filter(({ min, max }) => root.every((v, k) => min[k]! <= v && v <= max[k]!))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0]
      if (obstacle) {
        rejected.push({ id, reason: 'excluded', by: obstacle.id })
        continue
      }
      const matrix = new T.Matrix4().makeRotationY(rng.at(3) * Math.PI * 2).setPosition(...root)
      instances.push({ id, root, matrix })
    }
  return { instances, rejected }
}
