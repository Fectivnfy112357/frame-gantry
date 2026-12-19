import type { Vec3 } from '@framegantry/schema'
import { limitJointAngle } from './constraint-window.ts'

type Limit = Readonly<{ joint: string; yaw: number; pitch: number }>

/**
 * Distribute the direction over explicitly declared local joints; the root
 * and every unlisted joint (including the torso) are never written.
 * Limits are supplied by the actual rig or action, not chosen by the solver.
 */
export function solveGaze(T: typeof import('three'), actor: string, direction: Vec3, limits: readonly Limit[]) {
  function reject(detail: string): never {
    throw new Error('E_CHARACTER_GAZE: ' + actor + ' / ' + detail)
  }
  if (!Array.isArray(direction) || direction.length !== 3 || !direction.every(Number.isFinite))
    return reject('non-finite direction')
  const length = Math.hypot(...direction)
  if (length === 0 || !Number.isFinite(length)) return reject('degenerate direction')
  if (!limits.length || new Set(limits.map(({ joint }) => joint)).size !== limits.length)
    return reject('missing or duplicate gaze limits')
  const directionLeft = new T.Vector3(...direction).divideScalar(length)
  const rotations = new Map<string, { pitch: number; yaw: number }>()
  for (const limit of limits) {
    if (
      !limit.joint ||
      !Number.isFinite(limit.yaw) ||
      limit.yaw < 0 ||
      !Number.isFinite(limit.pitch) ||
      limit.pitch < 0
    )
      return reject('invalid limit for ' + limit.joint)
    const pitch = -Math.atan2(directionLeft.y, Math.hypot(directionLeft.x, directionLeft.z))
    const yaw = Math.atan2(directionLeft.x, directionLeft.z)
    const appliedYaw = limitJointAngle(actor, limit.joint, yaw, [-limit.yaw, limit.yaw]).angle
    const appliedPitch = limitJointAngle(actor, limit.joint, pitch, [-limit.pitch, limit.pitch]).angle
    rotations.set(limit.joint, { yaw: appliedYaw, pitch: appliedPitch })
    // Each child sees the remaining direction in its actual parent frame.
    const rotation = new T.Quaternion().setFromEuler(new T.Euler(appliedPitch, appliedYaw, 0, 'YXZ'))
    directionLeft.applyQuaternion(rotation.invert())
  }
  const unmetAngle = Math.atan2(Math.hypot(directionLeft.x, directionLeft.y), directionLeft.z)
  return { rotations, unmetAngle }
}

type AxisRange = readonly [number, number]
export type StanceGaze = Readonly<{
  target: Vec3
  rig: Readonly<{ head: readonly [AxisRange, AxisRange, AxisRange] }>
}>

/** One optional head constraint, disjoint from the planted leg's joints. */
export function bindStanceGaze(
  T: typeof import('three'),
  id: string,
  root: InstanceType<(typeof import('three'))['Object3D']>,
  head: InstanceType<(typeof import('three'))['Object3D']>,
  spec: StanceGaze
) {
  const reject = (detail: string): never => {
    throw Error('E_CHARACTER_GAZE: ' + id + ' / ' + detail)
  }
  const limits = spec?.rig?.head
  const vector = spec?.target
  if (!Array.isArray(vector) || vector.length !== 3 || !vector.every(Number.isFinite)) reject('target')
  if (
    !Array.isArray(limits) ||
    limits.length !== 3 ||
    limits.some(
      (axis) =>
        !Array.isArray(axis) ||
        axis.length !== 2 ||
        !axis.every(Number.isFinite) ||
        axis[0] > axis[1] ||
        axis[0] < -Math.PI ||
        axis[1] > Math.PI
    )
  )
    return reject('rig/head requires ordered local x/y/z limits in radians')
  const axes = limits.map(([min, max]) => [min, max] as const)
  const target = new T.Vector3(...vector)
  const chain: InstanceType<(typeof import('three'))['Object3D']>[] = []
  for (let node = head.parent; node && node !== root; node = node.parent) chain.unshift(node)
  if ((chain[0]?.parent ?? head.parent) !== root) reject('head does not belong to the rig')
  const normalized = (direction: InstanceType<(typeof import('three'))['Vector3']>) => {
    const n = Math.hypot(direction.x, direction.y, direction.z)
    if (!Number.isFinite(n) || n === 0) reject('target coincides with head or is not finite')
    return direction.divideScalar(n)
  }
  return {
    prepare(placement: { position: Vec3; quaternion: readonly [number, number, number, number] }) {
      root.parent?.updateWorldMatrix(true, false)
      const mounted = new T.Matrix4()
      if (root.parent) mounted.copy(root.parent.matrixWorld)
      mounted.multiply(
        new T.Matrix4().compose(
          new T.Vector3(...placement.position),
          new T.Quaternion(...placement.quaternion),
          root.scale
        )
      )
      for (const node of chain) {
        if (node.matrixAutoUpdate) node.updateMatrix()
        mounted.multiply(node.matrix)
      }
      const determinant = mounted.determinant()
      if (!Number.isFinite(determinant) || determinant === 0) reject('degenerate head ancestor matrix')
      const direction = normalized(target.clone().applyMatrix4(mounted.invert()).sub(head.position))
      const requested = [
        -Math.atan2(direction.y, Math.hypot(direction.x, direction.z)),
        Math.atan2(direction.x, direction.z),
        0
      ]
      const [x, y, z] = axes.map(([min, max], i) => limitJointAngle(id, 'head/' + i, requested[i]!, [min, max]).angle)
      return new T.Quaternion().setFromEuler(new T.Euler(x!, y!, z!, 'YXZ'))
    },
    residual() {
      head.updateWorldMatrix(true, false)
      const origin = new T.Vector3().setFromMatrixPosition(head.matrixWorld)
      const desired = normalized(target.clone().sub(origin))
      const actual = normalized(new T.Vector3(0, 0, 1).applyMatrix4(head.matrixWorld).sub(origin))
      const radians = Math.atan2(actual.clone().cross(desired).length(), actual.dot(desired))
      return { target: target.toArray(), actualDirection: actual.toArray(), radians, satisfied: radians <= 1e-8 }
    }
  }
}
