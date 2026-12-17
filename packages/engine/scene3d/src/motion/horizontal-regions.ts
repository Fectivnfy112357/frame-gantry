import type { HorizontalObstacle, HorizontalConstraintSource } from './horizontal-contact.ts'

type Bounds = { x0: number; x1: number; z0: number; z1: number }
type Member = { id: string; circle: HorizontalObstacle }
type Node = { bounds: Bounds } & ({ left: Node; right: Node } | { id: string })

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

/** Static collision bounds and resident constraints are independent of visual terrain or camera selection. */
export function prepareHorizontalRegions(
  members: readonly Member[],
  revisionAt: (id: string) => boolean | number = () => true
): HorizontalConstraintSource {
  const circles = new Map<string, HorizontalObstacle>()
  const leaves = members.map(({ id, circle }) => {
    const { x, z, radius } = circle
    if (!id || circles.has(id)) throw new Error('E_GAME_CONSTRAINT_OWNER: duplicate or missing owner')
    if (![x, z, radius].every(Number.isFinite) || radius <= 0)
      throw new Error('E_GAME_STEP_STATE: invalid horizontal obstacle')
    circles.set(id, Object.freeze({ x, z, radius }))
    const span = [x - radius, x + radius, z - radius, z + radius]
    // Overflow in the broad phase must not discard a constraint.
    const area = span.every(Number.isFinite)
      ? bounds(span[0]!, span[1]!, span[2]!, span[3]!)
      : { x0: -Infinity, x1: Infinity, z0: -Infinity, z1: Infinity }
    return { id, bounds: area }
  })
  leaves.sort((a, b) => a.bounds.x0 - b.bounds.x0 || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))
  function tree(from: number, to: number): Node {
    if (to - from === 1) return leaves[from]!
    const mid = from + Math.floor((to - from) / 2)
    const left = tree(from, mid)
    const right = tree(mid, to)
    return { left, right, bounds: union(left.bounds, right.bounds) }
  }
  const root = leaves.length ? tree(0, leaves.length) : undefined
  function gather(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    read: (id: string) => void
  ): readonly HorizontalObstacle[] {
    const result: HorizontalObstacle[] = []
    const area = [x0, z0, x1, z1].every(Number.isFinite) ? bounds(x0, x1, z0, z1) : undefined
    function visit(node: Node) {
      const other = node.bounds
      if (area && (other.x1 < area.x0 || other.x0 > area.x1 || other.z1 < area.z0 || other.z0 > area.z1)) return
      if ('id' in node) {
        read(node.id)
        result.push(circles.get(node.id)!)
      } else {
        visit(node.left)
        visit(node.right)
      }
    }
    if (root) visit(root)
    return result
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
    count: circles.size,
    gather(x0, z0, x1, z1) {
      return gather(x0, z0, x1, z1, (id) => {
        revision(id)
      })
    },
    openStep() {
      const seen = new Map<string, true | number>()
      return {
        gather(x0, z0, x1, z1) {
          return gather(x0, z0, x1, z1, (id) => {
            const previous = seen.get(id)
            if (previous === undefined) seen.set(id, revision(id))
            else confirm(id, previous)
          })
        },
        validate() {
          for (const [id, expected] of seen) confirm(id, expected)
        }
      }
    }
  }
}
