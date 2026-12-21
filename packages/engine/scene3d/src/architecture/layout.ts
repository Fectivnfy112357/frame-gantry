import { ModelDocError, type Vec3 } from '../model-doc.ts'
import type { SurfaceHit } from '@framegantry/schema'
import type { bindSurfaceQueries } from '../geometry/surface-selection.ts'

interface Footprint {
  min: readonly [number, number]
  max: readonly [number, number]
}
interface Space {
  boundary: Footprint
  clearance: { min: Readonly<Vec3>; max: Readonly<Vec3> }
  passages?: readonly { id: string; footprint: Footprint }[]
  surfaces: Pick<ReturnType<typeof bindSurfaceQueries>, 'support'>
}

function footprint({ min, max }: Footprint, at: string) {
  if (
    min.length !== 2 ||
    max.length !== 2 ||
    ![...min, ...max].every(Number.isFinite) ||
    min.some((v, k) => v >= max[k]!)
  )
    throw new ModelDocError(
      'E_LAYOUT_FOOTPRINT',
      at,
      'expected a finite, positive horizontal footprint in world x/z metres'
    )
}

export function spaceLayout({ boundary, clearance, passages = [], surfaces }: Space) {
  footprint(boundary, '/boundary')
  if (
    clearance.min.length !== 3 ||
    clearance.max.length !== 3 ||
    ![...clearance.min, ...clearance.max].every(Number.isFinite) ||
    clearance.min.some((v, k) => v >= clearance.max[k]!)
  )
    throw new ModelDocError('E_LAYOUT_CLEARANCE', '/clearance', 'expected a finite world-aligned free volume')
  const ids = new Set<string>()
  for (const [index, passage] of passages.entries()) {
    if (!passage.id || ids.has(passage.id))
      throw new ModelDocError('E_LAYOUT_ID', '/passages/' + index, 'passage ID must be unique')
    ids.add(passage.id)
    footprint(passage.footprint, '/passages/' + index + '/footprint')
  }
  return {
    /** Bounds and walkways are exact rectangular tests. Ground support is five explicit samples, not a continuous mesh guarantee. */
    place(id: string, item: Footprint, height: number, supportRange: readonly [bottom: number, top: number]) {
      if (!id || !Number.isFinite(height) || height <= 0)
        throw new ModelDocError('E_LAYOUT_ITEM', '/item', 'expected an item ID and positive height')
      footprint(item, '/items/' + id)
      const [bottom, top] = supportRange
      if (!Number.isFinite(bottom) || !Number.isFinite(top) || !Number.isFinite(top - bottom) || bottom >= top)
        throw new ModelDocError(
          'E_LAYOUT_RANGE',
          '/items/' + id + '/supportRange',
          'expected finite low and high support limits'
        )
      const {
        min: [left, near],
        max: [right, far]
      } = item
      const reject = (reason: 'outside' | 'passage' | 'unsupported' | 'clearance', blocker?: string) => ({
        id,
        footprint: item,
        accepted: false as const,
        reason,
        ...(blocker ? { blocker } : {})
      })
      if (left < boundary.min[0] || near < boundary.min[1] || right > boundary.max[0] || far > boundary.max[1])
        return reject('outside')
      const overlap = passages.find(
        ({ footprint: { min, max } }) => right > min[0] && left < max[0] && far > min[1] && near < max[1]
      )
      if (overlap) return reject('passage', overlap.id)
      const inside =
        left >= clearance.min[0] && right <= clearance.max[0] && near >= clearance.min[2] && far <= clearance.max[2]
      if (!inside) return reject('clearance')
      const points = [
        [left, near],
        [left, far],
        [right, near],
        [right, far],
        [left / 2 + right / 2, near / 2 + far / 2]
      ] as const
      const support: SurfaceHit[] = []
      for (const [x, z] of points) {
        const hit = surfaces.support({ origin: [x, top, z], direction: [0, -1, 0], maxDistance: top - bottom })
        if (!hit) return reject('unsupported')
        support.push(hit)
      }
      const low = Math.min(...support.map((hit) => hit.worldPoint[1])),
        high = Math.max(...support.map((hit) => hit.worldPoint[1])) + height
      if (low < clearance.min[1] || high > clearance.max[1]) return reject('clearance')
      return {
        id,
        footprint: item,
        accepted: true as const,
        support,
        clearance: { min: [left, low, near] as Vec3, max: [right, high, far] as Vec3 }
      }
    }
  }
}
