import { centeredWaterFootprint } from './environment/water-footprint.ts'
import { createDomainClock, localSecondsOf, rngStream, worldObjectStream, type DomainClock } from '@framegantry/det'
import type { Vec3 } from './model-doc.ts'
import { compareDomainContacts, waterContactProvenance, waterTrack, type WakeSample } from './motion.ts'
import { firstSurfaceEntry } from './motion/surface-contact.ts'
import { descendingGapEntry } from './motion/continuous-crossing.ts'
import { prepareReleasedFlight } from './motion/released-flight.ts'
import { solveLocalPose, type SolvedEndpoint, type SolvedJoint } from './character/pose.ts'
import { hingePose } from './character/hinge-pose.ts'
import type { DomainContact, ResultRef } from '@framegantry/schema'
import { rigidPointVelocity, type RigidFrame } from './character/rigid-attachment.ts'
import { prepareSupportPose } from './character/support-pose.ts'
import {
  certifyDiveClearance,
  diveTerminalTrack,
  resolvePalmClearance,
  type ArmRotations
} from './character/terminal-clearance.ts'
import type { DiveConstraint } from './character/dive-constraint-sources.ts'

type Appearance = {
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
export interface GroundActor extends Appearance {
  position: Vec3
  pose: 'stand' | 'walk' | 'sit'
  path?: Vec3[]
  facing?: number
  speed?: number
  bottoms?: any
}
interface Athlete {
  id: string
  height?: number
  outfit?: any
}
interface Cast {
  instancePath: string
  clock: DomainClock
  seed: number
  level: number
  surface: string
  skin: any
  skins?: any[]
  hair: any
  trim: any
  outfits: any[]
  spectators?: Array<{
    from: Vec3
    to: Vec3
    count: number
    facing: number
    walk?: number
    sit?: boolean
    spread?: number
  }>
  swimmers?: Array<Athlete & { from: Vec3; to: Vec3; stroke?: 'breast' | 'crawl' }>
  dives?: Array<Athlete & { launch: Vec3; velocity: Vec3; takeoff: number }>
  stances?: Array<
    Athlete & {
      support: ResultRef
      fromSeconds: number
      toSeconds: number
      foot: 'left' | 'right'
      pelvis: [height: number, forward: number]
    }
  >
}

const tau = 2 * Math.PI
const upright = 1.74
const hips = 0.89
// 肩高 + 旋向中线后的臂长。手掌末端与水面相交时，双手中心即接触点。
const shoulderHeight = 0.43,
  upperArm = 0.3,
  palmCenter = 0.314,
  palmRadius = 0.076,
  handAngle = 0.24
const reach = shoulderHeight + (upperArm + palmCenter + palmRadius) * Math.cos(handAngle)
const validPoint = (p: Vec3) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)
const clamp = (v: number) => Math.min(1, Math.max(0, v))
/** 尾迹采样间隔（秒）；由项目时钟换算成帧，不按固定帧数推进 */
const WAKE_INTERVAL_SECONDS = 0.5

// 局部 +Y 沿躯干指向头顶，+Z 朝前。所有动作共用肩、髋、肘与膝的关节层级。
function anatomy(T: any) {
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
    bottoms
  }: Appearance & { bottoms?: any }) {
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
    const scale = height / upright
    function joint(parent: any, x = 0, y = 0, z = 0) {
      const node = new T.Group()
      node.position.set(x, y, z)
      parent.add(node)
      return node
    }
    function part(node: any, mat: any, p: Vec3, size: Vec3, shape = sphere) {
      const mesh = new T.Mesh(shape, mat)
      mesh.position.set(...p)
      mesh.scale.set(...size)
      mesh.castShadow = true
      node.add(mesh)
      return mesh
    }
    const root = new T.Group()
    root.scale.set(scale * width, scale, scale)
    const pelvis = joint(root),
      chest = joint(pelvis)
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
    const head = joint(chest, 0, 0.55, 0.008)
    part(head, skin, [0, 0.123, 0.012], [0.103, 0.144, 0.113], face)
    part(head, skin, [0, 0.105, 0.12], [0.021, 0.029, 0.027])
    part(head, hair, [0, 0.193, -0.007], [0.112, 0.099, 0.127], face)
    part(head, hair, [0, 0.133, -0.072], [0.093, 0.104, 0.061])
    if (bottoms && build.next() < 0.24) {
      part(head, trim, [0, 0.232, 0], [0.127, 0.074, 0.143])
      part(head, trim, [0, 0.204, 0.02], [0.163, 0.022, 0.18])
    } else if (build.next() < 0.24) part(head, hair, [0, 0.178, -0.133], [0.065, 0.061, 0.06])
    const sides = [-1, 1].map((side) => {
      part(head, skin, [side * 0.102, 0.121, 0], [0.017, 0.036, 0.023])
      part(head, hair, [side * 0.042, 0.144, 0.113], [0.017, 0.009, 0.006])
      const arm = joint(chest, side * 0.193, shoulderHeight)
      part(arm, outfit, [0, -0.042, 0], [0.079, 0.092, 0.081])
      part(
        arm,
        sleeves ? outfit : skin,
        [0, -0.147, 0],
        [sleeves ? 0.079 : 0.061, 0.303, sleeves ? 0.083 : 0.06],
        taper
      )
      const elbow = joint(arm, 0, -upperArm)
      part(elbow, skin, [0, 0, 0], [0.046, 0.05, 0.048])
      part(elbow, skin, [0, -0.125, 0], [0.048, 0.26, 0.05], taper)
      const palm = part(elbow, skin, [0, -palmCenter, 0], [0.039, palmRadius, 0.029])
      const thigh = joint(pelvis, side * 0.089, 0)
      part(thigh, pants, [0, long ? -0.2 : -0.15, 0], [0.099, long ? 0.44 : 0.34, 0.103], taper)
      if (!long) part(thigh, trim, [0, -0.302, 0], [0.076, 0.023, 0.079], taper)
      part(thigh, long ? pants : skin, [0, -0.364, 0], [0.07, 0.108, 0.073])
      const knee = joint(thigh, 0, -0.411, 0)
      part(
        knee,
        long ? pants : skin,
        [0, -0.198, 0],
        [long ? 0.082 : 0.065, 0.4, long ? 0.085 : 0.065],
        long ? band : taper
      )
      if (!long) part(knee, skin, [0, -0.108, -0.012], [0.067, 0.15, 0.058])
      const foot = joint(knee, 0, -0.409)
      part(foot, long ? hair : skin, [0, -0.022, 0.056], [0.054, 0.048, 0.122])
      return { side, arm, elbow, palm, thigh, knee, foot }
    })
    return { root, pelvis, chest, head, sides, scale, phase }
  }
}

/** 根据指定步速与支撑脚解膝关节。停步后姿态固定，足底不继续滑行。 */
export function groundCast(T: any, actors: GroundActor[]) {
  const root = new T.Group(),
    body = anatomy(T)
  const samples = actors.map((a) => {
    const { position, pose, path, speed = 1, facing = 0 } = a
    if (
      !validPoint(position) ||
      !['walk', 'stand', 'sit'].includes(pose) ||
      !Number.isFinite(facing) ||
      !Number.isFinite(speed) ||
      speed <= 0
    )
      throw new Error('E_ACTOR_INPUT')
    if (path && (pose !== 'walk' || path.length < 2 || !path.every(validPoint))) throw new Error('E_ACTOR_PATH')
    const curve = path && new T.CatmullRomCurve3(path.map((p) => new T.Vector3(...p)))
    const length = curve?.getLength()
    if (curve && !(length > 0 && Number.isFinite(length))) throw new Error('E_ACTOR_PATH')
    const actor = body(a)
    root.add(actor.root)
    const origin = new T.Vector3(...position)
    actor.root.position.copy(origin)
    actor.root.rotation.y = facing
    const seated = pose === 'sit',
      walking = pose === 'walk'
    const lean = Math.sin(actor.phase) * 0.115
    const gesture = a.seed % 5
    const dominant = a.seed & 1 ? 1 : -1
    return (seconds: number) => {
      const time = curve ? Math.max(0, Math.min(seconds, length / speed)) : seconds
      if (curve) {
        const u = clamp((time * speed) / length)
        actor.root.position.copy(curve.getPointAt(u)).add(origin)
        const tangent = curve.getTangentAt(u)
        actor.root.rotation.y = Math.atan2(tangent.x, tangent.z)
      }
      const stride = Math.min(1.12, 0.52 + 0.44 * speed)
      const phase = actor.phase + (tau * time * speed) / (stride * actor.scale)
      const sway = Math.sin(actor.phase + time * 1.45)
      actor.head.rotation.y = 0.3 * sway
      actor.head.rotation.x = 0.08 + 0.11 * Math.cos(actor.phase * 3 + time * 1.1)
      actor.chest.rotation.z = walking ? -0.04 * Math.sin(phase) : lean + 0.022 * sway
      actor.chest.rotation.x = seated ? 0.16 + lean : walking ? 0.075 : 0.07 + lean + 0.026 * sway
      actor.chest.rotation.y = walking ? 0.095 * Math.cos(phase) : 0.05 * sway
      const half = stride * 0.25
      const depth = walking
        ? Math.sqrt(0.82 ** 2 - half ** 2) + 0.014 * (1 - Math.cos(phase * 2))
        : seated
          ? 0.411
          : 0.802
      actor.pelvis.position.y = depth + 0.07
      for (const { side, arm, elbow, thigh, knee, foot } of actor.sides) {
        const p = (((phase / tau + (side < 0 ? 0.5 : 0)) % 1) + 1) % 1
        const swing = Math.cos(p * tau)
        const swingFoot = p > 0.5
        const forward = walking ? (swingFoot ? half * swing : half * (1 - 4 * p)) : seated ? 0 : side * lean
        const down = depth - (walking && swingFoot ? 0.105 * Math.sin((p - 0.5) * tau) : 0)
        // The displayed bones are intentionally not the same length.
        // This decorative gait can show the nearest reachable pose; it does
        // not claim an authored support lock without a physical binding.
        const planted = seated ? undefined : hingePose(-knee.position.y, -foot.position.y, forward, down)
        thigh.rotation.x = planted?.first ?? -Math.PI / 2
        knee.rotation.x = planted?.second ?? Math.PI / 2
        foot.rotation.x = -thigh.rotation.x - knee.rotation.x
        arm.rotation.x = seated ? -0.48 : walking ? 0.43 * swing : 0.04 * sway + 0.12
        arm.rotation.z = side * (0.095 + 0.055 * Math.sin(actor.phase))
        elbow.rotation.x = seated ? -0.86 : walking ? -0.48 : -0.32 - 0.14 * sway
        if (!walking && side === dominant) {
          if (gesture === 1) {
            // 交谈时抬起前臂
            arm.rotation.x = -0.31 - 0.14 * sway
            elbow.rotation.x = -1.51 - 0.27 * sway
          } else if (gesture === 2) {
            // 手扶腰侧
            arm.rotation.set(0.32, 0, side * 0.68)
            elbow.rotation.set(-0.72, 0, -side * 1.46)
          } else if (gesture === 3) {
            arm.rotation.x = -0.09
            elbow.rotation.x = -1.16 + 0.18 * sway
          }
        }
      }
    }
  })
  function setTime(seconds: number) {
    if (!Number.isFinite(seconds)) throw new Error('E_ACTOR_TIME')
    samples.forEach((sample) => sample(seconds))
  }
  setTime(0)
  return { root, setTime }
}

// 关节在独立局部树上求解，显示树只提交共享材质与几何的实例矩阵。
function instances(T: any, rigs: any, root: any) {
  const batches = new Map<any, Map<any, any[]>>()
  rigs.traverse((object: any) => {
    if (!object.isMesh) return
    const byMaterial = batches.get(object.geometry) ?? new Map()
    const parts = byMaterial.get(object.material) ?? []
    parts.push(object)
    byMaterial.set(object.material, parts)
    batches.set(object.geometry, byMaterial)
  })
  const updates: Array<() => void> = []
  for (const [g, groups] of batches)
    for (const [material, parts] of groups) {
      const mesh = new T.InstancedMesh(g, material, parts.length)
      mesh.frustumCulled = false
      mesh.castShadow = true
      root.add(mesh)
      updates.push(() => {
        for (let i = 0; i < parts.length; i++) mesh.setMatrixAt(i, parts[i].matrixWorld)
        mesh.instanceMatrix.needsUpdate = true
      })
    }
  return () => {
    rigs.updateMatrixWorld(true)
    for (const update of updates) update()
  }
}

export type PerformanceSeedScope = Readonly<{
  worldKey: string
  worldSeed: number
  bindings?: readonly { instancePath: string; ownerKey: string }[]
}>

export function createPerformers(
  T: any,
  kit: { crowd: (actors: GroundActor[]) => { root: any; setTime: (seconds: number) => void } },
  world?: PerformanceSeedScope
) {
  const declaredOwners = new Map(world?.bindings?.map(({ instancePath, ownerKey }) => [instancePath, ownerKey]))
  function performers(
    spec: Cast,
    waterSize?: readonly [number, number],
    supportFor?: (ref: ResultRef) => (seconds: number, side: 'left' | 'right') => RigidFrame,
    diveKeepouts: readonly DiveConstraint[] = []
  ) {
    const { level, surface, outfits, hair, skin, trim, seed } = spec
    const footprint = waterSize ? centeredWaterFootprint(waterSize) : undefined
    const inWater = (p: Vec3) => !footprint || footprint.contains(p[0], p[2])
    const initialClock = createDomainClock(spec.clock)
    const { fps, validFrames: durationFrames } = initialClock
    if (!(
      Number.isFinite(fps) &&
      fps > 0 &&
      Number.isSafeInteger(durationFrames) &&
      durationFrames > 1 &&
      Number.isSafeInteger(seed) &&
      Number.isFinite(level) &&
      surface &&
      outfits?.length
    ))
      throw new Error('E_PERFORMERS_INPUT')
    const secondsOf = (frame: number): number => frame / fps
    const root = new T.Group(),
      rigs = new T.Group(),
      body = anatomy(T)
    const ownerKey = declaredOwners.get(spec.instancePath)
    // An explicit assembly entity separates otherwise identical local names.
    // A local name alone can isolate random draws but does not prove identity.
    const appearance = (label: string, a?: Athlete): Appearance => {
      // World continuity requires both a declared assembly owner and a
      // named athlete. A local name alone cannot enroll an unrelated cast.
      const physical = (purpose: string) =>
        world && a && ownerKey !== undefined
          ? worldObjectStream({
              worldKey: world.worldKey,
              worldSeed: world.worldSeed,
              objectKey: JSON.stringify([ownerKey, a.id]),
              purpose
            })
          : undefined
      const gait = physical('performer.gait.phase')
      return {
        label,
        height:
          a?.height ??
          1.53 +
            (physical('performer.rig.height')?.next() ?? rngStream(seed, label + '.appearance.height').next()) * 0.32,
        ...(gait ? { gaitPhase: gait.next() * tau } : {}),
        skin: spec.skins?.length ? rngStream(seed, label + '.appearance.skin').pick(spec.skins) : skin,
        hair,
        trim,
        outfit: a?.outfit ?? rngStream(seed, label + '.appearance.outfit').pick(outfits),
        seed: rngStream(seed, label + '.identity').int(0, 0xffffffff)
      }
    }
    const contacts: { id: string; object: any }[] = []
    const impacts: DomainContact[] = [],
      wakes: WakeSample[] = [],
      waveSources: Array<{
        contacts: DomainContact[]
        wakes: WakeSample[]
        source: ReturnType<ReturnType<typeof waterTrack>['contactSource']>
      }> = []
    if (typeof spec.instancePath !== 'string' || !spec.instancePath) throw new Error('E_PERFORMER_SCOPE')
    const samples: Array<(frame: number, seconds: number) => void> = []
    const ground: GroundActor[] = []
    for (const { from, to, count, facing, walk = 0, sit = false, spread = 0 } of spec.spectators ?? []) {
      if (
        !validPoint(from) ||
        !validPoint(to) ||
        !Number.isFinite(spread) ||
        spread < 0 ||
        !Number.isFinite(facing) ||
        !Number.isSafeInteger(count) ||
        count < 1 ||
        !Number.isFinite(walk) ||
        walk < 0 ||
        walk > 1
      )
        throw new Error('E_CAST_ROW')
      // 群体没有逐人 ID：用稳定组标识 + 组内索引；组间布局互不推进游标
      const rowLabel = 'spectators[' + from.join(',') + '>' + to.join(',') + ']'
      const layoutStream = rngStream(seed, rowLabel + '.layout')
      const layout = () => layoutStream.next()
      const delta = new T.Vector3(...to).sub(new T.Vector3(...from))
      const length = delta.length()
      const axis = delta.normalize()
      const across = new T.Vector3(-axis.z, 0, axis.x).normalize()
      if ((count > 1 || spread > 0) && across.lengthSq() === 0) throw new Error('E_CAST_ROW')
      // 每人先保留一个肩宽。剩余空间分给行人轨迹和组间空隙，伙伴相向而站。
      const margin = Math.min(0.64, length / count)
      const free = Math.max(0, length - margin * count)
      const blocks = []
      let weight = 0
      for (let i = 0; i < count;) {
        const moving = !sit && free / count > 0.15 && layout() < walk
        const pair = !sit && !moving && i + 1 < count && layout() < 0.67
        const space = moving ? 1.7 + layout() : 0.18 + layout() ** 2 * 1.9
        blocks.push({ moving, pair, space })
        weight += space
        i += pair ? 2 : 1
      }
      let start = margin * 0.5
      for (const { moving, pair, space } of blocks) {
        const extra = (free * space) / weight
        const extent = extra * (moving ? 0.9 : pair ? 0.21 : 0)
        start += (extra - extent) * 0.5
        const reverse = moving && layout() < 0.5
        const travel = reverse ? -extent : extent
        const offset = (layout() * 2 - 1) * spread
        for (let j = 0; j < (pair ? 2 : 1); j++) {
          const position = new T.Vector3(...from)
            .addScaledVector(axis, start + j * (margin + extent) + (reverse ? extent : 0))
            .addScaledVector(across, j ? offset * 0.43 + (layout() * 2 - 1) * spread * 0.57 : offset)
          const partner = Math.atan2(axis.x, axis.z) + j * Math.PI - facing
          const angle = pair ? Math.atan2(Math.sin(partner), Math.cos(partner)) * 0.72 : 0
          ground.push({
            ...appearance(rowLabel + '[' + j + ']'),
            bottoms: outfits[Math.floor(layout() * outfits.length)],
            pose: sit ? 'sit' : moving ? 'walk' : 'stand',
            position: position.toArray(),
            facing: facing + angle + (layout() - 0.5) * (sit ? 0.52 : pair ? 0.55 : 1.74),
            ...(moving
              ? {
                  path: [[0, 0, 0], axis.clone().multiplyScalar(travel).toArray()] as Vec3[],
                  speed: 0.5 + 0.55 * layout()
                }
              : {})
          })
        }
        start += (pair ? 2 : 1) * margin + (extra + extent) * 0.5
      }
    }
    const crowd = kit.crowd(ground)
    rigs.add(crowd.root)
    samples.push((_, seconds) => crowd.setTime(seconds))
    function athlete(a: Athlete) {
      if (typeof a.id !== 'string' || !a.id.trim() || contacts.some((c) => c.id === a.id))
        throw new Error('E_PERFORMER_ID: ' + a.id)
      const look = appearance(a.id, a)
      const actor = body(look)
      const contact = new T.Object3D()
      contacts.push({ id: a.id, object: contact })
      root.add(contact)
      rigs.add(actor.root)
      return { actor, contact }
    }
    for (const swim of spec.swimmers ?? []) {
      const { actor, contact } = athlete(swim)
      const { from, to, stroke = 'crawl' } = swim
      if (!validPoint(from) || !validPoint(to) || !['crawl', 'breast'].includes(stroke)) throw new Error('E_SWIM_PATH')
      const yaw = Math.atan2(to[0] - from[0], to[2] - from[2])
      const path = waterTrack(
        swim.id,
        'body',
        surface,
        [
          { frame: 0, position: from },
          { frame: durationFrames - 1, position: to }
        ],
        level,
        fps
      )
      const unboundedSource = path.contactSource(spec.instancePath)
      const entries = path.entries.filter((contact) => inWater(contact.worldPoint))
      const trackWakes = path.wake(fps * WAKE_INTERVAL_SECONDS, 0.25).filter((wake) => inWater(wake.worldPoint))
      const accepted = [...new Set([...entries, ...trackWakes.map((wake) => wake.contact)])]
      const source = footprint
        ? waterContactProvenance(
            JSON.stringify([unboundedSource.version, waterSize]),
            accepted,
            accepted.find((contact) => unboundedSource.isInitialOverlap(contact))
          ).contactSource(spec.instancePath)
        : unboundedSource
      wakes.push(...trackWakes)
      waveSources.push({ contacts: entries, wakes: trackWakes, source })
      // 划水速率用米/秒：路径长度 ÷ 局部秒，不按帧数换算
      const speed = Math.hypot(to[0] - from[0], to[2] - from[2]) / secondsOf(durationFrames - 1)
      samples.push((f, seconds) => {
        const phase = actor.phase + seconds * tau * (0.43 + 0.29 * speed)
        const breast = stroke === 'breast'
        const lift = breast ? 0.09 * Math.sin(phase) : 0.023 * Math.cos(phase * 2)
        contact.position.set(...path.at(f))
        actor.root.position.copy(contact.position)
        actor.root.position.y += (lift - 0.095) * actor.scale
        actor.root.rotation.set(Math.PI / 2 - 0.2, yaw, breast ? 0 : 0.28 * Math.sin(phase), 'YXZ')
        actor.head.rotation.x = breast ? -0.93 - 0.24 * Math.sin(phase) : -0.52
        actor.head.rotation.y = breast ? 0 : 0.85 * Math.sin(phase)
        for (const { side, arm, elbow, thigh, knee, foot } of actor.sides) {
          const hand = phase + (side < 0 ? Math.PI : 0)
          const pull = (1 - Math.cos(phase)) * 0.5
          arm.rotation.set(
            breast ? -Math.PI + 1.46 * pull : hand,
            0,
            side * (breast ? 0.14 + pull * 0.92 : 0.15 + 0.21 * Math.sin(hand) ** 2)
          )
          elbow.rotation.x = breast ? -1.3 * pull : -0.13 - 1.18 * Math.max(0, Math.sin(hand))
          thigh.rotation.z = breast ? side * 0.46 * pull : 0
          thigh.rotation.x = breast ? -0.55 * pull : -0.08 + side * 0.21 * Math.sin(phase * 3)
          knee.rotation.x = breast ? 1.25 * pull : 0.09 + 0.25 * Math.max(0, side * Math.cos(phase * 3))
          foot.rotation.x = -1.14
        }
      })
    }
    for (const stance of spec.stances ?? []) {
      const { support, fromSeconds, toSeconds, foot, pelvis } = stance
      if (
        !supportFor ||
        !Number.isFinite(fromSeconds) ||
        !Number.isFinite(toSeconds) ||
        fromSeconds < 0 ||
        toSeconds <= fromSeconds ||
        toSeconds > secondsOf(durationFrames) ||
        (foot !== 'left' && foot !== 'right') ||
        !Array.isArray(pelvis) ||
        pelvis.length !== 2 ||
        !pelvis.every(Number.isFinite) ||
        pelvis[0] <= 0
      )
        throw Error('E_SUPPORT_PHASE: invalid local support phase')
      const at = supportFor(support)
      const { actor, contact } = athlete(stance)
      contact.name = 'support-endpoint:' + stance.id
      // The named actor owns a separate draw group so the admitted source
      // interval, not a dummy pose, controls its presence.
      root.add(actor.root)
      const leg = actor.sides[foot === 'left' ? 0 : 1]!
      const sole = leg.foot.children[0]!
      const scale = actor.scale
      const solve = prepareSupportPose(T, stance.id, {
        proximal: leg.thigh.position.clone().multiply(actor.root.scale).toArray(),
        first: -leg.knee.position.y * scale,
        second: -leg.foot.position.y * scale,
        terminal: [0, (sole.position.y - sole.scale.y) * scale, sole.position.z * scale],
        rootHeight: pelvis[0],
        rootForward: pelvis[1]
      })
      // Establish reachability before registering any output. The relative
      // hinge target will be the same in every rigidly carried sample.
      solve(fromSeconds, at(fromSeconds, 'right'))
      samples.push((_, seconds) => {
        actor.root.visible = seconds >= fromSeconds && seconds < toSeconds
        if (!actor.root.visible) return
        const state = solve(seconds, at(seconds, 'right'))
        actor.root.position.set(...state.root.position)
        actor.root.quaternion.set(...state.root.quaternion)
        for (const [i, node] of [leg.thigh, leg.knee, leg.foot].entries())
          node.quaternion.set(...state.pose.joints[i]!.localRotation)
        contact.position.set(...state.pose.endpoints[0]!.worldPoint)
      })
    }
    for (const dive of spec.dives ?? []) {
      const { id, launch, velocity, takeoff } = dive
      if (
        !validPoint(launch) ||
        !validPoint(velocity) ||
        !Number.isFinite(takeoff) ||
        launch[1] < level ||
        velocity[1] <= 0
      )
        throw new Error('E_DIVE_LAUNCH')
      const { actor, contact } = athlete(dive)
      contact.name = 'dive-endpoint:' + id
      const yaw = Math.atan2(velocity[0], velocity[2])
      const gravity = 9.81,
        scale = actor.scale
      const flight =
        (velocity[1] + Math.sqrt(velocity[1] ** 2 + 2 * gravity * (launch[1] - level + hips * scale))) / gravity
      const takeoffSeconds = secondsOf(takeoff)
      const end = flight * 1.3
      const angleLimit = Math.PI * 0.91
      const rotationTime = flight * 0.88
      const pitch = (t: number) => angleLimit * clamp(t / rotationTime)
      const span = reach * scale
      const gap = (t: number) =>
        launch[1] - level + hips * scale + t * (velocity[1] - (gravity * t) / 2) + span * Math.cos(pitch(t))
      function projectedHand(t: number): Vec3 {
        const r = span * Math.sin(pitch(t))
        return [
          launch[0] + velocity[0] * t + Math.sin(yaw) * r,
          level + gap(t),
          launch[2] + velocity[2] * t + Math.cos(yaw) * r
        ]
      }
      const zero: Vec3 = [0, 0, 0]
      const diveArms = actor.sides.map(({ side, arm, elbow, palm }) => ({
        arm,
        elbow,
        wristOffset: elbow.position.clone().multiplyScalar(scale).toArray() as Vec3,
        shoulder: arm.position.clone().multiplyScalar(scale).toArray() as Vec3,
        palmTip: [0, (palm.position.y - palm.scale.y) * scale, 0] as Vec3,
        rotation: new T.Quaternion().setFromEuler(new T.Euler(-Math.PI, 0, -side * handAngle))
      }))
      const joints: SolvedJoint[] = []
      const tips: SolvedEndpoint[] = []
      for (const [i, arm] of diveArms.entries()) {
        const shoulder = 'arm-' + i
        const wrist = 'wrist-' + i
        joints.push(
          {
            id: shoulder,
            parent: null,
            localPosition: arm.shoulder,
            localRotation: arm.rotation.toArray(),
            localVelocity: zero,
            angularVelocity: zero
          },
          {
            id: wrist,
            parent: shoulder,
            localPosition: arm.wristOffset,
            localRotation: [0, 0, 0, 1],
            localVelocity: zero,
            angularVelocity: zero
          }
        )
        tips.push({ id: 'palm-' + i, joint: wrist, localPosition: arm.palmTip, localVelocity: zero })
      }
      // The authored launch already supplies the motion origin and velocity.
      // Pose processing reads that trajectory; it never integrates root state.
      const rootFlight = prepareReleasedFlight(
        T,
        {
          objectId: id,
          seconds: 0,
          position: [launch[0], launch[1] + hips * scale, launch[2]],
          linearVelocity: velocity,
          angularVelocity: zero,
          quaternion: [0, 0, 0, 1]
        },
        [0, -gravity, 0]
      )
      const midpoint = (a: Vec3, b: Vec3): Vec3 => a.map((coordinate, i) => coordinate / 2 + b[i]! / 2) as Vec3
      // Before the ballistic apex t <= flight/2, so the minimum rotated
      // hand height above the launch is scale*(hips + reach*cos(angleLimit/1.76)) > 0.
      // After the apex both ballistic height and the clamped cosine decrease.
      const apex = velocity[1] / gravity
      if (
        !Number.isFinite(end) ||
        Math.abs(takeoff) > Number.MAX_SAFE_INTEGER ||
        Math.abs(takeoff + end * fps) > Number.MAX_SAFE_INTEGER ||
        !projectedHand(0).every(Number.isFinite) ||
        !projectedHand(end).every(Number.isFinite) ||
        !(apex < end) ||
        !(gap(apex) > 0) ||
        !(gap(end) < 0)
      )
        throw new Error('E_DIVE_CONTACT: unsupported analytic root bracket')
      const identity = { subjectId: id, partId: 'hands', surfaceId: surface, crossingIndex: 0 }
      const visibility = { from: 0, to: secondsOf(durationFrames) }
      // 05 predicts the unconstrained point, with no result publication.
      const candidate = descendingGapEntry({ from: apex, to: end, gap })
      if (!candidate) throw Error('E_DIVE_CONTACT: analytic root is outside the flight')
      const widthScale = actor.root.scale.x / scale
      const trajectory = {
        launch: rootFlight(0).position,
        velocity,
        gravity,
        yaw,
        angleLimit,
        rotationTime,
        end,
        widthScale,
        prelaunchDip: 0.15 * scale
      }
      function solvePalms(rotations?: readonly ArmRotations[]) {
        const result = solveLocalPose(
          T,
          { objectId: id, seconds: takeoffSeconds, position: zero, quaternion: [0, 0, 0, 1], worldVelocity: zero },
          zero,
          rotations
            ? joints.map((joint, index) => ({
                ...joint,
                localRotation: index % 2 ? rotations[index >> 1]!.elbow : rotations[index >> 1]!.shoulder
              }))
            : joints,
          tips
        )
        return result.endpoints.map(({ worldPoint }) => worldPoint)
      }
      function certify(palms: Vec3[]) {
        return certifyDiveClearance(
          [...palms, midpoint(palms[0]!, palms[1]!)].map((p) => diveTerminalTrack(trajectory, p)),
          diveKeepouts
        )
      }
      let palms = solvePalms()
      // An obstacle may be encountered on the way to the original predicted
      // water crossing, not just at that mathematical root. No collision cue
      // is published from this prediction. 04 re-solves from the same launch.
      const blockedBy = diveKeepouts.length ? certify(palms) : null
      const constraint =
        blockedBy &&
        resolvePalmClearance(
          T,
          diveArms,
          launch,
          yaw,
          widthScale,
          diveKeepouts,
          (poses) => {
            const candidate = solvePalms(poses)
            const point = midpoint(candidate[0]!, candidate[1]!)
            if (point[2] !== 0 || !(point[1] > 0 && point[1] <= span))
              return 'no certified descending bracket for the final pose'
            const problem = certify(candidate)
            if (problem === null) palms = candidate
            return problem
          },
          blockedBy
        )
      const localPoint = midpoint(palms[0]!, palms[1]!)
      const finalGap = constraint
        ? (seconds: number) => rootFlight(seconds).position[1] + localPoint[1] * Math.cos(pitch(seconds)) - level
        : gap
      function finalHand(seconds: number) {
        const angle = pitch(seconds)
        const angular = seconds <= rotationTime ? angleLimit / rotationTime : 0
        const rootMotion = rootFlight(seconds)
        // The real model applies horizontal style scaling in its root before
        // pitch and yaw. Transform the solved midpoint by that same root.
        const rotation = new T.Quaternion().setFromEuler(new T.Euler(angle, yaw, 0, 'YXZ'))
        const offset = new T.Vector3(localPoint[0] * widthScale, localPoint[1], localPoint[2]).applyQuaternion(rotation)
        const point = offset
          .clone()
          .add(new T.Vector3(...rootMotion.position))
          .toArray() as Vec3
        const velocity = rigidPointVelocity(
          rootMotion.worldVelocity,
          [Math.cos(yaw) * angular, 0, -Math.sin(yaw) * angular],
          offset.toArray(),
          zero
        )
        return { point, velocity }
      }
      const entry = firstSurfaceEntry({
        identity,
        span: { from: apex, to: end, gap: finalGap },
        sourceOrigin: takeoffSeconds,
        visibility,
        endpointAt: finalHand,
        surfaceAt(_, [x, , z]) {
          const point: Vec3 = [x, level, z]
          return inWater(point) ? { point, normal: [0, 1, 0], velocity: [0, 0, 0] } : null
        }
      })
      if (!entry) throw new Error('E_DIVE_CONTACT: analytic root is outside the flight')
      const contacts = entry.event ? [entry.event] : []
      const trackInput = JSON.stringify([
        'dive-hand-v8',
        id,
        surface,
        launch,
        velocity,
        takeoffSeconds,
        level,
        scale,
        waterSize,
        constraint || null
      ])
      const source = waterContactProvenance(trackInput, contacts).contactSource(spec.instancePath)
      impacts.push(...contacts)
      waveSources.push({ contacts, wakes: [], source })
      samples.push((_, seconds) => {
        const t = seconds - takeoffSeconds
        const angle = pitch(t)
        const bend = t < 0 ? 0.15 * Math.sin(Math.PI * clamp(1 + t / 0.38)) ** 2 : 0
        const source = Math.max(0, Math.min(end, t))
        contact.position.set(...finalHand(source).point)
        contact.position.y -= bend * scale
        actor.root.position.set(...rootFlight(source).position)
        actor.root.position.y -= bend * scale
        actor.root.rotation.set(angle, yaw, 0, 'YXZ')
        actor.head.rotation.x = 0.17 * Math.sin(angle)
        for (const [i, { arm, elbow, rotation }] of diveArms.entries()) {
          if (constraint) {
            arm.quaternion.fromArray(constraint[i]!.shoulder)
            elbow.quaternion.fromArray(constraint[i]!.elbow)
          } else {
            arm.quaternion.copy(rotation)
            elbow.quaternion.identity()
          }
        }
        for (const { thigh, knee, foot } of actor.sides) {
          thigh.rotation.x = -Math.acos(clamp(1 - bend / 0.82))
          knee.rotation.x = -2 * thigh.rotation.x
          foot.rotation.x = t < 0 ? thigh.rotation.x : -1.26 * clamp(t / 0.18)
        }
      })
    }
    const sync = instances(T, rigs, root)
    impacts.sort(compareDomainContacts)
    function setFrame(clock: DomainClock) {
      createDomainClock(clock)
      if (
        clock.fps !== fps ||
        clock.validFrames !== durationFrames ||
        clock.instanceStartFrame !== initialClock.instanceStartFrame
      )
        throw new Error('E_ACTOR_TIME')
      const f = clock.localFrame
      const seconds = localSecondsOf(clock)
      for (const sample of samples) sample(f, seconds)
      sync()
    }
    setFrame(initialClock)
    return { root, setFrame, wakes, contacts, impacts, waveSources }
  }
  return { performers }
}
