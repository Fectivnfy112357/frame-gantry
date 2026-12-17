import type { Quat, Vec3 } from '@framegantry/schema'
import { hingePose } from './hinge-pose.ts'
import type { FixedPieceBox } from '../set-pieces.ts'

type Arm = Readonly<{ shoulder: Vec3; wristOffset: Vec3; palmTip: Vec3 }>
type ArmRotations = Readonly<{ shoulder: Quat; elbow: Quat }>

/** Choose a reachable lateral half-space around the same stationary boxes
 * drawn by SetPieces. The prediction only selects constraints; it is not
 * the adopted pose or a contact. Yaw is fixed and body pitch rotates about
 * its local X axis, so local lateral bounds are invariant through descent.
 */
export function resolvePalmClearance(
  T: typeof import('three'),
  arms: readonly Arm[],
  predicted: Vec3,
  launch: Vec3,
  yaw: number,
  widthScale: number,
  solids: readonly FixedPieceBox[]
): { poses: ArmRotations[]; lateral: (point: readonly number[]) => number; side: 1 | -1; bound: number } | null {
  const blocked = solids.filter(({ min, max }) => predicted.every((value, i) => value >= min[i]! && value <= max[i]!))
  if (!blocked.length) return null
  if (!Number.isFinite(widthScale) || widthScale <= 0) throw Error('E_DIVE_CONSTRAINT: unsupported body scale')
  const amountX = Math.cos(yaw)
  const amountZ = -Math.sin(yaw)
  const lateral = (point: readonly number[]) => point[0]! * amountX + point[2]! * amountZ
  const base = lateral(launch)
  let min = Infinity
  let max = -Infinity
  for (const box of blocked) {
    for (const x of [box.min[0], box.max[0]]) {
      for (const z of [box.min[2], box.max[2]]) {
        const coordinate = lateral([x, 0, z])
        min = Math.min(min, coordinate)
        max = Math.max(max, coordinate)
      }
    }
  }
  // This is a binary64 spatial-domain guard, not an author control or a clearance distance.
  const eps = 128 * Number.EPSILON * Math.max(1, Math.abs(base), Math.abs(min), Math.abs(max))
  const options = [
    { side: -1 as const, bound: min, target: (min - base - eps) / widthScale },
    { side: 1 as const, bound: max, target: (max - base + eps) / widthScale }
  ].sort((a, b) => Math.abs(a.target) - Math.abs(b.target) || a.side - b.side)
  const axis = new T.Vector3(0, 0, 1)
  const rotation = (angle: number): Quat => new T.Quaternion().setFromAxisAngle(axis, angle).toArray()
  for (const { target, side, bound } of options) {
    const poses: ArmRotations[] = []
    for (const { shoulder, wristOffset, palmTip } of arms) {
      // Planar solver owns the two actual links; reject nonplanar rest chains.
      if (wristOffset[0] || wristOffset[2] || palmTip[0] || palmTip[2])
        throw Error('E_DIVE_CONSTRAINT: unsupported nonplanar arm')
      const first = -wristOffset[1]
      const second = -palmTip[1]
      const distance = target - shoulder[0]
      const total = first + second
      if (!(Math.abs(distance) < total)) break
      const rise = Math.min(total * 0.9, Math.sqrt((total - Math.abs(distance)) * (total + Math.abs(distance))))
      const pose = hingePose(first, second, -distance, -rise)
      if (pose.residual > Number.EPSILON * total * 16) break
      poses.push({ shoulder: rotation(pose.first), elbow: rotation(pose.second) })
    }
    if (poses.length === arms.length) return { poses, lateral, side, bound }
  }
  throw Error('E_DIVE_CONSTRAINT: fixed obstacle leaves no reachable terminal clearance')
}
