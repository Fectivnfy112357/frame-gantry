import { clipAt, type ActionClip, type JointPose } from './blend.ts'
import type { bindHumanAppearance } from './human-appearance.ts'

type Actor = ReturnType<ReturnType<typeof bindHumanAppearance>>

/** Two stroke presets share the same absolute-time pose writer and a separate root trajectory. */
export function prepareSwimmingAction(
  T: typeof import('three'),
  actor: Actor,
  stroke: 'crawl' | 'breast',
  speed: number
) {
  const breast = stroke === 'breast'
  const rate = 2 * Math.PI * (0.43 + 0.29 * speed)
  const cycleAt = (seconds: number) => actor.phase + seconds * rate
  const joints = [
    'head',
    ...actor.sides.flatMap(({ arm, elbow, thigh, knee, foot }) =>
      [arm, elbow, thigh, knee, foot].map(({ name }) => name)
    )
  ]
  const rest = Object.fromEntries(joints.map((name) => [name, actor.rig.rest[name]!]))
  const euler = new T.Euler()
  const q = (x: number, y = 0, z = 0) => new T.Quaternion().setFromEuler(euler.set(x, y, z))
  const sample = (seconds: number): JointPose => {
    const phase = cycleAt(seconds)
    const pull = (1 - Math.cos(phase)) * 0.5
    const pose = { head: q(breast ? -0.93 - 0.24 * Math.sin(phase) : -0.52, breast ? 0 : 0.85 * Math.sin(phase)) }
    return Object.assign(
      pose,
      ...actor.sides.map(({ side, arm, elbow, thigh, knee, foot }) => {
        const hand = phase + (side < 0 ? Math.PI : 0)
        return {
          [arm.name]: q(
            breast ? -Math.PI + 1.46 * pull : hand,
            0,
            side * (breast ? 0.14 + pull * 0.92 : 0.15 + 0.21 * Math.sin(hand) ** 2)
          ),
          [elbow.name]: q(breast ? -1.3 * pull : -0.13 - 1.18 * Math.max(0, Math.sin(hand))),
          [thigh.name]: q(
            breast ? -0.55 * pull : -0.08 + side * 0.21 * Math.sin(phase * 3),
            0,
            breast ? side * 0.46 * pull : 0
          ),
          [knee.name]: q(breast ? 1.25 * pull : 0.09 + 0.25 * Math.max(0, side * Math.cos(phase * 3))),
          [foot.name]: q(-1.14)
        }
      })
    )
  }
  const clip: ActionClip = {
    id: stroke,
    from: -Number.MAX_VALUE,
    to: Number.MAX_VALUE,
    joints,
    mode: 'override',
    weight: () => 1,
    sample
  }
  return (seconds: number) => {
    const phase = cycleAt(seconds)
    actor.rig.adopt(clipAt(actor.rig.id, rest, clip, seconds).joints)
    return {
      lift: breast ? 0.09 * Math.sin(phase) : 0.023 * Math.cos(phase * 2),
      liftVelocity: breast ? 0.09 * rate * Math.cos(phase) : -0.046 * rate * Math.sin(phase * 2),
      roll: breast ? 0 : 0.28 * Math.sin(phase)
    }
  }
}
