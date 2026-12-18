import { rngStream } from '@framegantry/det'
import type { Vec3 } from '@framegantry/schema'
import type * as Three from 'three'
import { bindRig, type Bone, type Effector } from './rig.ts'

type Group = InstanceType<typeof Three.Group>
type Material = InstanceType<typeof Three.Material>
type BufferGeometry = InstanceType<typeof Three.BufferGeometry>

export type Appearance = {
  skin: any
  outfit: any
  hair?: any
  trim?: any
  height: number
  /** 本角色自身的随机标识（由实例种子 + 对象 ID 派生），不随声明顺序或观众数变化 */
  seed: number
  gaitPhase?: number
  /** 子流标签前缀：有对象 ID 用 ID，群体用稳定组标识 + 组内索引 */
  label: string
}

// Rest dimensions are inputs from the human appearance preset, not solver defaults.
export const humanBindRest = Object.freeze({
  standingHeight: 1.74,
  pelvisHeight: 0.89,
  shoulderHeight: 0.43,
  upperArm: 0.3,
  forearm: 0.3,
  palmCenter: 0.314,
  palmRadius: 0.076,
  upperLeg: 0.411,
  lowerLeg: 0.409,
  diveHandAngle: 0.24
})
export type HumanDimensions = Readonly<{ [K in keyof typeof humanBindRest]: number }>
const tau = 2 * Math.PI

function validateDimensions(actor: string, dimensions: HumanDimensions) {
  for (const key of Object.keys(humanBindRest) as (keyof HumanDimensions)[]) {
    const length = dimensions[key]
    if (!Number.isFinite(length) || length <= 0) throw new Error('E_CHARACTER_RIG: ' + actor + ' / ' + key)
  }
}

// 局部 +Y 沿躯干指向头顶，+Z 朝前。所有动作共用肩、髋、肘与膝的关节层级。
export function bindHumanAppearance(T: typeof import('three')) {
  const sphere = new T.SphereGeometry(1, 8, 5)
  const face = new T.SphereGeometry(1, 12, 8)
  const band = new T.CylinderGeometry(1, 0.96, 1, 10)
  const taper = new T.CylinderGeometry(1, 0.68, 1, 10)
  return function body({
    height,
    skin,
    hair = skin,
    outfit,
    trim = outfit,
    seed,
    gaitPhase,
    label,
    bottoms,
    dimensions = humanBindRest
  }: Appearance & { bottoms?: any; dimensions?: HumanDimensions }) {
    if (!(
      Number.isFinite(height) &&
      height > 0 &&
      Number.isSafeInteger(seed) &&
      [skin, hair, outfit, trim, bottoms ?? outfit].every((m) => m?.isMaterial)
    ))
      throw new Error('E_ACTOR_INPUT')
    const build = rngStream(seed, label + '.appearance.build')
    const phase = gaitPhase ?? rngStream(seed, label + '.gait.phase').next() * tau
    const width = 0.86 + build.next() * 0.28
    const pants = bottoms ?? outfit
    const long = bottoms && build.next() < 0.38
    const sleeves = bottoms && build.next() < 0.48
    const stripe = bottoms && build.next() < 0.34
    validateDimensions(label, dimensions)
    const scale = height / dimensions.standingHeight
    const { shoulderHeight, upperArm, palmCenter, palmRadius, upperLeg, lowerLeg, forearm } = dimensions
    const bones = new Map<string, Bone>()
    const byNode = new Map<Group, string>()
    function joint(id: string, parent: Group, x = 0, y = 0, z = 0) {
      const node = new T.Group()
      node.position.set(x, y, z)
      parent.add(node)
      node.name = id
      bones.set(id, { node, parent: byNode.get(parent) ?? null, bind: [x, y, z] })
      byNode.set(node, id)
      return node
    }
    function part(node: Group, mat: Material, p: Vec3, size: Vec3, shape: BufferGeometry = sphere) {
      const mesh = new T.Mesh(shape, mat)
      mesh.position.set(...p)
      mesh.scale.set(...size)
      mesh.castShadow = true
      node.add(mesh)
      return mesh
    }
    const root = new T.Group()
    root.scale.set(scale * width, scale, scale)
    const pelvis = joint('hip', root),
      chest = joint('chest', pelvis)
    part(pelvis, pants, [0, 0.013, 0], [0.169, 0.125, 0.122])
    part(chest, outfit, [0, 0.227, 0], [0.197, 0.425, 0.126], taper)
    part(chest, outfit, [0, 0.426, 0], [0.225, 0.087, 0.124])
    part(chest, trim, [0, 0.086, 0], [0.157, 0.023, 0.112], taper)
    if (stripe) {
      for (const y of [0.224, 0.33]) {
        const width = 0.14 + 0.14 * y
        part(chest, trim, [0, y, 0], [width, 0.047, width * 0.65], band)
      }
    }
    part(chest, skin, [0, 0.521, 0], [0.066, 0.11, 0.067])
    const neck = joint('neck', chest, 0, 0.55, 0.008)
    const head = joint('head', neck)
    part(head, skin, [0, 0.123, 0.012], [0.103, 0.144, 0.113], face)
    part(head, skin, [0, 0.105, 0.12], [0.021, 0.029, 0.027])
    part(head, hair, [0, 0.193, -0.007], [0.112, 0.099, 0.127], face)
    part(head, hair, [0, 0.133, -0.072], [0.093, 0.104, 0.061])
    if (bottoms && build.next() < 0.24) {
      part(head, trim, [0, 0.232, 0], [0.127, 0.074, 0.143])
      part(head, trim, [0, 0.204, 0.02], [0.163, 0.022, 0.18])
    } else if (build.next() < 0.24) part(head, hair, [0, 0.178, -0.133], [0.065, 0.061, 0.06])
    const sides = [-1, 1].map((side) => {
      const suffix = side < 0 ? 'L' : 'R'
      part(head, skin, [side * 0.102, 0.121, 0], [0.017, 0.036, 0.023])
      part(head, hair, [side * 0.042, 0.144, 0.113], [0.017, 0.009, 0.006])
      const arm = joint('shoulder' + suffix, chest, side * 0.193, shoulderHeight)
      part(arm, outfit, [0, -0.042, 0], [0.079, 0.092, 0.081])
      part(
        arm,
        sleeves ? outfit : skin,
        [0, -0.147, 0],
        [sleeves ? 0.079 : 0.061, 0.303, sleeves ? 0.083 : 0.06],
        taper
      )
      const elbow = joint('elbow' + suffix, arm, 0, -upperArm)
      part(elbow, skin, [0, 0, 0], [0.046, 0.05, 0.048])
      part(elbow, skin, [0, -0.125, 0], [0.048, 0.26, 0.05], taper)
      const hand = joint('hand' + suffix, elbow, 0, -forearm)
      const palm = part(hand, skin, [0, forearm - palmCenter, 0], [0.039, palmRadius, 0.029])
      const thigh = joint('thigh' + suffix, pelvis, side * 0.089, 0)
      part(thigh, pants, [0, long ? -0.2 : -0.15, 0], [0.099, long ? 0.44 : 0.34, 0.103], taper)
      if (!long) part(thigh, trim, [0, -0.302, 0], [0.076, 0.023, 0.079], taper)
      part(thigh, long ? pants : skin, [0, -0.364, 0], [0.07, 0.108, 0.073])
      const knee = joint('knee' + suffix, thigh, 0, -upperLeg, 0)
      part(
        knee,
        long ? pants : skin,
        [0, -0.198, 0],
        [long ? 0.082 : 0.065, 0.4, long ? 0.085 : 0.065],
        long ? band : taper
      )
      if (!long) part(knee, skin, [0, -0.108, -0.012], [0.067, 0.15, 0.058])
      const foot = joint('foot' + suffix, knee, 0, -lowerLeg)
      const shoe = part(foot, long ? hair : skin, [0, -0.022, 0.056], [0.054, 0.048, 0.122])
      return { side, arm, elbow, hand, palm, thigh, knee, foot, shoe }
    })
    const effectors = new Map<string, Effector>()
    for (const { side, hand, palm, foot, shoe } of sides) {
      const suffix = side < 0 ? 'L' : 'R'
      effectors.set('palm' + suffix, { joint: hand.name, offset: [0, palm.position.y, 0] })
      effectors.set('toe' + suffix, {
        joint: foot.name,
        offset: [0, shoe.position.y - shoe.scale.y, shoe.position.z + shoe.scale.z * 0.5]
      })
    }
    const rig = bindRig(T, label, root, bones, effectors)
    return { root, pelvis, chest, head, sides, scale, phase, rig, dimensions }
  }
}
