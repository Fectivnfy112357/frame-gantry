import type { Vec3 } from '../model-doc.ts'
import type { CameraSpec } from '../scene-doc.ts'

type Polynomial = [number, number, number, number]
type Segment = [Polynomial, Polynomial, Polynomial]
type Curve = { line: [Vec3, Vec3] } | { segments: Segment[] }

export type ScenePathInput = Pick<Extract<CameraSpec, { type: 'path'; points: Vec3[] }>, 'points' | 'lookAt' | 'loop'>
export type PathCoefficients = { position: Curve; lookAt: Curve | null }

function prepareCurve(points: Vec3[], closed: boolean): Curve {
  if (!closed && points.length === 2) return { line: [points[0]!, points[1]!] }
  const count = points.length
  const at = (i: number) => points[closed ? ((i % count) + count) % count : i]
  return {
    segments: points.slice(0, closed ? count : count - 1).map((begin, i) => {
      const end = at(i + 1)!
      const left = at(i - 1)
      const right = at(i + 2)
      // Uniform Catmull–Rom with tangents from the immediately adjacent
      // knots (tension .5); end tangents use reflected endpoint knots.
      return begin.map((p1, axis): Polynomial => {
        const p2 = end[axis]!
        const p0 = left ? left[axis]! : p1 - p2 + p1
        const p3 = right ? right[axis]! : p2 - p1 + p2
        const t0 = 0.5 * (p2 - p0)
        const t1 = 0.5 * (p3 - p1)
        return [p1, t0, -3 * p1 + 3 * p2 - 2 * t0 - t1, 2 * p1 - 2 * p2 + t0 + t1]
      }) as Segment
    })
  }
}

export function preparePathCoefficients(spec: ScenePathInput): PathCoefficients {
  return {
    position: prepareCurve(spec.points, spec.loop === true),
    lookAt: Array.isArray(spec.lookAt[0]) ? prepareCurve(spec.lookAt as Vec3[], spec.loop === true) : null
  }
}

export function pathSampler(curve: Curve): (t: number) => Vec3 {
  if ('line' in curve) {
    const [a, b] = curve.line
    return (t) => a.map((value, i) => value + (b[i]! - value) * t) as Vec3
  }
  return (t) => {
    const point = t * curve.segments.length
    const index = Math.min(curve.segments.length - 1, Math.floor(point))
    const x = point - index
    const x2 = x * x
    const x3 = x2 * x
    return curve.segments[index]!.map(([p0, p1, p2, p3]) => p0 + p1 * x + p2 * x2 + p3 * x3) as Vec3
  }
}
