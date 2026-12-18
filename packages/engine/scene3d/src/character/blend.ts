import type * as Three from 'three'

type Quaternion = InstanceType<typeof Three.Quaternion>
type Vector3 = InstanceType<typeof Three.Vector3>

export type JointPose = Readonly<Record<string, Quaternion>>
export type ActionClip = Readonly<{
  id: string
  from: number
  to: number
  joints: readonly string[]
  mode: 'override' | 'additive'
  reference?: JointPose | undefined
  sample: (seconds: number) => JointPose
  weight: (seconds: number) => number
}>

type Layer = Readonly<{ clip: ActionClip; seconds: number }>
type ThreeRotation = Pick<typeof import('three'), 'Quaternion' | 'Vector3'>

const validRotation = (q: Quaternion | undefined): q is Quaternion =>
  q !== undefined && q.isQuaternion && Number.isFinite(q.lengthSq()) && q.lengthSq() > 0

const refuse = (actor: string, clip: ActionClip, detail: string): never => {
  throw new Error('E_CHARACTER_CLIP: ' + actor + ' / ' + clip.id + ' / ' + detail)
}

/** Sample declared channels in local seconds, without modifying the bind pose or holding a previous frame. */
export function clipAt(actor: string, base: JointPose, clip: ActionClip, seconds: number) {
  if (
    !clip.id ||
    !Number.isFinite(seconds) ||
    !Number.isFinite(clip.from) ||
    !Number.isFinite(clip.to) ||
    !(clip.to > clip.from) ||
    new Set(clip.joints).size !== clip.joints.length ||
    (clip.mode !== 'additive' && clip.mode !== 'override')
  )
    return refuse(actor, clip, 'invalid clip window, mode or channels')
  for (const id of clip.joints) {
    if (!Object.hasOwn(base, id) || !validRotation(base[id])) return refuse(actor, clip, 'missing joint ' + id)
    if (
      clip.mode === 'additive' &&
      (!clip.reference || !Object.hasOwn(clip.reference, id) || !validRotation(clip.reference[id]))
    )
      return refuse(actor, clip, 'missing additive reference for ' + id)
  }
  if (seconds < clip.from || seconds >= clip.to) return { absent: [...clip.joints], joints: {} as JointPose }
  const joints = clip.sample(seconds)
  for (const joint of clip.joints)
    if (!Object.hasOwn(joints, joint) || !validRotation(joints[joint]))
      return refuse(actor, clip, 'missing sampled joint ' + joint)
  for (const joint of Object.keys(joints))
    if (!clip.joints.includes(joint)) return refuse(actor, clip, 'undeclared sampled joint ' + joint)
  return { absent: [] as string[], joints }
}

function rotationDelta(T: ThreeRotation, reference: Quaternion, sample: Quaternion): Vector3 {
  const d = reference.clone().normalize().invert().multiply(sample.clone().normalize()).normalize()
  // At a half-turn w can be exactly zero, so choose the sign by the vector when both hemispheres are equally near.
  const sign = d.w || d.x || d.y || d.z
  if (sign < 0) d.set(-d.x, -d.y, -d.z, -d.w)
  const length = Math.hypot(d.x, d.y, d.z)
  if (length === 0) return new T.Vector3()
  const radians = 2 * Math.atan2(length, d.w)
  return new T.Vector3(d.x / length, d.y / length, d.z / length).multiplyScalar(radians)
}

function applyDelta(T: ThreeRotation, reference: Quaternion, delta: Vector3) {
  const angle = Math.hypot(delta.x, delta.y, delta.z)
  if (!Number.isFinite(angle)) throw new Error('E_CHARACTER_BLEND: non-finite blended rotation')
  return angle === 0
    ? reference.clone()
    : reference
        .clone()
        .normalize()
        .multiply(new T.Quaternion().setFromAxisAngle(delta.divideScalar(angle), angle))
}

/**
 * Interpolate in the local tangent frame of each joint. A single override is
 * the shortest quaternion arc; multiple overrides contribute to the same
 * reference instead of overwriting each other in evaluation order.
 */
export function blendPose(T: ThreeRotation, actor: string, base: JointPose, layers: readonly Layer[]) {
  const pose: Record<string, Quaternion> = Object.fromEntries(
    Object.entries(base).map(([joint, rotation]) => {
      if (!validRotation(rotation)) throw new Error('E_CHARACTER_BLEND: ' + actor + ' / invalid base joint ' + joint)
      return [joint, rotation.clone()]
    })
  )
  const weights: Record<string, number> = Object.create(null)
  const contributions = new Map<string, { override: Vector3; additive: Vector3; sum: number }>()
  const ordered = [...layers].sort((a, b) => (a.clip.id < b.clip.id ? -1 : a.clip.id > b.clip.id ? 1 : 0))
  const ids = new Set<string>()
  for (const { clip, seconds } of ordered) {
    if (ids.has(clip.id)) return refuse(actor, clip, 'duplicate clip id')
    ids.add(clip.id)
    const { joints, absent } = clipAt(actor, base, clip, seconds)
    if (absent.length || clip.joints.length === 0) continue
    const w = clip.weight(seconds)
    if (!Number.isFinite(w) || w < 0) return refuse(actor, clip, 'invalid weight')
    if (!w) continue
    for (const id of clip.joints) {
      const joint = contributions.get(id) ?? {
        override: new T.Vector3(),
        additive: new T.Vector3(),
        sum: 0
      }
      if (clip.mode === 'override') {
        joint.sum += w
        if (!Number.isFinite(joint.sum)) return refuse(actor, clip, 'weight sum overflow')
        joint.override.addScaledVector(rotationDelta(T, base[id]!, joints[id]!), w)
      } else joint.additive.addScaledVector(rotationDelta(T, clip.reference![id]!, joints[id]!), w)
      contributions.set(id, joint)
    }
  }
  for (const [id, joint] of contributions) {
    weights[id] = joint.sum
    const overridden = applyDelta(T, base[id]!, joint.override.divideScalar(Math.max(1, joint.sum)))
    pose[id] = applyDelta(T, overridden, joint.additive)
  }
  return { pose, weights }
}
