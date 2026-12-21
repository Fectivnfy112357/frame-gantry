import type { PoseSample, Quat, Vec3 } from '@framegantry/schema'
import type * as Three from 'three'
import type { JointPose } from './blend.ts'
import { prepareJointRotations } from './pose-driver.ts'
import { claimPose } from './pose-ownership.ts'

type Group = InstanceType<typeof Three.Group>

export type Effector = Readonly<{ joint: string; offset: Vec3 }>
export type Bone = Readonly<{ node: Group; parent: string | null; bind: Vec3 }>

/** Parent-space angular velocity of a joint whose angles use the existing XYZ convention. */
export function xyzAngularVelocity(
  T: typeof import('three'),
  x: number,
  y: number,
  dx: number,
  dy: number,
  dz: number
) {
  return new T.Vector3(
    dx + Math.sin(y) * dz,
    Math.cos(x) * dy - Math.sin(x) * Math.cos(y) * dz,
    Math.sin(x) * dy + Math.cos(x) * Math.cos(y) * dz
  )
}

/** Transport the analytic local joint rates along the committed FK chain.
 * Each rate is expressed in its joint's parent; scale precedes the rotation. */
export function adoptedEffectorMotion(
  T: typeof import('three'),
  root: Group,
  joint: Group,
  offset: Vec3,
  rootVelocity: Vec3,
  angular: (node: Group) => InstanceType<typeof Three.Vector3> | undefined,
  linear?: (node: Group) => InstanceType<typeof Three.Vector3> | undefined
) {
  const point = new T.Vector3(...offset)
  const velocity = new T.Vector3()
  let node: Group | null = joint
  while (node) {
    if (!node.matrixAutoUpdate) return
    point.multiply(node.scale).applyQuaternion(node.quaternion)
    velocity.multiply(node.scale).applyQuaternion(node.quaternion)
    const spin = angular(node)
    if (spin) velocity.add(spin.clone().cross(point))
    const shift = linear?.(node)
    if (shift) velocity.add(shift)
    point.add(node.position)
    if (node === root)
      return {
        expectedPoint: point.toArray() as Vec3,
        velocity: velocity.add(new T.Vector3(...rootVelocity)).toArray() as Vec3
      }
    node = node.parent
  }
}

export function bindRig(
  T: typeof import('three'),
  id: string,
  root: Group,
  bones: ReadonlyMap<string, Bone>,
  effectors: ReadonlyMap<string, Effector>
) {
  if (!id || !root?.isObject3D || !bones.size) throw new Error('E_CHARACTER_RIG: invalid root for ' + id)
  const owned = new Map(bones)
  const seen = new Set<Group>()
  for (const [name, { node, parent, bind }] of owned) {
    const declaredParent = parent === null ? root : owned.get(parent)?.node
    if (
      !name ||
      !node?.isObject3D ||
      seen.has(node) ||
      !declaredParent ||
      node === root ||
      node.parent !== declaredParent ||
      bind.length !== 3 ||
      !bind.every(Number.isFinite)
    )
      throw new Error('E_CHARACTER_JOINT: ' + id + ' / invalid binding for ' + name)
    seen.add(node)
  }
  const ownedEffectors = new Map(
    [...effectors].map(([name, { joint, offset }]) => {
      if (!name || !owned.has(joint) || offset.length !== 3 || !offset.every(Number.isFinite))
        throw new Error('E_CHARACTER_EFFECTOR: ' + id + ' / invalid binding for ' + name)
      return [name, { joint, offset: [...offset] as Vec3 }] as const
    })
  )
  // The generated rig owns its articulated joints, not the surrounding
  // scene placement. Detaching a bound joint retires the pose writer.
  const ownership = claimPose(
    id + '/rig',
    [...owned].map(([name, { node }]) => ({ node, access: 'write', name })),
    [...seen]
  )
  function verify() {
    ownership.verify()
    for (const [name, { node, parent }] of owned)
      if (node.parent !== (parent === null ? root : owned.get(parent)?.node))
        throw Error('E_CHARACTER_JOINT: ' + id + ' / retired chain ' + name)
  }
  const rest: JointPose = Object.fromEntries([...owned].map(([joint, { node }]) => [joint, node.quaternion.clone()]))
  function joint(name: string) {
    const bone = owned.get(name)
    if (!bone) throw new Error('E_CHARACTER_JOINT: ' + id + ' / ' + name)
    return bone.node
  }
  function endpoint(name: string, offset?: Vec3) {
    verify()
    const e = ownedEffectors.get(name)
    if (!e) throw new Error('E_CHARACTER_EFFECTOR: ' + id + ' / ' + name)
    const pick = offset ?? e.offset
    if (pick.length !== 3 || !pick.every(Number.isFinite)) throw new Error('E_CHARACTER_EFFECTOR: ' + id + ' / ' + name)
    const node = joint(e.joint)
    node.updateWorldMatrix(true, false)
    const matrix = node.matrixWorld
    const linearDeterminant = matrix.determinant()
    if (!Number.isFinite(linearDeterminant) || linearDeterminant === 0)
      throw Error('E_CHARACTER_EFFECTOR: ' + id + ' / degenerate adopted chain ' + name)
    const world = new T.Vector3(...pick).applyMatrix4(matrix)
    if (!world.toArray().every(Number.isFinite))
      throw Error('E_CHARACTER_EFFECTOR: ' + id + ' / non-finite adopted point ' + name)
    return world
  }
  /** Snapshot real FK plus the exact pose generation, independent of availability of a derivative. */
  function capturePositions(seconds: number, targets: readonly { name: string; offset: Vec3 }[]) {
    verify()
    if (!Number.isFinite(seconds)) throw Error('E_CHARACTER_SAMPLE_TIME: ' + id)
    const points: Vec3[] = targets.map(({ name, offset }) => endpoint(name, offset).toArray())
    const actual = [...owned].map(([jointId, { node }]) => {
      const localPosition: Vec3 = node.position.toArray()
      const localRotation: Quat = node.quaternion.toArray()
      if (![...localPosition, ...localRotation].every(Number.isFinite) || node.quaternion.lengthSq() === 0)
        throw Error('E_CHARACTER_JOINT: ' + id + ' / invalid adopted joint ' + jointId)
      return {
        value: { jointId, localPosition, localRotation },
        node,
        scale: node.scale.toArray(),
        matrixAutoUpdate: node.matrixAutoUpdate,
        matrix: node.matrixAutoUpdate ? undefined : node.matrix.clone()
      }
    })
    // Capture only the adopted rig and its root matrix. The reader must not
    // repeat FK or traverse neighboring objects to prove freshness.
    root.updateWorldMatrix(true, false)
    const mounted = root.matrixWorld.clone()
    return {
      joints: actual.map(({ value }) => value),
      points,
      verify() {
        verify()
        root.updateWorldMatrix(true, false)
        if (
          !mounted.equals(root.matrixWorld) ||
          actual.some(
            ({ node, value, scale, matrixAutoUpdate, matrix }) =>
              node.matrixAutoUpdate !== matrixAutoUpdate ||
              (matrix && !matrix.equals(node.matrix)) ||
              node.position.x !== value.localPosition[0] ||
              node.position.y !== value.localPosition[1] ||
              node.position.z !== value.localPosition[2] ||
              node.quaternion.x !== value.localRotation[0] ||
              node.quaternion.y !== value.localRotation[1] ||
              node.quaternion.z !== value.localRotation[2] ||
              node.quaternion.w !== value.localRotation[3] ||
              node.scale.x !== scale[0] ||
              node.scale.y !== scale[1] ||
              node.scale.z !== scale[2]
          )
        )
          throw Error('E_CHARACTER_SAMPLE_STALE: ' + id + ' / ' + seconds)
      }
    }
  }
  /** Pair adopted points only with same-second velocities witnessed by the physical owner. */
  function capturePose(
    seconds: number,
    targets: readonly { name: string; offset: Vec3; expectedPoint: Vec3; velocity: Vec3 }[]
  ) {
    const { points, joints, verify } = capturePositions(seconds, targets)
    const endpoints = targets.map(({ name, expectedPoint, velocity }, at) => {
      const worldPoint = points[at]!
      const tolerance = Number.EPSILON * 32 * Math.max(1, ...worldPoint.map(Math.abs), ...expectedPoint.map(Math.abs))
      if (
        expectedPoint.length !== 3 ||
        velocity.length !== 3 ||
        ![...expectedPoint, ...velocity].every(Number.isFinite) ||
        worldPoint.some((value, i) => Math.abs(value - expectedPoint[i]!) > tolerance)
      )
        throw Error('E_CHARACTER_EFFECTOR: ' + id + ' / adopted point disagrees with solved motion ' + name)
      return { pointId: name, worldPoint, worldVelocity: [...velocity] as Vec3 }
    })
    const value: PoseSample = { objectId: id, seconds, joints, endpoints }
    return { value, verify }
  }
  function prepareRotations(rotations: JointPose) {
    ownership.verify()
    const write = prepareJointRotations(id, joint, rotations)
    return () => {
      ownership.verify()
      write()
    }
  }
  function adopt(rotations: JointPose) {
    prepareRotations(rotations)()
  }
  const joints = [...owned].map(([name, bone]) => ({
    id: name,
    parent: bone.parent,
    bind: [...bone.bind] as Vec3,
    length: Math.hypot(...bone.bind),
    rotation: bone.node.quaternion.toArray() as Quat
  }))
  return { id, root, joints, joint, endpoint, capturePositions, capturePose, verify, adopt, prepareRotations, rest }
}
