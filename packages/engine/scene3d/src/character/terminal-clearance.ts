import type { Quat, Vec3 } from '@framegantry/schema'
import { hingePose } from './hinge-pose.ts'
import type { DiveConstraint } from './dive-constraint-sources.ts'

type Arm = Readonly<{ shoulder: Vec3; wristOffset: Vec3; palmTip: Vec3 }>
export type ArmRotations = Readonly<{ shoulder: Quat; elbow: Quat }>
type Interval = readonly [number, number]
type Bounds = NonNullable<DiveConstraint['bounds']>

const precision = (...v: number[]) => 128 * Number.EPSILON * Math.max(1, ...v.map(Math.abs))
const ordered = (a: number, b: number): Interval => [Math.min(a, b), Math.max(a, b)]
const scale = ([a, b]: Interval, by: number) => ordered(a * by, b * by)
const add = ([a, b]: Interval, [c, d]: Interval): Interval => [a + c, b + d]

interface Flight {
  launch: Vec3
  velocity: Vec3
  gravity: number
  yaw: number
  angleLimit: number
  rotationTime: number
  end: number
  widthScale: number
  prelaunchDip: number
}
export function diveTerminalTrack(flight: Flight, local: Vec3) {
  const { launch, velocity, gravity, yaw, angleLimit, rotationTime, end, widthScale, prelaunchDip } = flight
  const cYaw = Math.cos(yaw),
    sYaw = Math.sin(yaw)
  const roll = local[0] * widthScale
  const pitch = (t: number) => angleLimit * Math.min(1, Math.max(0, t / rotationTime))
  function point(t: number): Vec3 {
    const u = Math.max(0, t)
    const p = pitch(u),
      c = Math.cos(p),
      s = Math.sin(p)
    const forward = local[1] * s + local[2] * c
    const dip = t < 0 && t > -0.38 ? prelaunchDip * Math.sin(Math.PI * (1 + t / 0.38)) ** 2 : 0
    return [
      launch[0] + velocity[0] * u + cYaw * roll + sYaw * forward,
      launch[1] + (velocity[1] - (gravity * u) / 2) * u + local[1] * c - local[2] * s - dip,
      launch[2] + velocity[2] * u - sYaw * roll + cYaw * forward
    ]
  }
  function sweep(a: number, b: number): Bounds {
    const s = Math.max(0, a),
      t = Math.max(0, b)
    const p = pitch(s),
      q = pitch(t)
    // Pitch is monotonic and bounded below pi. Include an interior sine
    // maximum and the ballistic apex, not just frame samples.
    const sin: Interval = [
      Math.min(Math.sin(p), Math.sin(q)),
      p <= Math.PI / 2 && q >= Math.PI / 2 ? 1 : Math.max(Math.sin(p), Math.sin(q))
    ]
    const cos: Interval = [Math.cos(q), Math.cos(p)]
    const forward = add(scale(sin, local[1]), scale(cos, local[2]))
    const vx = add(
      ordered(launch[0] + velocity[0] * s, launch[0] + velocity[0] * t),
      add([cYaw * roll, cYaw * roll], scale(forward, sYaw))
    )
    const vz = add(
      ordered(launch[2] + velocity[2] * s, launch[2] + velocity[2] * t),
      add([-sYaw * roll, -sYaw * roll], scale(forward, cYaw))
    )
    const height = (u: number) => launch[1] + (velocity[1] - (gravity * u) / 2) * u
    const apex = Math.max(s, Math.min(t, velocity[1] / gravity))
    // Before launch the root is frozen apart from the small, authored crouch.
    const dipAt = (u: number) => prelaunchDip * Math.sin(Math.PI * (1 + Math.min(0, u) / 0.38)) ** 2
    const maxDip = a <= -0.19 && b >= -0.19 ? prelaunchDip : Math.max(dipAt(a), dipAt(b))
    const minDip = Math.min(dipAt(a), dipAt(b))
    const vy = add(
      [Math.min(height(s), height(t)) - maxDip, height(apex) - minDip],
      add(scale(cos, local[1]), scale(sin, -local[2]))
    )
    // Pad using operand scale (including cancellation), not just the final
    // coordinate. This also covers the quaternion-vs-trig representation of
    // the same pose used by drawing. Unrepresentable boxes cannot certify.
    const margin = precision(...launch, ...velocity.map((v) => v * t), gravity * t * t, roll, ...local, prelaunchDip)
    return {
      min: [vx[0] - margin, vy[0] - margin, vz[0] - margin],
      max: [vx[1] + margin, vy[1] + margin, vz[1] + margin]
    }
  }
  // The displayed endpoint is frozen outside this time span.
  return { point, sweep, from: -0.38, to: end }
}
type Track = ReturnType<typeof diveTerminalTrack>

function separated(a: Bounds, b: Bounds): boolean {
  return a.min.some((value, i) => {
    const pad = precision(value, a.max[i]!, b.min[i]!, b.max[i]!)
    return value > b.max[i]! + pad || a.max[i]! < b.min[i]! - pad
  })
}

/** Conservative certificate, not a sampler: no span is accepted unless a
 * separating coordinate is bounded for the whole span. An actual hit or an
 * unresolved bounded search rejects that pose.
 */
export function certifyDiveClearance(tracks: readonly Track[], solids: readonly DiveConstraint[]): string | null {
  for (const { id, bounds, supported } of solids) {
    if (!bounds) return id + ': declared motion has no finite source envelope'
    for (const track of tracks) {
      const spans: Array<readonly [number, number, number]> = [[track.from, track.to, 0]]
      let remaining = 4096
      while (spans.length) {
        const [a, b, depth] = spans.pop()!
        if (separated(track.sweep(a, b), bounds)) continue
        const mid = a + (b - a) / 2
        if ([a, mid, b].some((t) => track.point(t).every((v, i) => v >= bounds.min[i]! && v <= bounds.max[i]!)))
          return (
            id +
            (supported
              ? ': contains an evaluated terminal point'
              : ': unsupported declared collider may intersect the terminal sweep')
          )
        if (depth >= 48 || --remaining === 0 || !(mid > a && mid < b))
          return (
            id +
            (supported
              ? ': unresolved continuous terminal clearance'
              : ': unsupported declared collider may intersect the terminal sweep')
          )
        spans.push([mid, b, depth + 1], [a, mid, depth + 1])
      }
    }
  }
  return null
}

/** After the same unconstrained pose encounters a constraint, try deterministic
 * reachable lateral alternatives at the edges of all declared fixed volumes.
 * No alternative is adopted unless the real FK path passes all constraints.
 */
export function resolvePalmClearance(
  T: typeof import('three'),
  arms: readonly Arm[],
  launch: Vec3,
  yaw: number,
  widthScale: number,
  solids: readonly DiveConstraint[],
  validate: (rotations: readonly ArmRotations[]) => string | null,
  blockedBy: string
): ArmRotations[] {
  if (!Number.isFinite(widthScale) || widthScale <= 0) throw Error('E_DIVE_CONSTRAINT: unsupported body scale')
  const cx = Math.cos(yaw),
    cz = -Math.sin(yaw)
  const base = launch[0] * cx + launch[2] * cz
  const targets = [
    ...new Set(
      solids.flatMap(({ bounds, supported }) => {
        if (!supported || !bounds) return []
        const { min, max } = bounds
        const values = [
          min[0] * cx + min[2] * cz,
          min[0] * cx + max[2] * cz,
          max[0] * cx + min[2] * cz,
          max[0] * cx + max[2] * cz
        ]
        const lo = Math.min(...values),
          hi = Math.max(...values)
        const guard = 8 * precision(base, lo, hi)
        return [(lo - base - guard) / widthScale, (hi - base + guard) / widthScale]
      })
    )
  ].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b)
  const axis = new T.Vector3(0, 0, 1)
  const rotation = (angle: number): Quat => new T.Quaternion().setFromAxisAngle(axis, angle).toArray()
  let lastFailure = blockedBy
  for (const target of targets) {
    const poses: ArmRotations[] = []
    for (const { shoulder, wristOffset, palmTip } of arms) {
      if (wristOffset[0] || wristOffset[2] || palmTip[0] || palmTip[2])
        throw Error('E_DIVE_CONSTRAINT: unsupported nonplanar arm')
      const first = -wristOffset[1],
        second = -palmTip[1]
      const distance = target - shoulder[0]
      const total = first + second
      if (!(Math.abs(distance) < total)) break
      const rise = Math.min(total * 0.9, Math.sqrt((total - Math.abs(distance)) * (total + Math.abs(distance))))
      const pose = hingePose(first, second, -distance, -rise)
      if (pose.residual > Number.EPSILON * total * 16) break
      poses.push({ shoulder: rotation(pose.first), elbow: rotation(pose.second) })
    }
    if (poses.length !== arms.length) continue
    const problem = validate(poses)
    if (problem === null) return poses
    lastFailure = problem
  }
  throw Error('E_DIVE_CONSTRAINT: no certified reachable pose; prediction ' + blockedBy + '; candidate ' + lastFailure)
}
