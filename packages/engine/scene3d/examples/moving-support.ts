import type { Quat, RootSample, Vec3 } from '@framegantry/schema'
import { solveLocalPose, type SolvedJoint } from '../src/character/pose.ts'
import { raySurface } from '../src/geometry/intersections.ts'
import { setPieceWorldSupportFrame } from '../src/set-pieces.ts'

/** Internal Three host example: the caller owns the explicitly selected set-piece group and clock. */
export function mountMovingSupport(
  T: typeof import('three'),
  options: {
    scene: any
    support: object
    supportOwner: Parameters<typeof setPieceWorldSupportFrame>[3]
    surface: { mesh: any; id: string; faceId: number }
    entryRay: { origin: Vec3; direction: Vec3; distance: number }
    rootAt(seconds: number): RootSample
    clockAt(seconds: number): Parameters<typeof setPieceWorldSupportFrame>[1]
    phase: readonly [number, number]
    boneLength: number
  }
) {
  const { scene, support, rootAt, clockAt, boneLength } = options
  const [from, to] = options.phase
  if (![from, to, boneLength].every(Number.isFinite) || !(from < to && boneLength > 0)) throw Error('E_SUPPORT_PHASE')
  const { mesh, id, faceId } = options.surface
  if (
    !id ||
    !Number.isSafeInteger(faceId) ||
    faceId < 0 ||
    mesh?.parent !== support ||
    !mesh.isMesh ||
    mesh.isInstancedMesh ||
    mesh.isSkinnedMesh ||
    mesh.morphTargetInfluences?.length
  )
    throw Error('E_SUPPORT_SURFACE: expected explicit rigid mesh owned by the declared group')
  if (mesh.matrixAutoUpdate) mesh.updateMatrix()
  const localMatrix = mesh.matrix.clone()
  const geometry = mesh.geometry
  const position = geometry.attributes.position
  const version = position?.version ?? position?.data?.version
  const index = geometry.index
  const indexVersion = index?.version
  const surfaceKey = () =>
    JSON.stringify([
      geometry.drawRange,
      geometry.groups,
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m: any) => m?.visible)
    ])
  const key = surfaceKey()
  const basisAt = (seconds: number) =>
    setPieceWorldSupportFrame(support, clockAt(seconds), 'right', options.supportOwner)
  const start = basisAt(from)
  const startRotation = new T.Quaternion(...start.quaternion)
  const startPosition = new T.Vector3(...start.position)
  // Query adopted phase-start geometry without temporarily seeking the rendered group.
  const proxy = new T.Mesh(geometry, mesh.material)
  proxy.matrixWorld.compose(startPosition, startRotation, new T.Vector3(1, 1, 1)).multiply(localMatrix)
  const { origin, direction, distance } = options.entryRay
  const hit = raySurface(T, id, proxy, origin, direction, distance).find((h) => h.faceId === faceId)
  if (!hit || hit.surfaceId !== id) throw Error('E_SUPPORT_SURFACE: declared phase-start face not hit')
  const anchor = new T.Vector3(...hit.worldPoint).sub(startPosition).applyQuaternion(startRotation.invert())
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
    if (mesh.matrixAutoUpdate) mesh.updateMatrix()
    if (
      mesh.parent !== support ||
      !localMatrix.equals(mesh.matrix) ||
      mesh.geometry !== geometry ||
      geometry.attributes.position !== position ||
      (position?.version ?? position?.data?.version) !== version ||
      geometry.index !== index ||
      index?.version !== indexVersion ||
      surfaceKey() !== key
    )
      throw Error('E_SUPPORT_SURFACE: locked face changed or lost')
    const frame = basisAt(seconds)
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
