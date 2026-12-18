import { ModelDocError, type Vec3 } from '../model-doc.ts'
import type { AttachPoint, SurfaceHit } from '@framegantry/schema'
import type { bindSurfaceQueries } from '../geometry/surface-selection.ts'

export type Axis = 'x' | 'z'
export type DeckEdge = 'negative' | 'positive'

export function platformLayout(objectId: string, center: Vec3, size: [number, number], axis: Axis) {
  const [x, y, z] = center,
    [w, d] = size
  if (![x, y, z, w, d].every(Number.isFinite) || w <= 0 || d <= 0 || (axis !== 'x' && axis !== 'z'))
    throw new ModelDocError(
      'E_PLATFORM',
      '/platform',
      'expected finite center and positive dimensions with a declared deck axis'
    )
  const [length, width] = axis === 'x' ? [w, d] : [d, w]
  const forward: Vec3 = axis === 'x' ? [1, 0, 0] : [0, 0, 1]
  const local = (along: number, height: number, across: number): Vec3 =>
    axis === 'x' ? [along, height, across] : [across, height, along]
  return {
    length,
    width,
    point(along: number, height: number, across: number): Vec3 {
      const [lx, ly, lz] = local(along, height - y, across)
      return [x + lx, y + ly, z + lz]
    },
    railGrip(pointId: string, along: number, height: number, edge: DeckEdge, direction: -1 | 1): AttachPoint {
      if (
        !pointId ||
        !Number.isFinite(along) ||
        Math.abs(along) > length / 2 ||
        !Number.isFinite(height) ||
        height <= 0 ||
        (edge !== 'negative' && edge !== 'positive')
      )
        throw new ModelDocError('E_PLATFORM_RAIL', '/rails', 'expected edge grip on the deck and finite height')
      return {
        objectId,
        pointId,
        localPosition: local(along, height, (edge === 'negative' ? -1 : 1) * width * 0.46),
        localNormal: [0, 1, 0],
        localForward: [forward[0] ? direction : 0, 0, forward[2] ? direction : 0]
      }
    }
  }
}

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
