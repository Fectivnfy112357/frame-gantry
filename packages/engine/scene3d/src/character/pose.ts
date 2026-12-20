import type { PoseSample, RootSample, Vec3, Quat } from '@framegantry/schema'
import type { endpointResidual } from './constraint-window.ts'
import { rigidPointVelocity } from './rigid-attachment.ts'
// Internal C4-8 result. Cross-instance consumers continue to read only an
// adopted point through their declared AttachPoint or ScreenProjection.
export type AdoptedCharacterSample = {
  seconds: number
  sample: PoseSample
  root: RootSample
  phase: 'planted' | 'prelaunch' | 'flight' | 'settled' | 'swimming' | 'gait'
  residuals: readonly ReturnType<typeof endpointResidual>[]
  gaze?: Readonly<{ target: Vec3; actualDirection: Vec3; radians: number; axisResidual: Vec3; satisfied: boolean }>
}
export type AdoptedCharacter = { value: AdoptedCharacterSample; verify(): void }

export interface SolvedJoint {
  id: string
  parent: string | null
  localPosition: Vec3
  localRotation: Quat
  /** 相对父关节的线速度与角速度，均以父关节坐标表达。 */
  localVelocity: Vec3
  angularVelocity: Vec3
}
export interface SolvedEndpoint {
  id: string
  joint: string
  localPosition: Vec3
  localVelocity: Vec3
}

/** 人物域消费运动根状态并求同秒局部关节、世界末端与速度；不再次写入根运动。 */
export function solveLocalPose(
  THREE: any,
  root: RootSample,
  rootAngularVelocity: Vec3,
  joints: readonly SolvedJoint[],
  endpoints: readonly SolvedEndpoint[]
): PoseSample {
  const finiteTuple = (value: unknown, n: number): value is number[] =>
    Array.isArray(value) && value.length === n && value.every(Number.isFinite)
  const quat = (value: Quat) => {
    if (!finiteTuple(value, 4)) throw new Error('E_POSE_INPUT')
    const q = new THREE.Quaternion(...value)
    if (!Number.isFinite(q.lengthSq()) || q.lengthSq() === 0) throw new Error('E_POSE_INPUT')
    return q.normalize()
  }
  if (
    !root?.objectId ||
    !Number.isFinite(root.seconds) ||
    !finiteTuple(root.position, 3) ||
    !finiteTuple(root.worldVelocity, 3) ||
    !finiteTuple(rootAngularVelocity, 3) ||
    !Array.isArray(joints) ||
    !Array.isArray(endpoints)
  )
    throw new Error('E_POSE_INPUT')
  const rootState = {
    position: new THREE.Vector3(...root.position),
    rotation: quat(root.quaternion),
    velocity: new THREE.Vector3(...root.worldVelocity),
    angular: new THREE.Vector3(...rootAngularVelocity)
  }
  const byId = new Map<string, SolvedJoint>()
  for (const joint of joints) {
    if (
      !joint?.id ||
      byId.has(joint.id) ||
      (joint.parent !== null && typeof joint.parent !== 'string') ||
      !finiteTuple(joint.localPosition, 3) ||
      !finiteTuple(joint.localVelocity, 3) ||
      !finiteTuple(joint.angularVelocity, 3)
    )
      throw new Error('E_POSE_JOINT')
    quat(joint.localRotation)
    byId.set(joint.id, joint)
  }
  const states = new Map<string, typeof rootState>()
  const resolving = new Set<string>()
  function resolve(id: string): typeof rootState {
    const cached = states.get(id)
    if (cached) return cached
    const joint = byId.get(id)
    if (!joint) throw new Error('E_POSE_JOINT_MISSING: ' + id)
    if (resolving.has(id)) throw new Error('E_POSE_CYCLE: ' + id)
    resolving.add(id)
    const parent = joint.parent === null ? rootState : resolve(joint.parent)
    const offset = new THREE.Vector3(...joint.localPosition).applyQuaternion(parent.rotation)
    const velocity = new THREE.Vector3(
      ...rigidPointVelocity(
        parent.velocity.toArray(),
        parent.angular.toArray(),
        offset.toArray(),
        new THREE.Vector3(...joint.localVelocity).applyQuaternion(parent.rotation).toArray()
      )
    )
    const state = {
      position: parent.position.clone().add(offset),
      rotation: parent.rotation.clone().multiply(quat(joint.localRotation)),
      velocity,
      angular: parent.angular.clone().add(new THREE.Vector3(...joint.angularVelocity).applyQuaternion(parent.rotation))
    }
    if (
      ![
        ...state.position.toArray(),
        ...state.rotation.toArray(),
        ...state.velocity.toArray(),
        ...state.angular.toArray()
      ].every(Number.isFinite)
    )
      throw new Error('E_POSE_INPUT: non-finite joint state')
    resolving.delete(id)
    states.set(id, state)
    return state
  }
  const jointSamples = joints.map((joint) => {
    resolve(joint.id)
    return {
      jointId: joint.id,
      localPosition: [...joint.localPosition] as Vec3,
      localRotation: quat(joint.localRotation).toArray() as Quat
    }
  })
  const endpointIds = new Set<string>()
  const endpointSamples = endpoints.map((endpoint) => {
    if (
      !endpoint?.id ||
      endpointIds.has(endpoint.id) ||
      !finiteTuple(endpoint.localPosition, 3) ||
      !finiteTuple(endpoint.localVelocity, 3)
    )
      throw new Error('E_POSE_ENDPOINT')
    endpointIds.add(endpoint.id)
    const joint = resolve(endpoint.joint)
    const offset = new THREE.Vector3(...endpoint.localPosition).applyQuaternion(joint.rotation)
    const worldVelocity = rigidPointVelocity(
      joint.velocity.toArray(),
      joint.angular.toArray(),
      offset.toArray(),
      new THREE.Vector3(...endpoint.localVelocity).applyQuaternion(joint.rotation).toArray()
    )
    const worldPoint = joint.position.clone().add(offset).toArray() as Vec3
    if (![...worldPoint, ...worldVelocity].every(Number.isFinite))
      throw new Error('E_POSE_INPUT: non-finite endpoint state')
    return { pointId: endpoint.id, worldPoint, worldVelocity }
  })
  return { objectId: root.objectId, seconds: root.seconds, joints: jointSamples, endpoints: endpointSamples }
}
