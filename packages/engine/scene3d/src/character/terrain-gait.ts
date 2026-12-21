import type { ResultRef, Vec3 } from '@framegantry/schema'
import type { TerrainSpec } from '../scene-doc.ts'
import { adoptActorRoot, type ActorRootReader } from '../motion/actor-root.ts'
import type { bindHumanAppearance } from './human-appearance.ts'
import { rigidPointVelocity, type RigidFrame } from './rigid-attachment.ts'
import type { LandingRay } from './landing-surface.ts'
import type { AdoptedCharacter } from './pose.ts'
import { endpointResidual } from './constraint-window.ts'

type Three = typeof import('three')
type Actor = ReturnType<ReturnType<typeof bindHumanAppearance>>
type SupportReader = (ref: ResultRef) => (seconds: number, side: 'left' | 'right') => RigidFrame
type Plant = { fromSeconds: number; toSeconds: number } & ({ ground: Vec3 } | { support: ResultRef })
export type TerrainGait = {
  terrain: TerrainSpec
  landingGroups?: readonly string[]
  id: string
  height?: number
  fromSeconds: number
  toSeconds: number
  root: { from: Vec3; to: Vec3; yaw: number }
  rayDistance: number
  lift: number
  feet: { left: Plant[]; right: Plant[] }
}
const vector = (item: unknown): item is Vec3 =>
  Array.isArray(item) && item.length === 3 && Array.from(item).every(Number.isFinite)

export function validateTerrainGait(input: TerrainGait, endSeconds: number) {
  const keys = (item: unknown, allowed: readonly string[]) =>
    !!item &&
    typeof item === 'object' &&
    !Array.isArray(item) &&
    Object.keys(item).every((key) => allowed.includes(key))
  const invalid = () => {
    throw Error('E_TERRAIN_GAIT: expected an actor, finite root span and bounded planted/swing phases')
  }
  if (
    !keys(input, [
      'terrain',
      'id',
      'height',
      'fromSeconds',
      'toSeconds',
      'root',
      'rayDistance',
      'lift',
      'feet',
      'landingGroups'
    ]) ||
    !input.terrain ||
    (input.landingGroups !== undefined &&
      (!Array.isArray(input.landingGroups) ||
        Array.from(input.landingGroups).some((id) => typeof id !== 'string' || !id.trim()) ||
        new Set(input.landingGroups).size !== input.landingGroups.length)) ||
    typeof input.id !== 'string' ||
    !input.id.trim() ||
    (input.height !== undefined && (!Number.isFinite(input.height) || input.height <= 0)) ||
    ![input.fromSeconds, input.toSeconds, input.rayDistance, input.lift].every(Number.isFinite) ||
    input.fromSeconds < 0 ||
    input.toSeconds <= input.fromSeconds ||
    input.toSeconds > endSeconds ||
    input.rayDistance <= 0 ||
    input.lift <= 0 ||
    !keys(input.root, ['from', 'to', 'yaw']) ||
    !vector(input.root.from) ||
    !vector(input.root.to) ||
    !Number.isFinite(input.root.yaw) ||
    !keys(input.feet, ['left', 'right'])
  )
    invalid()
  for (const side of ['left', 'right'] as const) {
    const phases = input.feet[side]
    if (!Array.isArray(phases) || phases.length < 2 || phases.length > 256) invalid()
    let last = -Infinity
    for (const phase of phases) {
      if (
        !keys(phase, ['fromSeconds', 'toSeconds', 'ground', 'support']) ||
        !Number.isFinite(phase.fromSeconds) ||
        !Number.isFinite(phase.toSeconds) ||
        phase.fromSeconds <= last ||
        phase.fromSeconds < input.fromSeconds ||
        phase.toSeconds <= phase.fromSeconds ||
        phase.toSeconds > input.toSeconds ||
        'ground' in phase === 'support' in phase
      )
        invalid()
      if ('ground' in phase && !vector(phase.ground)) invalid()
      if (
        'support' in phase &&
        (!keys(phase.support, ['instancePath', 'objectId', 'resultName']) ||
          ![phase.support.instancePath, phase.support.objectId, phase.support.resultName].every(
            (name) => typeof name === 'string' && name.trim()
          ))
      )
        invalid()
      last = phase.toSeconds
    }
    if (phases[0]!.fromSeconds !== input.fromSeconds || last !== input.toSeconds) invalid()
  }
  let supportedThrough = input.fromSeconds
  for (const phase of [...input.feet.left, ...input.feet.right].sort((a, b) => a.fromSeconds - b.fromSeconds)) {
    if (phase.fromSeconds > supportedThrough) invalid()
    supportedThrough = Math.max(supportedThrough, phase.toSeconds)
  }
}

export function gaitSupports(input?: TerrainGait): ResultRef[] {
  if (!input) return []
  return [...input.feet.left, ...input.feet.right].flatMap((phase) => ('support' in phase ? [phase.support] : []))
}

/** A planted foot owns its initial hit; swing is reconstructed from the two exact boundary states. */
export function prepareTerrainGait(
  T: Three,
  actor: Actor,
  input: TerrainGait,
  rootAt: ActorRootReader,
  ray: LandingRay,
  supportFor?: SupportReader,
  publish?: (adopted: AdoptedCharacter) => void
) {
  const { fromSeconds, toSeconds, rayDistance, lift } = input
  const v = (p: Vec3) => new T.Vector3(...p)
  const scale = actor.root.scale.clone()
  const restPelvis = actor.pelvis.position.clone()
  const up = new T.Vector3(0, 1, 0)
  const forward = new T.Vector3(0, 0, 1)
  const down = new T.Vector3(0, -1, 0)
  const worldBasis = new T.Matrix4()
  const feet = (['left', 'right'] as const).map((side, i) => {
    const leg = actor.sides[i]!
    const ankleToSole = new T.Vector3(0, leg.shoe.position.y - leg.shoe.scale.y, leg.shoe.position.z)
    const phases = input.feet[side].map((phase) => {
      if ('support' in phase) {
        if (!supportFor) throw Error('E_TERRAIN_GAIT_SUPPORT: missing declared binding for ' + phase.support.objectId)
        const at = supportFor(phase.support)
        return {
          ...phase,
          at(t: number, limit: 'left' | 'right') {
            const frame = at(t, limit)
            return {
              point: v(frame.position),
              velocity: v(frame.worldVelocity),
              normal: up.clone().applyQuaternion(new T.Quaternion(...frame.quaternion)),
              surface: phase.support
            }
          }
        }
      }
      const landing = ray(phase.ground, rayDistance, phase.fromSeconds).find(({ hit }) => hit.worldNormal[1] > 0)
      if (!landing)
        throw Error(
          'E_TERRAIN_GAIT_MISS: ' +
            JSON.stringify({ actor: input.id, foot: side, position: phase.ground, seconds: phase.fromSeconds })
        )
      const { hit, frameAt, checkLifetime } = landing!
      if (frameAt) {
        const initial = frameAt(phase.fromSeconds, 'right')
        const inverse = new T.Quaternion(...initial.quaternion).invert()
        const position = v(hit.worldPoint).sub(v(initial.position)).applyQuaternion(inverse)
        const normal = v(hit.worldNormal).applyQuaternion(inverse)
        return {
          ...phase,
          at(t: number, limit: 'left' | 'right') {
            const now = frameAt(t, limit)
            const rotation = new T.Quaternion(...now.quaternion)
            const offset = position.clone().applyQuaternion(rotation)
            return {
              point: v(now.position).add(offset),
              velocity: v(rigidPointVelocity(now.worldVelocity, now.worldAngularVelocity, offset.toArray())),
              normal: normal.clone().applyQuaternion(rotation),
              surface: hit.surfaceId
            }
          }
        }
      }
      return {
        ...phase,
        at() {
          checkLifetime?.()
          return {
            point: v(hit.worldPoint),
            velocity: new T.Vector3(),
            normal: v(hit.worldNormal),
            surface: hit.surfaceId
          }
        }
      }
    })
    function target(t: number) {
      const next = phases.findIndex(({ toSeconds }) => t < toSeconds)
      const current = phases[next]!
      if (t >= current.fromSeconds) {
        const planted = current.at(t, 'right')
        return { ...planted, velocity: t === current.fromSeconds ? undefined : planted.velocity }
      }
      const previous = phases[next - 1]!
      const a = previous.at(previous.toSeconds, 'left')
      const b = current.at(current.fromSeconds, 'right')
      const span = current.fromSeconds - previous.toSeconds
      const u = (t - previous.toSeconds) / span
      const smooth = u * u * (3 - 2 * u)
      const velocity = b.point
        .clone()
        .sub(a.point)
        .multiplyScalar((6 * u * (1 - u)) / span)
        .addScaledVector(a.velocity, (1 - u) * (1 - 3 * u))
        .addScaledVector(b.velocity, u * (3 * u - 2))
      velocity.y += (32 * lift * u * (1 - u) * (1 - 2 * u)) / span
      const point = a.point
        .lerp(b.point, smooth)
        .addScaledVector(a.velocity, span * u * (1 - u) ** 2)
        .addScaledVector(b.velocity, -span * u * u * (1 - u))
      point.y += lift * 16 * (u * (1 - u)) ** 2
      return {
        point,
        velocity: t === previous.toSeconds ? undefined : velocity,
        normal: a.normal.lerp(b.normal, smooth).normalize(),
        surface: [a.surface, b.surface]
      }
    }
    return { leg, ankleToSole, target, side }
  })

  return (t: number) => {
    if (t < fromSeconds || t >= toSeconds)
      return () => {
        actor.root.visible = false
      }
    const root = rootAt(t)
    const p = v(root.position)
    const orientation = new T.Quaternion(...root.quaternion)
    const inverse = orientation.clone().invert()
    const resolved = feet.map(({ leg, ankleToSole, target, side }) => {
      const { point, normal, surface, velocity } = target(t)
      const refusal = (detail: Record<string, unknown>): never => {
        throw Error(
          'E_TERRAIN_GAIT_REACH: ' +
            JSON.stringify({
              actor: input.id,
              foot: side,
              root: p.toArray(),
              surface,
              seconds: t,
              space: 'world',
              target: point.toArray(),
              satisfied: false,
              ...detail
            })
        )
      }
      // Inverse normal transform for the nonuniformly scaled authored rig.
      const localUp = normal.applyQuaternion(inverse).multiply(scale).normalize()
      const localForward = forward.clone().addScaledVector(localUp, -forward.dot(localUp)).normalize()
      if (!localForward.lengthSq() || !localUp.lengthSq())
        refusal({ reason: 'undefined sole basis', actualKind: 'unavailable', actual: null, distance: null })
      const localRight = new T.Vector3().crossVectors(localUp, localForward)
      const soleRotation = new T.Quaternion().setFromRotationMatrix(
        new T.Matrix4().makeBasis(localRight, localUp, localForward)
      )
      const hip = leg.thigh.position.clone().add(restPelvis)
      const footOffset = ankleToSole.clone().applyQuaternion(soleRotation)
      const ankle = point.clone().sub(p).applyQuaternion(inverse).divide(scale).sub(footOffset)
      const a = -leg.knee.position.y,
        b = -leg.foot.position.y
      const maximum = a + b,
        minimum = Math.abs(a - b)
      const horizontal = Math.hypot(ankle.x - hip.x, ankle.z - hip.z)
      const tolerance = Number.EPSILON * 32 * maximum
      function failReach(pelvisCorrection: number, detail: Record<string, unknown>): never {
        const localHip = hip.clone()
        localHip.y += pelvisCorrection
        const delta = ankle.clone().sub(localHip)
        // The allowed pelvis is above the ankle. Find a point on that
        // leg's reachable half-shell at the reported candidate pelvis,
        // not the clamped target disguised as an adopted result.
        delta.y = Math.min(0, delta.y)
        const length = delta.length()
        if (!Number.isFinite(length))
          return refusal({ ...detail, actualKind: 'unavailable', actual: null, distance: null })
        const radius = Math.max(minimum, Math.min(maximum, length))
        if (length) delta.multiplyScalar(radius / length)
        else if (ankle.y > localHip.y) delta.set(0, 0, radius)
        else delta.set(0, -radius, 0)
        const actual = localHip.add(delta).add(footOffset).multiply(scale).applyQuaternion(orientation).add(p)
        if (!actual.toArray().every(Number.isFinite))
          return refusal({ ...detail, actualKind: 'unavailable', actual: null, distance: null })
        return refusal({
          ...detail,
          actualKind: 'nearest-rig-space-candidate-at-pelvis',
          pelvisCorrection,
          ...endpointResidual(point.toArray(), actual.toArray())
        })
      }
      if (!(horizontal <= maximum + tolerance)) failReach(0, { reason: 'horizontal reach', horizontal, maximum })
      const vertical = (length: number) =>
        horizontal >= length ? 0 : Math.sqrt((length - horizontal) * (length + horizontal))
      const anchor = ankle.y - hip.y
      return {
        endpoint: velocity && {
          name: side === 'left' ? 'toeL' : 'toeR',
          offset: ankleToSole.toArray(),
          expectedPoint: point.toArray(),
          velocity: velocity.toArray()
        },
        leg,
        hip,
        ankle,
        soleRotation,
        a,
        b,
        tolerance,
        failReach,
        interval: [anchor + vertical(minimum), anchor + vertical(maximum)] as const
      }
    })
    // Both ankle targets constrain a common, above-ankle pelvis. Project its
    // neutral height onto the intersection of the exact reachable intervals.
    // Clamp is continuous across continuous swing/plant endpoints. A local
    // pose may not move the pelvis away from its authored root by more than
    // the rig's own leg reach; an incompatible root is a real failure.
    const correctionLimit = Math.min(...resolved.map(({ a, b }) => a + b))
    const lower = Math.max(-correctionLimit, ...resolved.map(({ interval }) => interval[0]))
    const upper = Math.min(correctionLimit, ...resolved.map(({ interval }) => interval[1]))
    if (!(lower <= upper)) {
      // Diagnose with the first incompatible leg in anatomical left-to-right
      // order and the nearest-to-rest pelvis still allowed by preceding inputs.
      let allowedLower = -correctionLimit
      let allowedUpper = correctionLimit
      for (const { interval, failReach } of resolved) {
        const nextLower = Math.max(allowedLower, interval[0])
        const nextUpper = Math.min(allowedUpper, interval[1])
        if (nextLower > nextUpper)
          failReach(Math.max(allowedLower, Math.min(0, allowedUpper)), {
            reason: 'no common pelvis height',
            lower,
            upper
          })
        allowedLower = nextLower
        allowedUpper = nextUpper
      }
      throw Error('E_TERRAIN_GAIT_REACH: inconsistent pelvis intersection for ' + input.id)
    }
    const correction = Math.max(lower, Math.min(0, upper))
    const rotations: Record<string, InstanceType<Three['Quaternion']>> = {}
    for (const { leg, hip, ankle, soleRotation, a, b, tolerance, failReach } of resolved) {
      const adoptedHip = hip.clone()
      adoptedHip.y += correction
      const reach = ankle.clone().sub(adoptedHip)
      const length = reach.length()
      if (!(length > 0 && length >= Math.abs(a - b) - tolerance && length <= a + b + tolerance))
        failReach(correction, { reason: 'leg reach', reach: length })
      const axis = reach.multiplyScalar(1 / length)
      const bend = forward.clone().addScaledVector(axis, -forward.dot(axis))
      if (!bend.lengthSq()) bend.copy(up).addScaledVector(axis, -up.dot(axis))
      bend.normalize()
      const along = Math.max(-a, Math.min(a, (a * a - b * b + length * length) / (2 * length)))
      const knee = adoptedHip
        .clone()
        .addScaledVector(axis, along)
        .addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)))
      const hipRotation = new T.Quaternion().setFromUnitVectors(down, knee.clone().sub(adoptedHip).normalize())
      const kneeWorld = new T.Quaternion().setFromUnitVectors(down, ankle.sub(knee).normalize())
      rotations[leg.thigh.name] = hipRotation
      rotations[leg.knee.name] = hipRotation.clone().invert().multiply(kneeWorld)
      rotations[leg.foot.name] = kneeWorld.clone().invert().multiply(soleRotation)
    }
    const apply = actor.rig.prepareRotations(rotations)
    return () => {
      adoptActorRoot(actor.root, root)
      actor.pelvis.position.y = restPelvis.y + correction
      apply()
      actor.root.visible = true
      const parent = actor.root.parent
      parent?.updateWorldMatrix(true, false)
      if (publish && t !== fromSeconds && (!parent || parent.matrixWorld.equals(worldBasis))) {
        const targets = resolved.flatMap(({ endpoint }) => (endpoint ? [endpoint] : []))
        // Strictly inside the common reach interval, pelvis correction is
        // locally constant zero. Outside it, this solver has no derivative
        // of the active moving constraint; withhold palms, not their rates.
        if (lower < 0 && upper > 0 && targets.length === resolved.length) {
          for (const { side, palm } of actor.sides) {
            const name = side < 0 ? 'palmL' : 'palmR'
            const offset: Vec3 = [0, palm.position.y, 0]
            targets.push({
              name,
              offset,
              expectedPoint: actor.rig.endpoint(name, offset).toArray(),
              velocity: root.worldVelocity
            })
          }
        }
        const captured = actor.rig.capturePose(t, targets)
        publish({
          verify: captured.verify,
          value: { seconds: t, sample: captured.value, root, phase: 'gait', residuals: [] }
        })
      }
    }
  }
}
