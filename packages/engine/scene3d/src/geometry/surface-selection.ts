import type { SurfaceHit, Vec3 } from '@framegantry/schema'
import { closestSurface, raySurface } from './intersections.ts'

type Ray = { origin: Vec3; direction: Vec3; maxDistance: number }
type Target = Readonly<{ surfaceId: string; mesh: unknown }>
type Selector = Readonly<{ surfaceId: string; faceId?: number }>

export function compareSurfaceHits(a: SurfaceHit, b: SurfaceHit): number {
  return (
    a.distance - b.distance ||
    (a.surfaceId < b.surfaceId ? -1 : a.surfaceId > b.surfaceId ? 1 : 0) ||
    a.faceId - b.faceId
  )
}

/** Queries are bound to declared drawing meshes, not inferred layers or a camera. */
export function bindSurfaceQueries(T: any, declarations: readonly Target[]) {
  const byId = new Map<string, unknown>()
  for (const { surfaceId, mesh } of declarations) {
    if (!surfaceId || !mesh || byId.has(surfaceId)) throw new Error('E_SURFACE_OWNER: ' + surfaceId)
    byId.set(surfaceId, mesh)
  }
  function selected(surfaceId?: string) {
    if (surfaceId === undefined) return byId
    if (!byId.has(surfaceId)) throw new Error('E_SURFACE_OWNER: ' + surfaceId)
    return [[surfaceId, byId.get(surfaceId)]] as const
  }
  function ray({ origin, direction, maxDistance }: Ray, surfaceId?: string): SurfaceHit[] {
    const hits: SurfaceHit[] = []
    for (const [id, mesh] of selected(surfaceId))
      for (const hit of raySurface(T, id, mesh, origin, direction, maxDistance)) hits.push(hit)
    return hits.sort(compareSurfaceHits)
  }
  return {
    ray,
    nearest(point: Vec3, maxDistance: number, surfaceId?: string): SurfaceHit | null {
      let best: SurfaceHit | null = null
      for (const [id, mesh] of selected(surfaceId)) {
        const hit = closestSurface(T, id, mesh, point, best?.distance ?? maxDistance)
        if (hit && (!best || compareSurfaceHits(hit, best) < 0)) best = hit
      }
      return best
    },
    support(query: Ray, target?: Selector): SurfaceHit | null {
      if (target?.faceId !== undefined && (!Number.isSafeInteger(target.faceId) || target.faceId < 0))
        throw new Error('E_SURFACE_OWNER: invalid face')
      const hits = ray(query, target?.surfaceId)
      if (target?.faceId !== undefined) return hits.find((hit) => hit.faceId === target.faceId) ?? null
      const first = hits[0]
      if (!first) return null
      // A shared triangle edge within one named surface is not a second
      // level. Distinct owners or distinct depths are never guessed.
      if (hits.some(({ surfaceId, distance }) => surfaceId !== first.surfaceId || distance !== first.distance))
        throw new Error('E_SURFACE_AMBIGUOUS: select a surface or face')
      return first
    }
  }
}
