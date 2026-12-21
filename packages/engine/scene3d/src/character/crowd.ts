import { rngStream } from '@framegantry/det'
import type { PoseSample, Quat, Vec3 } from '@framegantry/schema'
import { adoptActorRoot, prepareCrowdRoot, prepareRisingCrowdRoot } from '../motion/actor-root.ts'
import { prepareGroundAction, prepareRiseAndWalk, type RiseAndWalk } from './ground-action.ts'
import { bindHumanAppearance, type Appearance } from './human-appearance.ts'
import { bindFixedActorBasis } from './adopted-placement.ts'
import { adoptedEffectorMotion } from './rig.ts'

export type CrowdRow = Readonly<{
  from: Vec3
  to: Vec3
  count: number
  facing: number
  walk?: number
  sit?: boolean
  spread?: number
}>

type CrowdMember = {
  memberId: string
  appearanceKey: string
  garment: number
  pose: 'sit' | 'walk' | 'stand'
  position: Vec3
  facing: number
  path?: Vec3[]
  speed?: number
}
const validPoint = (p: Vec3) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)

/** Placement consumes the row layout stream; member identity never uses the index within a walking pair. */
function layoutCrowdRow(T: typeof import('three'), seed: number, row: CrowdRow, rowId: string, layoutKey: string) {
  const { from, to, count, facing, walk = 0, sit = false, spread = 0 } = row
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
  const layoutStream = rngStream(seed, layoutKey + '.layout')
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
  let memberIndex = 0
  const ground: CrowdMember[] = []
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
        memberId: JSON.stringify([rowId, memberIndex]),
        appearanceKey: layoutKey + '[' + memberIndex++ + ']',
        garment: layout(),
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
  return ground
}

/** Distinguish existing authored rows without mixing palette, count or order into member identity. */
export function layoutCrowdRows(T: typeof import('three'), seed: number, rows: readonly CrowdRow[]) {
  const descriptors = rows.map((row, at) => {
    if (!row || !validPoint(row.from) || !validPoint(row.to)) throw Error('E_CAST_ROW')
    const position = 'spectators[' + row.from.join(',') + '>' + row.to.join(',') + ']'
    const intent = JSON.stringify([row.facing, row.walk ?? 0, row.sit ?? false, row.spread ?? 0])
    return { row, position, intent, at }
  })
  // Exact anonymous twins have no input evidence that can distinguish them.
  // Sort by capacity before assigning ordinals; identical rows remain interchangeable.
  descriptors.sort((a, b) => {
    const left = a.position + a.intent,
      right = b.position + b.intent
    return left < right ? -1 : left > right ? 1 : a.row.count - b.row.count
  })
  const duplicates = new Map<string, number>()
  return descriptors
    .map(({ row, position, intent, at }) => {
      const key = JSON.stringify([position, intent])
      const ordinal = duplicates.get(key) ?? 0
      duplicates.set(key, ordinal + 1)
      const rowId = JSON.stringify([key, ordinal])
      // Keep the established visual seed even when a distinct row is added on the same axis.
      return { at, members: layoutCrowdRow(T, seed, row, rowId, position) }
    })
    .sort((a, b) => a.at - b.at)
    .flatMap(({ members }) => members)
}

export interface GroundActor extends Omit<Appearance, 'label'> {
  /** Explicit identity wins; direct local crowds without an ID use declaration order. */
  label?: string
  position: Vec3
  pose: 'stand' | 'walk' | 'sit'
  path?: Vec3[]
  /** For a seated actor with an authored path; source time in seconds. */
  riseAndWalk?: RiseAndWalk
  facing?: number
  speed?: number
  bottoms?: any
}
type GroundPhase = 'seated' | 'rising' | 'standing' | 'walk-in' | 'walking' | 'settled'
type GroundObservation = Readonly<{
  objectId: string
  seconds: number
  phase: GroundPhase
  root: {
    position: Vec3
    localRotation: Quat
    matrixWorld: readonly number[]
    sourceVelocity: Vec3 | null
  }
  joints: PoseSample['joints']
  endpoints: readonly { pointId: string; worldPoint: Vec3; worldVelocity: Vec3 | null }[]
}>

/** 根据指定步速与支撑脚解膝关节。停步后姿态固定，足底不继续滑行。 */
export function bindGroundCrowd(
  T: typeof import('three'),
  actors: readonly GroundActor[],
  identities?: readonly string[],
  readScene?: () => unknown
) {
  const root = new T.Group(),
    body = bindHumanAppearance(T)
  const members = new Set<string>()
  const reads = new Map<string, (seconds: number) => GroundObservation>()
  const prepareBasis = actors.some(
    (actor) => actor.riseAndWalk !== undefined || (readScene && actor.pose === 'walk' && actor.path?.length === 2)
  )
    ? bindFixedActorBasis(T, root)
    : undefined
  let adoptedBasis: ReturnType<NonNullable<typeof prepareBasis>>
  let time: number | undefined
  for (const [index, actor] of actors.entries()) {
    const authored = actor.label
    if (authored !== undefined && (typeof authored !== 'string' || !authored.trim()))
      throw Error('E_CHARACTER_CROWD_ID: empty member identity')
    const identity =
      identities?.[index] ??
      (authored === undefined ? JSON.stringify(['local', index]) : JSON.stringify(['named', authored]))
    if (members.has(identity)) throw Error('E_CHARACTER_CROWD_ID: duplicate member ' + (authored ?? identity))
    members.add(identity)
  }
  const samples = actors.map((a, index) => {
    const { position, pose, path, speed = 1, facing = 0 } = a
    if (
      !validPoint(position) ||
      !['walk', 'stand', 'sit'].includes(pose) ||
      !Number.isFinite(facing) ||
      !Number.isFinite(speed) ||
      speed <= 0
    )
      throw new Error('E_ACTOR_INPUT')
    const transition = a.riseAndWalk
    const label = a.label ?? JSON.stringify(['crowd', index])
    let windows: RiseAndWalk | undefined
    if (transition !== undefined) {
      const validWindow = (w: unknown): w is [number, number] =>
        Array.isArray(w) && w.length === 2 && w.every(Number.isFinite) && w[0] >= 0 && w[1] > w[0]
      if (
        !transition ||
        typeof transition !== 'object' ||
        Object.keys(transition).some((name) => name !== 'rise' && name !== 'walkIn') ||
        pose !== 'sit' ||
        !Array.isArray(path) ||
        !validWindow(transition.rise) ||
        !validWindow(transition.walkIn) ||
        transition.rise[1] > transition.walkIn[0]
      )
        throw Error('E_CHARACTER_RISE_WALK: ' + label + ' / expected a seated path and ordered rise / walk-in windows')
      windows = { rise: [...transition.rise], walkIn: [...transition.walkIn] }
    }
    if (path && ((!windows && pose !== 'walk') || path.length < 2 || !path.every(validPoint)))
      throw new Error('E_ACTOR_PATH')
    const actor = body({ ...a, label })
    const identity = identities?.[index] ?? label
    actor.root.name = identity
    root.add(actor.root)
    const targets = actor.sides.flatMap(({ side, hand, palm, foot, shoe }) => {
      const suffix = side < 0 ? 'L' : 'R'
      return [
        { name: 'palm' + suffix, joint: hand, offset: [0, palm.position.y, 0] as Vec3 },
        {
          name: 'toe' + suffix,
          joint: foot,
          offset: [0, shoe.position.y - shoe.scale.y, shoe.position.z + shoe.scale.z * 0.5] as Vec3
        }
      ]
    })
    let sample: ReturnType<typeof prepareGroundAction>
    let adoptedPose: ReturnType<typeof sample>
    let readMotion:
      | ((seconds: number, parameter: number) => { finished: boolean; velocity: Vec3 | null; yawRate?: number })
      | undefined
    let adoptedParameter = 0
    let ownedPosition: Vec3 | undefined
    let ownedRotation: Quat | undefined
    const place = (placement: { position: Vec3; quaternion: Quat }) => {
      adoptActorRoot(actor.root, placement)
      ownedPosition = placement.position
      ownedRotation = placement.quaternion
    }
    if (windows) {
      const motion = prepareRisingCrowdRoot(T, identity, position, facing, speed, path!, windows.walkIn)
      const poseAt = prepareRiseAndWalk(T, actor, windows, speed, a.seed)
      readMotion = motion.localMotionAt
      sample = (seconds) => {
        const { placement, poseSeconds, parameter } = motion.sampleAt(seconds)
        adoptedParameter = parameter
        place(placement)
        return poseAt(seconds, poseSeconds, Boolean(readScene))
      }
    } else {
      const motion = prepareCrowdRoot(T, identity, position, facing, speed, path)
      const poseAt = prepareGroundAction(T, actor, pose, speed, a.seed)
      if (!path) {
        // A pathless actor lets its owner change placement, so never infer its rate from the local pose.
        adoptActorRoot(actor.root, motion.placementAt(0).placement)
        sample = poseAt
      } else {
        readMotion = motion.localMotionAt
        sample = (seconds) => {
          const { placement, poseSeconds, parameter } = motion.placementAt(seconds)
          adoptedParameter = parameter
          place(placement)
          return poseAt(poseSeconds, Boolean(readScene && path.length === 2))
        }
      }
    }
    reads.set(identity, (seconds): GroundObservation => {
      if (actor.root.parent !== root || !actor.root.matrixAutoUpdate || !actor.root.matrixWorldAutoUpdate)
        throw Error('E_CHARACTER_SAMPLE_STALE: ' + identity + ' / root')
      if (readScene) {
        let scene = root.parent
        while (scene && !scene.isScene) scene = scene.parent
        if (!scene || scene !== readScene()) throw Error('E_CHARACTER_SAMPLE_STALE: ' + identity + ' / mounted scene')
      }
      root.updateWorldMatrix(true, false)
      const moved =
        ownedPosition &&
        ownedRotation &&
        (!actor.root.position.equals(new T.Vector3(...ownedPosition)) ||
          !actor.root.quaternion.equals(new T.Quaternion(...ownedRotation)))
      if (moved) throw Error('E_CHARACTER_SAMPLE_STALE: ' + identity)
      const motion = readMotion?.(seconds, adoptedParameter)
      const phase: GroundPhase = windows
        ? seconds < windows.rise[0]
          ? 'seated'
          : seconds < windows.rise[1]
            ? 'rising'
            : seconds < windows.walkIn[0]
              ? 'standing'
              : seconds < windows.walkIn[1]
                ? 'walk-in'
                : motion?.finished
                  ? 'settled'
                  : 'walking'
        : pose === 'sit'
          ? 'seated'
          : pose === 'stand'
            ? 'standing'
            : motion?.finished
              ? 'settled'
              : 'walking'
      for (const bind of actor.rig.joints) {
        const jointId = bind.id
        const expected = adoptedPose.pose[jointId]?.clone().normalize() ?? new T.Quaternion(...bind.rotation)
        const node = actor.rig.joint(jointId)
        if (
          !expected.equals(node.quaternion) ||
          node.position.x !== bind.bind[0] ||
          node.position.y !== (node === actor.pelvis ? adoptedPose.pelvisY : bind.bind[1]) ||
          node.position.z !== bind.bind[2] ||
          !node.matrixAutoUpdate ||
          !node.matrixWorldAutoUpdate ||
          node.scale.x !== 1 ||
          node.scale.y !== 1 ||
          node.scale.z !== 1
        )
          throw Error('E_CHARACTER_SAMPLE_STALE: ' + identity + ' / ' + jointId)
      }
      const captured = actor.rig.capturePositions(seconds, targets)
      const angular = adoptedPose.angular
      const heldRoot =
        windows && (phase === 'seated' || phase === 'standing') && motion?.velocity?.every((value) => value === 0)
      const yawRate = heldRoot ? 0 : motion?.yawRate
      const knownRootVelocity = yawRate === undefined ? null : motion?.velocity
      const basis = angular && knownRootVelocity ? adoptedBasis?.() : null
      const rates =
        basis && angular
          ? new Map([...angular].map(([joint, velocity]) => [actor.rig.joint(joint), velocity]))
          : undefined
      if (yawRate && rates) rates.set(actor.root, new T.Vector3(0, yawRate, 0))
      return {
        objectId: identity,
        seconds,
        phase,
        root: {
          position: actor.root.getWorldPosition(new T.Vector3()).toArray(),
          localRotation: actor.root.quaternion.toArray(),
          matrixWorld: [...actor.root.matrixWorld.elements],
          // The path owns velocity in crowd-local coordinates, never a host motion derivative.
          sourceVelocity: motion?.velocity ?? null
        },
        joints: captured.joints,
        endpoints: targets.map(({ name, joint, offset }, i) => {
          const worldPoint = captured.points[i]!
          let worldVelocity: Vec3 | null = null
          if (basis && rates && knownRootVelocity && !adoptedPose.unknown?.has(joint.name)) {
            const local = adoptedEffectorMotion(
              T,
              actor.root,
              joint,
              offset,
              knownRootVelocity,
              (node) => rates.get(node),
              (node) => (node === actor.pelvis ? new T.Vector3(0, adoptedPose.pelvisVelocity, 0) : undefined)
            )
            if (local) {
              const predicted = basis.point(local.expectedPoint)
              const velocity = basis.velocity(local.velocity)
              // Same floating-point point-match contract as capturePose; the
              // derivative must certify the actual adopted FK point.
              const tolerance =
                Number.EPSILON * 32 * Math.max(1, ...worldPoint.map(Math.abs), ...predicted.map(Math.abs))
              if (
                [...predicted, ...velocity].every(Number.isFinite) &&
                predicted.every((value, axis) => Math.abs(value - worldPoint[axis]!) <= tolerance)
              )
                worldVelocity = velocity
            }
          }
          return { pointId: name, worldPoint, worldVelocity }
        })
      }
    })
    return (seconds: number) => {
      adoptedPose = sample(seconds)
    }
  })
  function setTime(seconds: number) {
    if (!Number.isFinite(seconds)) throw new Error('E_ACTOR_TIME')
    time = undefined
    adoptedBasis = null
    samples.forEach((sample) => sample(seconds))
    adoptedBasis = prepareBasis?.() ?? null
    time = seconds
  }
  setTime(0)
  return {
    root,
    setTime,
    adoptedCharacter(id: string, seconds: number) {
      if (!Number.isFinite(seconds) || seconds !== time) throw Error('E_CHARACTER_SAMPLE_TIME: ' + id + ' / ' + seconds)
      const read = reads.get(id)
      if (!read) throw Error('E_CHARACTER_SAMPLE_MISSING: ' + id)
      return read(seconds)
    }
  }
}

// 关节在独立局部树上求解，显示树只提交共享材质与几何的实例矩阵。
export function bindCrowdMatrices(T: any, rigs: any, root: any) {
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
