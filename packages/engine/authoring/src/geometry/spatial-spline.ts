import type { Vec3 } from '@framegantry/schema'
import { fail } from '../errors.ts'
import { at } from '../types.ts'

/** Sample the authored Hermite shape. Closed results do not duplicate the seam vertex. */
export function sampleSpline3(points: readonly Vec3[], tension: number, closed: boolean, segments: number): Vec3[] {
  const n = points.length
  if (n < 2) fail('E_AUTHORING_CAMERA_SPLINE', '/spline/points', 'camera path needs at least 2 points')
  if (!Number.isFinite(tension) || tension < 0 || tension > 1)
    fail('E_AUTHORING_CAMERA_SPLINE', '/spline/tension', 'tension must be within [0,1]')
  if (!Number.isInteger(segments) || segments < 1)
    fail('E_AUTHORING_CAMERA_SPLINE', '/segments', 'segments must be a positive integer')
  const pick = (i: number): Vec3 => at(points, closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)))
  const s = 1 - tension
  const out: Vec3[] = []
  const spans = closed ? n : n - 1
  for (let i = 0; i < spans; i++) {
    const p0 = pick(i - 1)
    const p1 = pick(i)
    const p2 = pick(i + 1)
    const p3 = pick(i + 2)
    out.push(p1)
    for (let k = 1; k < segments; k++) {
      const t = k / segments
      const t2 = t * t
      const t3 = t2 * t
      const h10 = t3 - 2 * t2 + t
      const h01 = -2 * t3 + 3 * t2
      const h11 = t3 - t2
      const out3: Vec3 = [0, 0, 0]
      for (let axis = 0; axis < 3; axis++) {
        const m1 = (s * ((p2[axis] as number) - (p0[axis] as number))) / 2
        const m2 = (s * ((p3[axis] as number) - (p1[axis] as number))) / 2
        // h00 + h01 = 1. Interpolate displacements to keep coincident control
        // points exactly stationary even when their shared origin is large.
        const base = p1[axis] as number
        out3[axis] = base + (h01 * ((p2[axis] as number) - base) + h10 * m1 + h11 * m2)
      }
      out.push(out3)
    }
  }
  if (!closed) out.push(pick(n - 1))
  return out
}
