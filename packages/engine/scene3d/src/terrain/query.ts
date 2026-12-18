import type { Vec3 } from '@framegantry/schema'
import { bindSurfaceQueries } from '../geometry/surface-selection.ts'

/** Ray and nearest reads always use the currently adopted mesh and its lifetime. */
export function bindTerrainQueries(T: any, mesh: any, readSurface: () => any) {
  const queries = bindSurfaceQueries(T, [{ surfaceId: 'terrain', mesh }])
  const sync = () => readSurface().updateWorldMatrix(true, false)
  return {
    raySurface(origin: Vec3, direction: Vec3, maxDistance: number) {
      sync()
      return queries.ray({ origin, direction, maxDistance })
    },
    closestSurface(point: Vec3, maxDistance: number) {
      sync()
      return queries.nearest(point, maxDistance)
    }
  }
}
