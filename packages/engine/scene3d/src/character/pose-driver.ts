import { blendPose, type ActionClip, type JointPose } from './blend.ts'
import { attachedAncestors, claimPose } from './pose-ownership.ts'

type Three = typeof import('three')
type Joint = InstanceType<Three['Object3D']>

/** One atomic rotation writer for solved rigs and authored clip bindings. */
export function prepareJointRotations(actor: string, joint: (name: string) => Joint, rotations: JointPose) {
  const writes = Object.entries(rotations).map(([name, q]) => {
    if (!q?.isQuaternion || !Number.isFinite(q.lengthSq()) || q.lengthSq() === 0)
      throw new Error('E_CHARACTER_JOINT: ' + actor + ' / invalid rotation for ' + name)
    return [joint(name), q.clone().normalize()] as const
  })
  return () => {
    for (const [node, q] of writes) node.quaternion.copy(q)
  }
}

/**
 * Bind one local pose writer to the exact render joints. The caller authors
 * clip data; the world owner still moves the root and owns physics/events.
 */
export function bindPoseClips(
  T: Three,
  actor: string,
  joints: Readonly<Record<string, Joint>>,
  clips: readonly ActionClip[]
) {
  const names = Object.keys(joints)
  const owned = new Map(names.map((name) => [name, joints[name]!]))
  if (
    !actor ||
    !names.length ||
    [...owned].some(([name, joint]) => !name || !joint?.isObject3D) ||
    new Set(owned.values()).size !== owned.size
  )
    throw new Error('E_CHARACTER_POSE_BIND: invalid or shared render joints for ' + actor)
  const rest = Object.fromEntries([...owned].map(([name, node]) => [name, node.quaternion.clone()]))
  const playlist = clips.map((clip) => ({
    ...clip,
    joints: [...clip.joints],
    reference:
      clip.reference === undefined
        ? undefined
        : Object.fromEntries(Object.entries(clip.reference).map(([name, q]) => [name, q.clone()]))
  }))
  for (const clip of playlist)
    for (const id of clip.joints)
      if (!owned.has(id)) throw new Error('E_CHARACTER_POSE_BIND: ' + actor + ' / ' + clip.id + ' / ' + id)

  const ownership = claimPose(
    actor + '/clips',
    [...owned].map(([name, node]) => ({ node, access: 'write', name })),
    attachedAncestors([...owned.values()])
  )
  return (seconds: number) => {
    ownership.verify()
    if (!Number.isFinite(seconds)) throw new Error('E_CHARACTER_POSE_TIME: ' + actor)
    const { pose } = blendPose(
      T,
      actor,
      rest,
      playlist.map((clip) => ({ clip, seconds }))
    )
    const adopt = prepareJointRotations(actor, (name) => owned.get(name)!, pose)
    // Author callbacks during blending may retire the rig and let another
    // owner claim it synchronously. Verify again at the actual write boundary.
    ownership.verify()
    adopt()
  }
}
