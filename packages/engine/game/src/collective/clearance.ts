import { axes, type Point } from './distribution.ts'

type Range = readonly [number, number]
type Box = readonly [Range, Range, Range]
type Path = Readonly<{
  id: string
  targetId: string
  arrival: number
  target: Point
  at(seconds: number): { position: Point }
  bounds(lo: number, hi: number): Box
}>

// One representable step outwards encloses each rounded arithmetic operation.
const bits = new DataView(new ArrayBuffer(8))
function next(value: number, up: boolean): number {
  if (!Number.isFinite(value)) return value
  if (value === 0) return up ? Number.MIN_VALUE : -Number.MIN_VALUE
  bits.setFloat64(0, value)
  bits.setBigUint64(0, bits.getBigUint64(0) + (value > 0 === up ? 1n : -1n))
  return bits.getFloat64(0)
}
const exact = (value: number): Range => [value, value]
const enclose = (lo: number, hi: number): Range =>
  !Number.isFinite(lo) || !Number.isFinite(hi) ? [-Infinity, Infinity] : [next(lo, false), next(hi, true)]
const union = (a: Range, b: Range): Range => [Math.min(a[0], b[0]), Math.max(a[1], b[1])]
const add = (a: Range, b: Range): Range => enclose(a[0] + b[0], a[1] + b[1])
const sub = (a: Range, b: Range): Range => enclose(a[0] - b[1], a[1] - b[0])
function mul(a: Range, b: Range): Range {
  const xs = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]]
  return enclose(Math.min(...xs), Math.max(...xs))
}
function dividePositive(a: Range, b: number): Range {
  return enclose(a[0] / b, a[1] / b)
}

/** Encloses the emitted floating-point sampler, including its exact endpoint branches. */
export function pathBounds(origin: Point, velocity: Point, target: Point, from: number, to: number) {
  const dt = to - from
  return (lo: number, hi: number): Box => {
    if (lo >= to) return [exact(target[0]), exact(target[1]), exact(target[2])]
    const u = dividePositive(sub([lo, Math.min(hi, to)], exact(from)), dt)
    const u2 = mul(u, u)
    const u3 = mul(u2, u)
    const displacement = sub(mul(exact(3), u2), mul(exact(2), u3))
    const tangent = mul(exact(dt), add(sub(u3, mul(exact(2), u2)), u))
    function axis(i: (typeof axes)[number]): Range {
      let r = add(
        add(exact(origin[i]), mul(displacement, exact(target[i] - origin[i]))),
        mul(tangent, exact(velocity[i]))
      )
      if (lo <= from) r = union(r, exact(origin[i]))
      if (hi >= to) r = union(r, exact(target[i]))
      return r
    }
    return [axis(0), axis(1), axis(2)]
  }
}

function distance(a: Box, b: Box): Range {
  let sum = exact(0)
  for (const axis of axes) {
    const [lo, hi] = sub(a[axis], b[axis])
    const min = lo <= 0 && hi >= 0 ? 0 : Math.min(Math.abs(lo), Math.abs(hi))
    const max = Math.max(Math.abs(lo), Math.abs(hi))
    sum = add(sum, enclose(min * min, max * max))
  }
  const [lo, hi] = enclose(Number.isFinite(sum[0]) ? Math.sqrt(Math.max(0, sum[0])) : 0, Math.sqrt(Math.max(0, sum[1])))
  return [Math.max(0, lo), hi]
}
const asBox = (p: Point): Box => [exact(p[0]), exact(p[1]), exact(p[2])]

// Bound one mount's work regardless of how many paths overlap. Issue sizes
// have a separate cap; the complete O(n) deadline report is inexpensive.
const maxClearanceWork = 32768
const maxClearanceIssues = 1024
const maxPairRefinements = 8192

/** Diagnostics do not rewrite the trajectory. Any exhausted subdivision is reported as uncertain. */
export function reportClearance(paths: readonly Path[], start: number, required: number) {
  const end = paths.reduce((max, { arrival }) => Math.max(max, arrival), start)
  const deadlines = paths.map(({ id, targetId, arrival, target, at }) => {
    const p = at(arrival).position
    return {
      id,
      targetId,
      seconds: arrival,
      residual: Math.hypot(p[0] - target[0], p[1] - target[1], p[2] - target[2])
    }
  })
  const issues: Array<{
    pair: readonly [string, string]
    status: 'violated' | 'uncertain'
    deficit: Range
  }> = []
  // Skip pairs whose full-window x intervals already prove sufficient separation.
  const idOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  const order = paths
    .map((path) => ({ path, x: path.bounds(start, end)[0] }))
    .sort((a, b) => a.x[0] - b.x[0] || idOrder(a.path.id, b.path.id))
  const amountResolution = required * 1e-8
  let remaining = maxClearanceWork
  let coverage: 'complete' | 'budget-exhausted' = 'complete'
  scan: for (let i = 0; i < order.length; i++) {
    const a = order[i]!
    for (let j = i + 1; j < order.length; j++) {
      const b = order[j]!
      if (next(b.x[0] - a.x[1], false) >= required) break
      if (remaining-- <= 0 || issues.length >= maxClearanceIssues) {
        coverage = 'budget-exhausted'
        break scan
      }
      const times = [...new Set([start, a.path.arrival, b.path.arrival, end])].sort((x, y) => x - y)
      const pending = times.slice(1).map((hi, index) => [times[index]!, hi] as const)
      let upper = Infinity
      function witness(t: number) {
        const pa = a.path.at(t).position
        const pb = b.path.at(t).position
        upper = Math.min(upper, pa.every((value, axis) => value === pb[axis]) ? 0 : distance(asBox(pa), asBox(pb))[1])
      }
      // Check all deadline boundaries before one interval can spend the
      // refinement budget. The earlier arrival remains stationary thereafter.
      for (const t of times) witness(t)
      let lower = Infinity
      let refinements = maxPairRefinements
      while (pending.length) {
        if (remaining-- <= 0) {
          coverage = 'budget-exhausted'
          // Unvisited intervals might contain a closer approach. Keep any
          // sampled witness but allow the full requested deficit as the bound.
          lower = 0
          break
        }
        if (upper === 0) {
          lower = 0
          break
        }
        const [lo, hi] = pending.pop()!
        const bound = distance(a.path.bounds(lo, hi), b.path.bounds(lo, hi))[0]
        if (bound >= required || bound >= upper) {
          lower = Math.min(lower, bound)
          continue
        }
        const mid = lo + (hi - lo) / 2
        witness(mid)
        if (upper === 0) {
          lower = 0
          break
        }
        if (upper - bound <= amountResolution || !(mid > lo && mid < hi) || --refinements <= 0) {
          lower = Math.min(lower, bound)
          continue
        }
        pending.push([mid, hi], [lo, mid])
      }
      if (lower >= required) continue
      const deficitLo = upper === 0 ? required : Math.max(0, next(required - upper, false))
      const deficitHi = Math.min(required, next(required - lower, true))
      const pair = [a.path.id, b.path.id].sort() as [string, string]
      issues.push({ pair, status: deficitLo > 0 ? 'violated' : 'uncertain', deficit: [deficitLo, deficitHi] })
      if (coverage === 'budget-exhausted') break scan
    }
  }
  issues.sort((a, b) => idOrder(a.pair[0], b.pair[0]) || idOrder(a.pair[1], b.pair[1]))
  return { required, window: [start, end] as const, deadlines, coverage, issues }
}
