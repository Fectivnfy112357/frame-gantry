import type { Quat, RootSample, Vec3 } from '@framegantry/schema'
import { solveLocalPose, type SolvedJoint } from '../src/character/pose.ts'
import { setPieceWorldSupportFrame } from '../src/set-pieces.ts'

/** Internal Three host example: the caller owns the explicitly selected set-piece group and clock. */
export function mountMovingSupport(
  T: typeof import('three'),
  options: {
    scene: any
    support: object
    supportOwner: Parameters<typeof setPieceWorldSupportFrame>[3]
    localFoot: Vec3
    rootAt(seconds: number): RootSample
    clockAt(seconds: number): Parameters<typeof setPieceWorldSupportFrame>[1]
    phase: readonly [number, number]
    boneLength: number
  }
) {
  const { scene, support, rootAt, clockAt, boneLength } = options
  const [from, to] = options.phase
  const anchor = new T.Vector3(...options.localFoot)
  if (![from, to, boneLength, ...anchor.toArray()].every(Number.isFinite) || !(from < to && boneLength > 0))
    throw Error('E_SUPPORT_PHASE')
  const zero: Vec3 = [0, 0, 0]
  const root = new T.Group()
  const hip = new T.Group()
  const knee = new T.Group()
  const foot = new T.Group()
  const material = new T.MeshBasicMaterial({ color: 0x36bac9 })
  const bone = new T.BoxGeometry(boneLength * 0.15, boneLength, boneLength * 0.15)
  for (const joint of [hip, knee]) {
    const mesh = new T.Mesh(bone, material)
    mesh.position.y = -boneLength / 2
    joint.add(mesh)
  }
  knee.add(foot)
  hip.add(knee)
  root.add(hip)
  scene.add(root)
  const axis = new T.Vector3(0, 0, 1)

  function drawAt(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < from || seconds >= to) throw Error('E_SUPPORT_PHASE')
    const motion = rootAt(seconds)
    // This example deliberately has an upright, independently authored
    // root and an XY leg plane. A spatial target outside that plane fails.
    if (motion.seconds !== seconds || motion.quaternion.some((value, i) => value !== (i === 3 ? 1 : 0)))
      throw Error('E_SUPPORT_ROOT')
    const frame = setPieceWorldSupportFrame(support, clockAt(seconds), 'right', options.supportOwner)
    const offset = anchor.clone().applyQuaternion(new T.Quaternion(...frame.quaternion))
    const target = offset
      .clone()
      .add(new T.Vector3(...frame.position))
      .sub(new T.Vector3(...motion.position))
    const drift = new T.Vector3(...frame.worldAngularVelocity)
      .cross(offset)
      .add(new T.Vector3(...frame.worldVelocity))
      .sub(new T.Vector3(...motion.worldVelocity))
    const distance = Math.hypot(target.x, target.y)
    if (target.z !== 0 || drift.z !== 0 || !(distance > 0 && distance < 2 * boneLength)) throw Error('E_SUPPORT_REACH')
    const ratio = distance / (2 * boneLength)
    const bend = Math.acos(ratio)
    const bendRate =
      -(target.x * drift.x + target.y * drift.y) / (distance * 2 * boneLength * Math.sqrt(1 - ratio * ratio))
    const azimuth = Math.atan2(target.x, -target.y)
    const azimuthRate = (target.x * drift.y - target.y * drift.x) / (distance * distance)
    const rotation = (angle: number): Quat => new T.Quaternion().setFromAxisAngle(axis, angle).toArray()
    const lower: Vec3 = [0, -boneLength, 0]
    const joints: SolvedJoint[] = [
      {
        id: 'hip',
        parent: null,
        localPosition: zero,
        localRotation: rotation(azimuth - bend),
        localVelocity: zero,
        angularVelocity: [0, 0, azimuthRate - bendRate]
      },
      {
        id: 'knee',
        parent: 'hip',
        localPosition: lower,
        localRotation: rotation(2 * bend),
        localVelocity: zero,
        angularVelocity: [0, 0, 2 * bendRate]
      }
    ]
    const pose = solveLocalPose(T, motion, zero, joints, [
      { id: 'sole', joint: 'knee', localPosition: lower, localVelocity: zero }
    ])
    root.position.set(...motion.position)
    root.quaternion.set(...motion.quaternion)
    for (const [node, sample] of [
      [hip, pose.joints[0]!],
      [knee, pose.joints[1]!]
    ] as const) {
      node.position.set(...sample.localPosition)
      node.quaternion.set(...sample.localRotation)
    }
    foot.position.set(...lower)
    return pose
  }

  return {
    root,
    foot,
    drawAt,
    dispose() {
      scene.remove(root)
      bone.dispose()
      material.dispose()
    }
  }
}
