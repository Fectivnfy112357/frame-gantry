import type { Quat, Vec3 } from '@framegantry/schema'
import type * as Three from 'three'
import type { JointPose } from './blend.ts'
import { prepareJointRotations } from './pose-driver.ts'
import { claimPose } from './pose-ownership.ts'

type Group = InstanceType<typeof Three.Group>

export type Effector = Readonly<{ joint: string; offset: Vec3 }>
export type Bone = Readonly<{ node: Group; parent: string | null; bind: Vec3 }>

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
  const rest: JointPose = Object.fromEntries([...owned].map(([joint, { node }]) => [joint, node.quaternion.clone()]))
  function joint(name: string) {
    const bone = owned.get(name)
    if (!bone) throw new Error('E_CHARACTER_JOINT: ' + id + ' / ' + name)
    return bone.node
  }
  function endpoint(name: string, offset?: Vec3) {
    const e = ownedEffectors.get(name)
    if (!e) throw new Error('E_CHARACTER_EFFECTOR: ' + id + ' / ' + name)
    const pick = offset ?? e.offset
    if (pick.length !== 3 || !pick.every(Number.isFinite)) throw new Error('E_CHARACTER_EFFECTOR: ' + id + ' / ' + name)
    return joint(e.joint).localToWorld(new T.Vector3(...pick))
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
  return { id, root, joints, joint, endpoint, adopt, prepareRotations, rest }
}
