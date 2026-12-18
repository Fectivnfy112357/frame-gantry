import { blendPose, type ActionClip } from './blend.ts'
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
            const rotation = (x: number, z: number) => new T.Quaternion().setFromEuler(euler.set(x, 0, z, 'XYZ'))
            return gesture === 1
              ? {
                  [armId]: rotation(-0.31 - 0.14 * sway, shoulderRoll(dominant)),
                  [elbowId]: rotation(-1.51 - 0.27 * sway, 0)
                }
              : gesture === 2
                ? { [armId]: rotation(0.32, dominant * 0.68), [elbowId]: rotation(-0.72, -dominant * 1.46) }
                : { [armId]: rotation(-0.09, shoulderRoll(dominant)), [elbowId]: rotation(-1.16 + 0.18 * sway, 0) }
          }
        }

  return (seconds: number) => {
    const phase = actor.phase + (tau * seconds * speed) / (stride * actor.scale)
    const sway = swayAt(seconds)
    const glance = glanceDirection
      .set(0, 0, 1)
      .applyEuler(euler.set(0.08 + 0.11 * Math.cos(actor.phase * 3 + seconds * 1.1), 0.3 * sway, 0, 'YXZ'))
    const gaze = solveGaze(T, actor.rig.id, [glance.x, glance.y, glance.z], glanceLimits).rotations.get('head')!
    actor.head.rotation.set(gaze.pitch, gaze.yaw, 0, 'YXZ')
    actor.chest.rotation.set(
      seated ? 0.16 + lean : walking ? 0.075 : 0.07 + lean + 0.026 * sway,
      walking ? 0.095 * Math.cos(phase) : 0.05 * sway,
      walking ? -0.04 * Math.sin(phase) : lean + 0.022 * sway
    )
    const half = stride * 0.25
    const legs = actor.dimensions.upperLeg + actor.dimensions.lowerLeg
    const depth = walking
      ? Math.sqrt(Math.max(0, legs ** 2 - half ** 2)) + 0.014 * (1 - Math.cos(phase * 2))
      : seated
        ? actor.dimensions.upperLeg
        : legs - 0.018
    actor.pelvis.position.y = depth + 0.07
    for (const { side, arm, elbow, thigh, knee, foot } of actor.sides) {
      const p = (((phase / tau + (side < 0 ? 0.5 : 0)) % 1) + 1) % 1
      const swing = Math.cos(p * tau)
      const swingFoot = p > 0.5
      const forward = walking ? (swingFoot ? half * swing : half * (1 - 4 * p)) : seated ? 0 : side * lean
      const down = depth - (walking && swingFoot ? 0.105 * Math.sin((p - 0.5) * tau) : 0)
      // A decorative walk without a support binding does not promise physical contact.
      const planted = seated ? undefined : hingePose(-knee.position.y, -foot.position.y, forward, down)
      thigh.rotation.set(planted?.first ?? -Math.PI / 2, 0, 0)
      knee.rotation.set(planted?.second ?? Math.PI / 2, 0, 0)
      foot.rotation.set(-thigh.rotation.x - knee.rotation.x, 0, 0)
      arm.rotation.set(seated ? -0.48 : walking ? 0.43 * swing : 0.04 * sway + 0.12, 0, shoulderRoll(side))
      elbow.rotation.set(seated ? -0.86 : walking ? -0.48 : -0.32 - 0.14 * sway, 0, 0)
    }
    if (gestureClip) {
      const base = { [armId]: actor.rig.joint(armId).quaternion, [elbowId]: actor.rig.joint(elbowId).quaternion }
      actor.rig.adopt(blendPose(T, actor.rig.id, base, [{ clip: gestureClip, seconds }]).pose)
    }
  }
}
