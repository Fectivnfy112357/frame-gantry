import type * as Three from 'three'

type V3 = InstanceType<(typeof Three)['Vector3']>
type Cubic = readonly [V3, V3, V3]
type Direction = readonly [x: number, z: number]
type Leaf = Readonly<{ from: number; to: number; first: Direction; middle: Direction; last: Direction; yaw: number }>

/** Differentiate the exact interpolating cubic sampled by the adopted path, not a previous displayed frame. */
export function cubicDifferences(curve: InstanceType<(typeof Three)['CatmullRomCurve3']>) {
  const count = curve.points.length - 1
  return Array.from({ length: count }, (_, segment): Cubic => {
    const points = [0, 1, 2, 3].map((index) => curve.getPoint((segment + index / 3) / count))
    const [a, b, c] = points.slice(1).map((point, index) => point.clone().sub(points[index]!))
    const d1 = a!
    const d2 = b!.sub(a!)
    const d3 = c!.sub(a!).addScaledVector(d2, -2)
    return [d1, d2, d3]
  })
}

export function cubicTangent([a, b, c]: Cubic, fraction: number) {
  const u = 3 * fraction
  return a
    .clone()
    .multiplyScalar(3)
    .addScaledVector(b, 3 * (u - 0.5))
    .addScaledVector(c, (3 * u * u - 6 * u + 2) / 2)
}

/** Local cubic-fraction derivative of atan2(tangent.x, tangent.z). */
export function cubicYawRate(cubic: Cubic, fraction: number) {
  const { x, z } = cubicTangent(cubic, fraction)
  const [, b, c] = cubic
  const curvature = b
    .clone()
    .multiplyScalar(9)
    .addScaledVector(c, 27 * fraction - 9)
  const scale = Math.max(Math.abs(x), Math.abs(z))
  if (!(scale > 0 && Number.isFinite(scale))) return NaN
  const nx = x / scale
  const nz = z / scale
  return (nz * (curvature.x / scale) - nx * (curvature.z / scale)) / (nx * nx + nz * nz)
}

function mix(a: Direction, b: Direction, t = 0.5): Direction {
  return [(1 - t) * a[0] + t * b[0], (1 - t) * a[1] + t * b[1]]
}

function unit([x, z]: Direction): Direction | null {
  const length = Math.hypot(x, z)
  return length > 0 && Number.isFinite(length) ? [x / length, z / length] : null
}

const dot = (a: Direction, b: Direction) => a[0] * b[0] + a[1] * b[1]
const turn = (a: Direction, b: Direction) => Math.atan2(a[1] * b[0] - a[0] * b[1], dot(a, b))

/**
 * Bake an unwrapped yaw in actual path parameter order. A quadratic tangent
 * lies in the convex hull of its three Bézier controls; one open half-plane
 * proves the segment cannot reach zero or turn through a phase branch.
 */
export function continuousPathHeading(cubics: ReturnType<typeof cubicDifferences>, id: string) {
  function refuse(): never {
    throw new Error('E_CHARACTER_RISE_WALK_HEADING: ' + id + ' / path needs a continuous horizontal tangent')
  }
  const leaves: Leaf[] = []
  let lastDirection: Direction | undefined
  let previousYaw = 0
  function append(first: Direction, middle: Direction, last: Direction, from: number, to: number) {
    const a = unit(first)
    const b = unit(middle)
    const c = unit(last)
    if (!a || !c) return refuse()
    const middleAgrees = b ? dot(a, b) > 0 : middle[0] === 0 && middle[1] === 0
    if (middleAgrees && dot(a, c) > 0) {
      if (lastDirection && dot(lastDirection, a) <= 0) return refuse()
      const yaw = lastDirection ? previousYaw + turn(lastDirection, a) : Math.atan2(a[0], a[1])
      leaves.push({ from, to, first, middle, last, yaw })
      previousYaw = yaw + turn(a, c)
      lastDirection = c
      return
    }
    const half = from * 0.5 + to * 0.5
    if (!(from < half && half < to)) return refuse()
    const ab = mix(first, middle)
    const bc = mix(middle, last)
    const mid = mix(ab, bc)
    append(first, ab, mid, from, half)
    append(mid, bc, last, half, to)
  }
  for (const [index, cubic] of cubics.entries()) {
    const a = cubicTangent(cubic, 0)
    const b = cubicTangent(cubic, 0.5)
    const c = cubicTangent(cubic, 1)
    // Compute the middle quadratic control from the exact midpoint sample.
    const source = [a.x, a.z, b.x, b.z, c.x, c.z]
    const scale = Math.max(...source.map(Math.abs))
    if (!(scale > 0 && Number.isFinite(scale))) return refuse()
    const first: Direction = [a.x / scale, a.z / scale]
    const last: Direction = [c.x / scale, c.z / scale]
    const middle: Direction = [
      2 * (b.x / scale) - (first[0] + last[0]) / 2,
      2 * (b.z / scale) - (first[1] + last[1]) / 2
    ]
    append(first, middle, last, index / cubics.length, (index + 1) / cubics.length)
  }
  return (p: number): number => {
    let lo = 0
    let hi = leaves.length - 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (p < leaves[mid]!.to) hi = mid
      else lo = mid + 1
    }
    const leaf = leaves[lo]!
    const t = (p - leaf.from) / (leaf.to - leaf.from)
    const a = unit(leaf.first)!
    const b = unit(mix(mix(leaf.first, leaf.middle, t), mix(leaf.middle, leaf.last, t), t))
    if (!b) return refuse()
    return leaf.yaw + turn(a, b)
  }
}
