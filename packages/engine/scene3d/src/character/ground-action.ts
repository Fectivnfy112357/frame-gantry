import { blendPose, clipAt, type ActionClip, type JointPose } from './blend.ts'
import { hingePose } from './hinge-pose.ts'
import { solveGaze } from './gaze.ts'
import type { bindHumanAppearance } from './human-appearance.ts'

type GroundMode = 'stand' | 'walk' | 'sit'
type Actor = ReturnType<ReturnType<typeof bindHumanAppearance>>
const tau = 2 * Math.PI

/** Apply a reusable local ground action; the caller owns the separate world trajectory. */
export function prepareGroundAction(
  T: typeof import('three'),
  actor: Actor,
  mode: GroundMode,
  speed: number,
  seed: number
) {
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
  const swayAt = (seconds: number) => Math.sin(actor.phase + seconds * 1.45)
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
                  [armId]: rotation(-0.31 - 0.14 * sway, 0, shoulderRoll(dominant)),
                  [elbowId]: rotation(-1.51 - 0.27 * sway, 0, 0)
                }
              : gesture === 2
                ? { [armId]: rotation(0.32, 0, dominant * 0.68), [elbowId]: rotation(-0.72, 0, -dominant * 1.46) }
                : {
                    [armId]: rotation(-0.09, 0, shoulderRoll(dominant)),
                    [elbowId]: rotation(-1.16 + 0.18 * sway, 0, 0)
                  }
          }
        }

  const half = stride * 0.25
  const legs = actor.dimensions.upperLeg + actor.dimensions.lowerLeg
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
      chest: rotation(
        seated ? 0.16 + lean : walking ? 0.075 : 0.07 + lean + 0.026 * sway,
        walking ? 0.095 * Math.cos(phase) : 0.05 * sway,
        walking ? -0.04 * Math.sin(phase) : lean + 0.022 * sway
      )
    }
    const depth = depthAt(phase)
    for (const { side, arm, elbow, thigh, knee, foot } of actor.sides) {
      const p = (((phase / tau + (side < 0 ? 0.5 : 0)) % 1) + 1) % 1
      const swing = Math.cos(p * tau)
      const swingFoot = p > 0.5
      const forward = walking ? (swingFoot ? half * swing : half * (1 - 4 * p)) : seated ? 0 : side * lean
      const down = depth - (walking && swingFoot ? 0.105 * Math.sin((p - 0.5) * tau) : 0)
      // A decorative walk without a support binding does not promise physical contact.
      const planted = seated ? undefined : hingePose(-knee.position.y, -foot.position.y, forward, down)
      const first = planted?.first ?? -Math.PI / 2
      const second = planted?.second ?? Math.PI / 2
      joints[thigh.name] = rotation(first, 0, 0)
      joints[knee.name] = rotation(second, 0, 0)
      joints[foot.name] = rotation(-first - second, 0, 0)
      joints[arm.name] = rotation(seated ? -0.48 : walking ? 0.43 * swing : 0.04 * sway + 0.12, 0, shoulderRoll(side))
      joints[elbow.name] = rotation(seated ? -0.86 : walking ? -0.48 : -0.32 - 0.14 * sway, 0, 0)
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
  return (seconds: number) => {
    const sampled = clipAt(actor.rig.id, actor.rig.rest, clip, seconds)
    const pose = gestureClip
      ? blendPose(T, actor.rig.id, sampled.joints, [{ clip: gestureClip, seconds }]).pose
      : sampled.joints
    actor.rig.adopt(pose)
    // Local posture never owns the movement of the placed root.
    actor.pelvis.position.y = depthAt(phaseAt(seconds)) + 0.07
  }
}
