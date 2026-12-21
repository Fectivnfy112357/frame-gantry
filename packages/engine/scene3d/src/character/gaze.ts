import type { ResultRef, Vec3 } from '@framegantry/schema'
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
type GazeAxes = readonly [AxisRange, AxisRange, AxisRange]
type GazeJoint = { joint: string; applied: Vec3; axisResidual: Vec3 }
export type GazeReport = Readonly<{
  target: Vec3
  actualDirection: Vec3
  radians: number
  axisResidual: Vec3
  satisfied: boolean
  joints?: readonly GazeJoint[]
}>
export type StanceGaze = Readonly<{
  target: Vec3 | ResultRef
  window?: readonly [fromSeconds: number, toSeconds: number]
  rig: Readonly<{ head: GazeAxes; neck?: Readonly<{ joint: string; limits: GazeAxes }> }>
}>

/** A stance owns the declared head/neck rotation; the torso and support are never written. */
export function bindStanceGaze(
  T: typeof import('three'),
  id: string,
  root: InstanceType<(typeof import('three'))['Object3D']>,
  head: InstanceType<(typeof import('three'))['Object3D']>,
  spec: StanceGaze,
  stanceWindow: readonly [number, number],
  bindTarget?: (ref: ResultRef) => (seconds: number, side: 'left' | 'right') => { position: Vec3 },
  findJoint?: (joint: string) => InstanceType<(typeof import('three'))['Object3D']>
) {
  const reject = (detail: string): never => {
    throw Error('E_CHARACTER_GAZE: ' + id + ' / ' + detail)
  }
  const ref = gazeReference(spec)
  const fixed =
    Array.isArray(spec?.target) && spec.target.length === 3 && spec.target.every(Number.isFinite)
      ? new T.Vector3(...spec.target)
      : null
  if (!fixed && (!ref || !bindTarget)) return reject('target must be a world point or an adopted same-shot anchor')
  const read = ref && bindTarget ? bindTarget(ref) : undefined
  const interval = spec.window ?? stanceWindow
  if (
    !Array.isArray(interval) ||
    interval.length !== 2 ||
    !interval.every(Number.isFinite) ||
    interval[0] < stanceWindow[0] ||
    interval[1] > stanceWindow[1] ||
    interval[0] >= interval[1]
  )
    return reject('window must be a positive half-open subset of the stance')
  const [from, to] = interval
  const headRest = head.quaternion.clone()
  function axesOf(joint: string, limits: GazeAxes | undefined) {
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
      return reject('rig/' + joint + ' requires ordered local x/y/z limits in radians')
    return limits.map(([min, max]) => [min, max] as const)
  }
  const headAxes = axesOf('head', spec?.rig?.head)
  const neckSpec = spec.rig.neck
  let neck: typeof head | undefined
  if (neckSpec !== undefined) {
    if (!neckSpec || typeof neckSpec.joint !== 'string' || !neckSpec.joint.trim() || !findJoint)
      return reject('rig/neck requires an explicit adopted joint name')
    try {
      neck = findJoint(neckSpec.joint)
    } catch (cause) {
      throw new Error('E_CHARACTER_GAZE: ' + id + ' / no adopted neck joint ' + neckSpec.joint, { cause })
    }
    if (neck === root || neck !== head.parent || !neck.matrixAutoUpdate || !head.matrixAutoUpdate)
      return reject('rig/neck is not the writable adopted parent of the head')
  }
  const neckAxes = neckSpec ? axesOf(neckSpec.joint, neckSpec.limits) : undefined
  const neckRest = neck?.quaternion.clone()

  const chain: InstanceType<(typeof import('three'))['Object3D']>[] = []
  for (let node = head.parent; node && node !== root; node = node.parent) chain.unshift(node)
  if ((chain[0]?.parent ?? head.parent) !== root) reject('head does not belong to the rig')
  const normalized = (direction: InstanceType<(typeof import('three'))['Vector3']>) => {
    const n = Math.hypot(direction.x, direction.y, direction.z)
    if (!Number.isFinite(n) || n === 0) reject('target coincides with head or is not finite')
    return direction.divideScalar(n)
  }
  function rotateJoint(
    joint: string,
    axes: readonly AxisRange[],
    parent: InstanceType<(typeof import('three'))['Matrix4']>,
    localOrigin: InstanceType<(typeof import('three'))['Vector3']>,
    target: InstanceType<(typeof import('three'))['Vector3']>
  ): { rotation: InstanceType<(typeof import('three'))['Quaternion']>; receipt: GazeJoint } {
    const determinant = parent.determinant()
    if (!Number.isFinite(determinant) || determinant === 0) return reject('degenerate ancestor matrix for ' + joint)
    const direction = normalized(target.clone().applyMatrix4(parent.clone().invert()).sub(localOrigin))
    const requested: Vec3 = [
      -Math.atan2(direction.y, Math.hypot(direction.x, direction.z)),
      Math.atan2(direction.x, direction.z),
      0
    ]
    const applied = axes.map(
      ([min, max], i) => limitJointAngle(id, joint + '/' + i, requested[i]!, [min, max]).angle
    ) as Vec3
    const axisResidual = requested.map((value, i) => value - applied[i]!) as Vec3
    return {
      rotation: new T.Quaternion().setFromEuler(new T.Euler(...applied, 'YXZ')),
      receipt: { joint, applied, axisResidual }
    }
  }
  function solveHeadNeck(
    joint: string,
    limits: readonly AxisRange[],
    parent: InstanceType<(typeof import('three'))['Matrix4']>,
    neck: typeof head,
    target: InstanceType<(typeof import('three'))['Vector3']>
  ) {
    const clamp = (a: number, [min, max]: AxisRange) => Math.min(max, Math.max(min, a))
    const clampAxes = (angles: Vec3, axes: readonly AxisRange[]) =>
      axes.map((range, i) => clamp(angles[i]!, range)) as Vec3
    const neutral: Vec3 = [0, 0, 0]
    const neckNeutral = clampAxes(neutral, limits)
    const headNeutral = clampAxes(neutral, headAxes)
    const neckMatrix = new T.Matrix4()
    const headMatrix = new T.Matrix4()
    const inverse = new T.Matrix4()
    const euler = new T.Euler()
    const rotation = new T.Quaternion()
    const desired = new T.Vector3()
    const actual = new T.Vector3()
    const cross = new T.Vector3()
    const direction = new T.Vector3()
    type Candidate = { neck: Vec3; head: Vec3; requested: Vec3; error: number; neckTurn: number; headTurn: number }
    const state: { best?: Candidate } = {}
    const residualTie = 1e-12

    function poseNeck(axes: Vec3) {
      rotation.setFromEuler(euler.set(...axes, 'YXZ'))
      neckMatrix.compose(neck.position, rotation, neck.scale).premultiply(parent)
    }

    function desiredLocal(matrix: typeof parent, position: typeof direction, forwardScale: number): Vec3 | null {
      const determinant = matrix.determinant()
      if (!Number.isFinite(determinant) || determinant === 0) return null
      direction.copy(target).applyMatrix4(inverse.copy(matrix).invert()).sub(position)
      if (forwardScale < 0) direction.negate()
      const length = Math.hypot(direction.x, direction.y, direction.z)
      if (!Number.isFinite(length) || length === 0) return null
      return [-Math.atan2(direction.y, Math.hypot(direction.x, direction.z)), Math.atan2(direction.x, direction.z), 0]
    }

    function consider(neckAxes: Vec3, headAxes: Vec3, requested: Vec3) {
      rotation.setFromEuler(euler.set(...headAxes, 'YXZ'))
      headMatrix.compose(head.position, rotation, head.scale).premultiply(neckMatrix)
      desired.setFromMatrixPosition(headMatrix).negate().add(target)
      actual.setFromMatrixColumn(headMatrix, 2)
      const desiredLength = Math.hypot(desired.x, desired.y, desired.z)
      const actualLength = Math.hypot(actual.x, actual.y, actual.z)
      if (!(desiredLength > 0 && actualLength > 0) || !Number.isFinite(desiredLength + actualLength)) return
      desired.divideScalar(desiredLength)
      actual.divideScalar(actualLength)
      const error = Math.atan2(cross.crossVectors(actual, desired).length(), actual.dot(desired))
      const neckTurn = Math.hypot(...neckAxes)
      const headTurn = Math.hypot(...headAxes)
      const best = state.best
      if (
        !best ||
        error < best.error - residualTie ||
        (Math.abs(error - best.error) <= residualTie &&
          (neckTurn < best.neckTurn || (neckTurn === best.neckTurn && headTurn < best.headTurn)))
      )
        state.best = { neck: neckAxes, head: headAxes, requested, error, neckTurn, headTurn }
    }

    function wrapped(angle: number) {
      return angle > Math.PI ? angle - Math.PI * 2 : angle < -Math.PI ? angle + Math.PI * 2 : angle
    }

    function evaluate(axes: Vec3, additionalHead?: Vec3) {
      poseNeck(axes)
      const requested = desiredLocal(neckMatrix, head.position, head.scale.z)
      if (!requested) return
      if (additionalHead) consider(axes, additionalHead, requested)
      // Equivalent YXZ forward orientations can fall on opposite sides of
      // an axis bound even though they represent one line of sight.
      consider(axes, clampAxes(requested, headAxes), requested)
      const opposite: Vec3 = [wrapped(Math.PI - requested[0]), wrapped(requested[1] + Math.PI), 0]
      consider(axes, clampAxes(opposite, headAxes), opposite)
      consider(axes, headNeutral, requested)
    }

    evaluate(neckNeutral)
    if (!state.best || state.best.error > residualTie) {
      const greedy = desiredLocal(parent, neck.position, 1)
      if (greedy) evaluate(clampAxes(greedy, limits))
      // Explore a deterministic bounded set, then refine using only legal
      // rotations. Scoring uses the displaced head origin and world forward
      // under the actual affine parent chain, not independent joint aims.
      const seeds = limits.map(([min, max], i) => [...new Set([neckNeutral[i]!, min, max, (min + max) / 2])])
      for (const x of seeds[0]!) for (const y of seeds[1]!) for (const z of seeds[2]!) evaluate([x, y, z])
      const steps = [...limits, ...headAxes.slice(0, 2)].map(([min, max]) => (max - min) / 4)
      for (let pass = 0; pass < 28 && state.best && state.best.error > residualTie; pass++) {
        const seed: Candidate = state.best
        for (let axis = 0; axis < steps.length; axis++) {
          if (!steps[axis]) continue
          for (const sign of [-1, 1]) {
            if (axis < 3) {
              const angles: Vec3 = [...seed.neck]
              angles[axis] = clamp(angles[axis]! + sign * steps[axis]!, limits[axis]!)
              evaluate(angles, seed.head)
            } else {
              const angles: Vec3 = [...seed.head]
              angles[axis - 3] = clamp(angles[axis - 3]! + sign * steps[axis]!, headAxes[axis - 3]!)
              evaluate(seed.neck, angles)
            }
          }
        }
        if (state.best === seed) for (let axis = 0; axis < steps.length; axis++) steps[axis] = steps[axis]! / 2
      }
    }
    const chosen = state.best
    if (!chosen) return reject('target has no representable head/neck line of sight')
    const result = (joint: string, applied: Vec3, axisResidual: Vec3) => ({
      rotation: new T.Quaternion().setFromEuler(new T.Euler(...applied, 'YXZ')),
      receipt: { joint, applied, axisResidual }
    })
    return {
      // The neck contributes to the shared aim, not to a second independent
      // target. Only the final head sightline has a requested orientation.
      neck: result(joint, chosen.neck, [0, 0, 0]),
      head: result(
        'head',
        chosen.head,
        chosen.requested.map((value, i) => (i < 2 ? wrapped(value - chosen.head[i]!) : 0)) as Vec3
      )
    }
  }
  return {
    prepare(seconds: number, placement: { position: Vec3; quaternion: readonly [number, number, number, number] }) {
      if (!Number.isFinite(seconds)) return reject('source seconds')
      if (seconds < from || seconds >= to)
        return {
          rotations: { head: headRest.clone(), ...(neckSpec && { [neckSpec.joint]: neckRest!.clone() }) },
          report: undefined
        }
      if (neck && head.parent !== neck) return reject('adopted neck no longer owns the head')
      const p = read?.(seconds, 'right')?.position
      const target = fixed?.clone() ?? (p && new T.Vector3(...p))
      if (!target || !target.toArray().every(Number.isFinite))
        return reject('anchor unavailable at source seconds ' + seconds)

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
        if (node === neck) break
        if (node.matrixAutoUpdate) node.updateMatrix()
        mounted.multiply(node.matrix)
      }
      const pair =
        neck && neckAxes && neckSpec ? solveHeadNeck(neckSpec.joint, neckAxes, mounted, neck, target) : undefined
      const neckResult = pair?.neck
      const headResult = pair?.head ?? rotateJoint('head', headAxes, mounted, head.position, target)
      return {
        rotations: {
          head: headResult.rotation,
          ...(neckResult && neckSpec && { [neckSpec.joint]: neckResult.rotation })
        },
        report(): GazeReport {
          if (
            !head.quaternion.equals(headResult.rotation.clone().normalize()) ||
            (neckResult && !neck?.quaternion.equals(neckResult.rotation.clone().normalize()))
          )
            return reject('reported gaze is not the adopted joint pose')
          head.updateWorldMatrix(true, false)
          const origin = new T.Vector3().setFromMatrixPosition(head.matrixWorld)
          const desired = normalized(target.clone().sub(origin))
          const actual = normalized(new T.Vector3().setFromMatrixColumn(head.matrixWorld, 2))
          const radians = Math.atan2(actual.clone().cross(desired).length(), actual.dot(desired))
          return {
            target: target.toArray(),
            actualDirection: actual.toArray(),
            radians,
            axisResidual: headResult.receipt.axisResidual,
            satisfied:
              radians <= 1e-8 &&
              (pair !== undefined || headResult.receipt.axisResidual.every((amount) => Math.abs(amount) <= 1e-8)),
            ...(neckResult && { joints: [neckResult.receipt, headResult.receipt] })
          }
        }
      }
    }
  }
}

export function gazeReference(spec: StanceGaze | undefined): ResultRef | undefined {
  const value = spec?.target
  if (value == null || Array.isArray(value)) return
  if (
    typeof value !== 'object' ||
    Object.keys(value).length !== 3 ||
    ![value.instancePath, value.objectId, value.resultName].every((id) => typeof id === 'string' && id.trim())
  )
    throw Error('E_CHARACTER_GAZE: expected an exact target ResultRef')
  return { ...value }
}
