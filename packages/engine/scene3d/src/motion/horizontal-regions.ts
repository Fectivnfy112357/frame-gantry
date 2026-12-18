import type { HorizontalObstacle, HorizontalConstraintSource } from './horizontal-contact.ts'

type Bounds = { x0: number; x1: number; z0: number; z1: number }
type Member = { id: string; circle: HorizontalObstacle; stationaryRadius?: number }
type Record = {
  id: string
  bounds: Bounds
  shape: readonly [x: number, z: number, radius: number]
  stationaryRadius?: number
}
type Node = { bounds: Bounds } & ({ left: Node; right: Node } | { members: readonly Record[] })
type Page = Extract<Node, { members: readonly Record[] }>
type Payload = ReadonlyMap<string, HorizontalObstacle>

// Internal packing granularity, not a distance cutoff: every intersected
// owner is still gathered, even when its centre is outside the query.
const ownersPerPage = 16
const expand = (n: number) => Math.max(Number.MIN_VALUE, Math.abs(n) * Number.EPSILON * 8)

function bounds(x0: number, x1: number, z0: number, z1: number): Bounds {
  return {
    x0: Math.min(x0, x1) - expand(Math.max(Math.abs(x0), Math.abs(x1))),
    x1: Math.max(x0, x1) + expand(Math.max(Math.abs(x0), Math.abs(x1))),
    z0: Math.min(z0, z1) - expand(Math.max(Math.abs(z0), Math.abs(z1))),
    z1: Math.max(z0, z1) + expand(Math.max(Math.abs(z0), Math.abs(z1)))
  }
}

function union(a: Bounds, b: Bounds): Bounds {
  return { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), z0: Math.min(a.z0, b.z0), z1: Math.max(a.z1, b.z1) }
}

function intersects(a: Bounds, b: Bounds): boolean {
  return !(b.x1 < a.x0 || b.x0 > a.x1 || b.z1 < a.z0 || b.z0 > a.z1)
}

function tree(members: Record[]): Node {
  const area = members.map((member) => member.bounds).reduce(union)
  const axis = area.x1 - area.x0 >= area.z1 - area.z0 ? 0 : 1
  members.sort((a, b) => a.shape[axis] - b.shape[axis] || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))
  if (members.length <= ownersPerPage) return { bounds: area, members }
  const mid = Math.floor(members.length / 2)
  return { bounds: area, left: tree(members.slice(0, mid)), right: tree(members.slice(mid)) }
}

/**
 * Scene-owned static collision data, independent of visual tiles and camera.
 * The directory keeps stable source geometry; a step materializes only the
 * pages it touches. Failed steps never replace the previous resident set.
 */
export function prepareHorizontalRegions(
  members: readonly Member[],
  revisionAt: ((id: string) => boolean | number) & { validateDirectory?(): void } = () => true
): HorizontalConstraintSource {
  const ids = new Set<string>()
  const leaves = members.map(({ id, circle, stationaryRadius }): Record => {
    const { x, z, radius } = circle
    if (!id || ids.has(id)) throw new Error('E_GAME_CONSTRAINT_OWNER: duplicate or missing owner')
    if (![x, z, radius].every(Number.isFinite) || radius <= 0)
      throw new Error('E_GAME_STEP_STATE: invalid horizontal obstacle')
    if (
      stationaryRadius !== undefined &&
      (!Number.isFinite(stationaryRadius) || stationaryRadius <= 0 || stationaryRadius > radius)
    )
      throw new Error('E_GAME_STEP_STATE: invalid stationary proxy radius')
    ids.add(id)
    const span = [x - radius, x + radius, z - radius, z + radius]
    // Overflow in the broad phase must not discard a constraint.
    const area = span.every(Number.isFinite)
      ? bounds(span[0]!, span[1]!, span[2]!, span[3]!)
      : { x0: -Infinity, x1: Infinity, z0: -Infinity, z1: Infinity }
    return { id, bounds: area, shape: [x, z, radius], stationaryRadius }
  })
  const root = leaves.length ? tree(leaves) : undefined
  let resident = new Map<Page, Payload>()
  function gather(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    read: (id: string) => void,
    getPage: (page: Page) => Payload
  ): readonly HorizontalObstacle[] {
    const result: HorizontalObstacle[] = []
    const area = [x0, z0, x1, z1].every(Number.isFinite) ? bounds(x0, x1, z0, z1) : undefined
    function visit(node: Node) {
      if (area && !intersects(area, node.bounds)) return
      if ('members' in node) {
        for (const member of node.members) {
          if (area && !intersects(area, member.bounds)) continue
          read(member.id)
          result.push(getPage(node).get(member.id)!)
        }
      } else {
        visit(node.left)
        visit(node.right)
      }
    }
    if (root) visit(root)
    return result
  }
  function hydrate(page: Page): Payload {
    return new Map(
      page.members.map(({ id, shape: [x, z, radius], stationaryRadius }) => [
        id,
        Object.freeze({ x, z, radius, ownerId: id, ...(stationaryRadius === undefined ? {} : { stationaryRadius }) })
      ])
    )
  }
  function getPage(pages: Map<Page, Payload>, page: Page): Payload {
    const existing = pages.get(page)
    if (existing) return existing
    const payload = resident.get(page) ?? hydrate(page)
    pages.set(page, payload)
    return payload
  }
  function revision(id: string): true | number {
    const value = revisionAt(id)
    if (value === false) throw new Error('E_GAME_CONSTRAINT_MISSING: ' + id)
    if (value === true || (Number.isSafeInteger(value) && value >= 0)) return value
    throw new Error('E_GAME_CONSTRAINT_OWNER: invalid revision for ' + id)
  }
  function confirm(id: string, expected: true | number) {
    if (revision(id) !== expected) throw new Error('E_GAME_CONSTRAINT_STALE: ' + id)
  }
  return {
    count: ids.size,
    gather(x0, z0, x1, z1) {
      revisionAt.validateDirectory?.()
      const pages = new Map<Page, Payload>()
      return gather(x0, z0, x1, z1, revision, (page) => getPage(pages, page))
    },
    openStep() {
      // The mounted scene can invalidate its static directory, not just
      // an owner already reached by the old swept-box lookup.
      revisionAt.validateDirectory?.()
      const seen = new Map<string, true | number>()
      const pages = new Map<Page, Payload>()
      let closed = false
      const requireOpen = () => {
        if (closed) throw new Error('E_GAME_CONSTRAINT_OWNER: step already closed')
      }
      const check = () => {
        requireOpen()
        try {
          revisionAt.validateDirectory?.()
          for (const [id, expected] of seen) confirm(id, expected)
        } catch (error) {
          closed = true
          throw error
        }
      }
      return {
        check,
        gather(x0, z0, x1, z1) {
          requireOpen()
          try {
            return gather(
              x0,
              z0,
              x1,
              z1,
              (id) => {
                const previous = seen.get(id)
                if (previous === undefined) seen.set(id, revision(id))
                else confirm(id, previous)
              },
              (page) => getPage(pages, page)
            )
          } catch (error) {
            closed = true
            throw error
          }
        },
        validate() {
          check()
          closed = true
          resident = pages
        }
      }
    }
  }
}
