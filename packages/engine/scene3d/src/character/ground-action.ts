import { blendPose, clipAt, type ActionClip, type JointPose } from './blend.ts'
import { hingePose } from './hinge-pose.ts'
import { solveGaze } from './gaze.ts'
import type { bindHumanAppearance } from './human-appearance.ts'
import { xyzAngularVelocity } from './rig.ts'

type GroundMode = 'stand' | 'walk' | 'sit'
export type RiseAndWalk = Readonly<{
  rise: readonly [fromSeconds: number, toSeconds: number]
  walkIn: readonly [fromSeconds: number, toSeconds: number]
}>
type Actor = ReturnType<ReturnType<typeof bindHumanAppearance>>
const tau = 2 * Math.PI

/** Pure local ground profile; the separate motion owner places the actor. */
function prepareGroundProfile(T: typeof import('three'), actor: Actor, mode: GroundMode, speed: number, seed: number) {
  const seated = mode === 'sit',
    walking = mode === 'walk'
  const lean = Math.sin(actor.phase) * 0.115
  const stride = Math.min(1.12, 0.52 + 0.44 * speed)
  const dominant = seed & 1 ? 1 : -1
  const gesture = seed % 5
  const armId = dominant < 0 ? 'shoulderL' : 'shoulderR'
  const elbowId = dominant < 0 ? 'elbowL' : 'elbowR'
  const euler = new T.Euler()
  const rotation = (x: number, y: number, z: number, order: 'XYZ' | 'YXZ' = 'XYZ') =>
    new T.Quaternion().setFromEuler(euler.set(x, y, z, order))
  const swayPhase = (seconds: number) => actor.phase + seconds * 1.45
  const swayAt = (seconds: number) => Math.sin(swayPhase(seconds))
  type Angle = readonly [offset: number, swayGain: number]
  type Rates = Map<string, InstanceType<(typeof T)['Vector3']>>
  let rates: Rates | undefined
  let swayVelocity = 0
  let unavailable: Set<string> | undefined
  let pelvisVelocity = 0
  function trackRotation(id: string, x: number, y: number, z: number, dx: number, dy: number, dz: number) {
    if (rates) rates.set(id, xyzAngularVelocity(T, x, y, dx, dy, dz))
    return rotation(x, y, z)
  }
  const swayRotation = (id: string, sway: number, x: Angle, y: Angle = [0, 0], z: Angle = [0, 0]) => {
    const rx = x[0] + x[1] * sway
    const ry = y[0] + y[1] * sway
    if (rates)
      rates.set(id, xyzAngularVelocity(T, rx, ry, x[1] * swayVelocity, y[1] * swayVelocity, z[1] * swayVelocity))
    return rotation(rx, ry, z[0] + z[1] * sway)
  }
  const glanceLimits = [{ joint: 'head', yaw: 0.3, pitch: 0.19 }]
  const glanceDirection = new T.Vector3(0, 0, 1)
  const shoulderRoll = (side: number) => side * (0.095 + 0.055 * Math.sin(actor.phase))
  const gestureClip: ActionClip | undefined =
    walking || gesture < 1 || gesture > 3
      ? undefined
      : {
          id: 'arm-gesture',
          from: -Number.MAX_VALUE,
          to: Number.MAX_VALUE,
          joints: [armId, elbowId],
          mode: 'override',
          weight: () => 1,
          sample: (seconds) => {
            const sway = swayAt(seconds)
            return gesture === 1
              ? {
                  [armId]: swayRotation(armId, sway, [-0.31, -0.14], [0, 0], [shoulderRoll(dominant), 0]),
                  [elbowId]: swayRotation(elbowId, sway, [-1.51, -0.27])
                }
              : gesture === 2
                ? {
                    [armId]: swayRotation(armId, sway, [0.32, 0], [0, 0], [dominant * 0.68, 0]),
                    [elbowId]: swayRotation(elbowId, sway, [-0.72, 0], [0, 0], [-dominant * 1.46, 0])
                  }
                : {
                    [armId]: swayRotation(armId, sway, [-0.09, 0], [0, 0], [shoulderRoll(dominant), 0]),
                    [elbowId]: swayRotation(elbowId, sway, [-1.16, 0.18])
                  }
          }
        }

  const half = stride * 0.25
  const legs = actor.dimensions.upperLeg + actor.dimensions.lowerLeg
  const phaseRate = (tau * speed) / (stride * actor.scale)
  const phaseAt = (seconds: number) => actor.phase + (tau * seconds * speed) / (stride * actor.scale)
  const depthAt = (phase: number) =>
    walking
      ? Math.sqrt(Math.max(0, legs ** 2 - half ** 2)) + 0.014 * (1 - Math.cos(phase * 2))
      : seated
        ? actor.dimensions.upperLeg
        : legs - 0.018
  function sampleBase(seconds: number) {
    const phase = phaseAt(seconds)
    const sway = swayAt(seconds)
    const glance = glanceDirection
      .set(0, 0, 1)
      .applyEuler(euler.set(0.08 + 0.11 * Math.cos(actor.phase * 3 + seconds * 1.1), 0.3 * sway, 0, 'YXZ'))
    const gaze = solveGaze(T, actor.rig.id, [glance.x, glance.y, glance.z], glanceLimits).rotations.get('head')!
    const joints: Record<string, JointPose[string]> = {
      head: rotation(gaze.pitch, gaze.yaw, 0, 'YXZ'),
      chest: walking
        ? trackRotation(
            'chest',
            0.075,
            0.095 * Math.cos(phase),
            -0.04 * Math.sin(phase),
            0,
            -0.095 * Math.sin(phase) * phaseRate,
            -0.04 * Math.cos(phase) * phaseRate
          )
        : swayRotation('chest', sway, seated ? [0.16 + lean, 0] : [0.07 + lean, 0.026], [0, 0.05], [lean, 0.022])
    }
    const depth = depthAt(phase)
    pelvisVelocity = walking && rates ? 0.028 * Math.sin(phase * 2) * phaseRate : 0
    for (const { side, arm, elbow, thigh, knee, foot } of actor.sides) {
      const p = (((phase / tau + (side < 0 ? 0.5 : 0)) % 1) + 1) % 1
      const swing = Math.cos(p * tau)
      const swingFoot = p > 0.5
      const forward = walking ? (swingFoot ? half * swing : half * (1 - 4 * p)) : seated ? 0 : side * lean
      const down = depth - (walking && swingFoot ? 0.105 * Math.sin((p - 0.5) * tau) : 0)
      // A decorative walk without a support binding does not promise physical contact.
      const swingRate = rates && walking ? -Math.sin(p * tau) * phaseRate : 0
      const legRates =
        rates && walking
          ? {
              forward: swingFoot ? half * swingRate : (-4 * half * phaseRate) / tau,
              down: pelvisVelocity - (swingFoot ? 0.105 * Math.cos((p - 0.5) * tau) * phaseRate : 0)
            }
          : undefined
      const planted = seated ? undefined : hingePose(-knee.position.y, -foot.position.y, forward, down, legRates)
      if (legRates) {
        const tolerance = Number.EPSILON * Math.max(1, Math.abs(phase / tau))
        if (Math.min(p, 1 - p, Math.abs(p - 0.5)) <= tolerance || !planted?.rates) unavailable?.add(foot.name)
        else {
          const { first, second } = planted.rates
          rates?.set(thigh.name, new T.Vector3(first, 0, 0))
          rates?.set(knee.name, new T.Vector3(second, 0, 0))
          rates?.set(foot.name, new T.Vector3(-first - second, 0, 0))
        }
      }
      const first = planted?.first ?? -Math.PI / 2
      const second = planted?.second ?? Math.PI / 2
      joints[thigh.name] = rotation(first, 0, 0)
      joints[knee.name] = rotation(second, 0, 0)
      joints[foot.name] = rotation(-first - second, 0, 0)
      joints[arm.name] = walking
        ? trackRotation(arm.name, 0.43 * swing, 0, shoulderRoll(side), 0.43 * swingRate, 0, 0)
        : swayRotation(arm.name, sway, seated ? [-0.48, 0] : [0.12, 0.04], [0, 0], [shoulderRoll(side), 0])
      joints[elbow.name] = walking
        ? rotation(-0.48, 0, 0)
        : swayRotation(elbow.name, sway, seated ? [-0.86, 0] : [-0.32, -0.14])
    }
    return joints
  }
  const joints = [
    'head',
    'chest',
    ...actor.sides.flatMap(({ arm, elbow, thigh, knee, foot }) => [
      arm.name,
      elbow.name,
      thigh.name,
      knee.name,
      foot.name
    ])
  ]
  const clip: ActionClip = {
    id: mode,
    from: -Number.MAX_VALUE,
    to: Number.MAX_VALUE,
    joints,
    mode: 'override',
    weight: () => 1,
    sample: sampleBase
  }
  return (seconds: number, recordRates = false) => {
    const angular = recordRates ? new Map<string, InstanceType<(typeof T)['Vector3']>>() : undefined
    const unknown = recordRates ? new Set<string>() : undefined
    unavailable = unknown
    rates = angular
    if (rates) swayVelocity = 1.45 * Math.cos(swayPhase(seconds))
    try {
      const sampled = clipAt(actor.rig.id, actor.rig.rest, clip, seconds)
      const pose = gestureClip
        ? blendPose(T, actor.rig.id, sampled.joints, [{ clip: gestureClip, seconds }]).pose
        : sampled.joints
      return { pose, pelvisY: depthAt(phaseAt(seconds)) + 0.07, angular, unknown, pelvisVelocity }
    } finally {
      rates = undefined
      unavailable = undefined
    }
  }
}

/** Apply a reusable local ground action; the caller owns the separate world trajectory. */
export function prepareGroundAction(
  T: typeof import('three'),
  actor: Actor,
  mode: GroundMode,
  speed: number,
  seed: number
) {
  const sample = prepareGroundProfile(T, actor, mode, speed, seed)
  return (seconds: number, captureRates = false) => {
    const adopted = sample(seconds, captureRates)
    actor.rig.adopt(adopted.pose)
    actor.pelvis.position.y = adopted.pelvisY
    return adopted
  }
}

function mixGroundProfiles(a: ReturnType<ReturnType<typeof prepareGroundProfile>>, b: typeof a, t: number) {
  const pose = Object.fromEntries(
    Object.entries(a.pose).map(([name, rotation]) => [name, rotation.clone().slerp(b.pose[name]!, t)])
  )
  return {
    pose,
    pelvisY: a.pelvisY + (b.pelvisY - a.pelvisY) * t,
    angular: undefined,
    unknown: undefined,
    pelvisVelocity: 0
  }
}

function easeWindow(seconds: number, [from, to]: readonly [number, number]) {
  const t = (seconds - from) / (to - from)
  return t * t * (3 - 2 * t)
}

/** Join the existing sit/stand/walk profiles on one rig and commit one local pose. */
export function prepareRiseAndWalk(
  T: typeof import('three'),
  actor: Actor,
  intent: RiseAndWalk,
  speed: number,
  seed: number
) {
  const sit = prepareGroundProfile(T, actor, 'sit', speed, seed)
  const stand = prepareGroundProfile(T, actor, 'stand', speed, seed)
  const walk = prepareGroundProfile(T, actor, 'walk', speed, seed)
  return (seconds: number, walkingSeconds: number, recordWalkingRates = false) => {
    const { rise, walkIn } = intent
    const sample =
      seconds <= rise[0]
        ? sit(seconds, seconds < rise[0])
        : seconds < rise[1]
          ? mixGroundProfiles(sit(seconds), stand(seconds), easeWindow(seconds, rise))
          : seconds <= walkIn[0]
            ? stand(seconds, seconds > rise[1] && seconds < walkIn[0])
            : seconds < walkIn[1]
              ? mixGroundProfiles(stand(seconds), walk(walkingSeconds), easeWindow(seconds, walkIn))
              : walk(walkingSeconds, recordWalkingRates && seconds > walkIn[1])
    actor.rig.adopt(sample.pose)
    actor.pelvis.position.y = sample.pelvisY
    return sample
  }
}
