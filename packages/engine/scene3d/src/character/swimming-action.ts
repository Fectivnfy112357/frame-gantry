import { clipAt, type ActionClip, type JointPose } from './blend.ts'
import type { Vec3 } from '../model-doc.ts'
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
  // A leaf velocity is transported through the actual adopted matrices.
  // Scale belongs before rotation (including the non-uniform torso width).
  function effectors(seconds: number, rootVelocity: Vec3) {
    const phase = cycleAt(seconds)
    const pull = (1 - Math.cos(phase)) * 0.5
    const pullRate = Math.sin(phase) * rate * 0.5
    const angular = (x: number, y: number, dx: number, dy: number, dz: number) =>
      new T.Vector3(
        dx + Math.sin(y) * dz,
        Math.cos(x) * dy - Math.sin(x) * Math.cos(y) * dz,
        Math.sin(x) * dy + Math.cos(x) * Math.cos(y) * dz
      )
    const atCusp = (v: number, phase: number) => Math.abs(v) <= Number.EPSILON * 8 * Math.max(1, Math.abs(phase))
    return actor.sides.flatMap(({ side, arm, elbow, hand, palm, thigh, knee, foot, shoe }) => {
      const wave = phase + (side < 0 ? Math.PI : 0)
      const sin = Math.sin(wave)
      const cos = Math.cos(wave)
      const kick = 3 * phase
      const activeKick = side * Math.cos(kick)
      const shoulder = breast ? -Math.PI + 1.46 * pull : wave
      const upperLeg = breast ? -0.55 * pull : -0.08 + side * 0.21 * Math.sin(kick)
      const omega = new Map([
        [
          arm,
          angular(
            shoulder,
            0,
            breast ? 1.46 * pullRate : rate,
            0,
            side * (breast ? 0.92 * pullRate : 0.42 * sin * cos * rate)
          )
        ],
        [elbow, new T.Vector3(breast ? -1.3 * pullRate : sin > 0 ? -1.18 * cos * rate : 0, 0, 0)],
        [
          thigh,
          angular(
            upperLeg,
            0,
            breast ? -0.55 * pullRate : side * 0.63 * Math.cos(kick) * rate,
            0,
            breast ? side * 0.46 * pullRate : 0
          )
        ],
        [
          knee,
          new T.Vector3(breast ? 1.25 * pullRate : activeKick > 0 ? -0.75 * side * Math.sin(kick) * rate : 0, 0, 0)
        ]
      ])
      const suffix = side < 0 ? 'L' : 'R'
      const candidates = [
        {
          name: 'palm' + suffix,
          joint: hand,
          offset: [0, palm.position.y, 0] as Vec3,
          smooth: breast || !atCusp(sin, wave)
        },
        {
          name: 'toe' + suffix,
          joint: foot,
          offset: [0, shoe.position.y - shoe.scale.y, shoe.position.z + shoe.scale.z * 0.5] as Vec3,
          smooth: breast || !atCusp(activeKick, kick)
        }
      ]
      return candidates.flatMap(({ name, joint, offset, smooth }) => {
        if (!smooth) return []
        const point = new T.Vector3(...offset)
        const velocity = new T.Vector3()
        let node: typeof actor.root | null = joint
        while (node) {
          if (!node.matrixAutoUpdate) return []
          point.multiply(node.scale).applyQuaternion(node.quaternion)
          velocity.multiply(node.scale).applyQuaternion(node.quaternion)
          // YXZ root roll is about the already yawed and pitched local Z.
          const spin =
            node === actor.root
              ? new T.Vector3(0, 0, breast ? 0 : 0.28 * Math.cos(phase) * rate).applyQuaternion(node.quaternion)
              : omega.get(node as typeof arm)
          if (spin) velocity.add(spin.clone().cross(point))
          point.add(node.position)
          if (node === actor.root)
            return [
              {
                name,
                offset,
                expectedPoint: point.toArray(),
                velocity: velocity.add(new T.Vector3(...rootVelocity)).toArray()
              }
            ]
          node = node.parent
        }
        return []
      })
    })
  }
  function apply(seconds: number) {
    const phase = cycleAt(seconds)
    actor.rig.adopt(clipAt(actor.rig.id, rest, clip, seconds).joints)
    return {
      lift: breast ? 0.09 * Math.sin(phase) : 0.023 * Math.cos(phase * 2),
      liftVelocity: breast ? 0.09 * rate * Math.cos(phase) : -0.046 * rate * Math.sin(phase * 2),
      roll: breast ? 0 : 0.28 * Math.sin(phase)
    }
  }
  return { apply, effectors }
}
