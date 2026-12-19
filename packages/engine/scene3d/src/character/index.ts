import { sampleWake, type WakeSample } from '../environment/wake.ts'
import { centeredWaterFootprint, requireWaterSurface } from '../environment/water-footprint.ts'
import { createDomainClock, localSecondsOf, rngStream, worldObjectStream, type DomainClock } from '@framegantry/det'
import type { Vec3 } from '../model-doc.ts'
import { compareDomainContacts, waterContactProvenance, type WaterContactSource } from '../motion/contact-replay.ts'
import { waterTrack } from '../motion/water-contact-track.ts'
import { firstSurfaceEntry } from '../motion/surface-contact.ts'
import { bindHumanAppearance, type Appearance } from './human-appearance.ts'
import { prepareDiveAction } from './dive-action.ts'
import { prepareGroundAction } from './ground-action.ts'
import { prepareSwimmingAction } from './swimming-action.ts'
import { layoutCrowdRows, type CrowdRow } from './crowd.ts'
import type { DomainContact, ResultRef } from '@framegantry/schema'
import type { RigidFrame } from './rigid-attachment.ts'
import { prepareSupportConstraint } from './support-pose.ts'
import { carriedRootInFrame } from '../motion/carried-motion.ts'
import { adoptActorRoot, prepareCrowdRoot, prepareLinearActorRoot } from '../motion/actor-root.ts'
import type { DiveConstraint } from './dive-constraint-sources.ts'

import { prepareTerrainGait, type TerrainGait } from './terrain-gait.ts'
import { bindPoseClips } from './pose-driver.ts'

export function bindCharacter(three: Parameters<typeof bindPoseClips>[0]) {
  return {
    bindClips: (
      actor: Parameters<typeof bindPoseClips>[1],
      joints: Parameters<typeof bindPoseClips>[2],
      clips: Parameters<typeof bindPoseClips>[3]
    ) => bindPoseClips(three, actor, joints, clips)
  }
}

export interface GroundActor extends Omit<Appearance, 'label'> {
  /** Explicit identity wins; direct local crowds without an ID use declaration order. */
  label?: string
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
  water?: { level: number; id: string; size: readonly [number, number] }
  skin: any
  skins?: any[]
  hair: any
  trim: any
  outfits: any[]
  spectators?: CrowdRow[]
  swimmers?: Array<Athlete & { from: Vec3; to: Vec3; stroke?: 'breast' | 'crawl' }>
  dives?: Array<Athlete & { launch: Vec3; velocity: Vec3; takeoff: number }>
  gait?: TerrainGait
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
const validPoint = (p: Vec3) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)
/** 尾迹采样间隔（秒）；由项目时钟换算成帧，不按固定帧数推进 */
const WAKE_INTERVAL_SECONDS = 0.5

/** 根据指定步速与支撑脚解膝关节。停步后姿态固定，足底不继续滑行。 */
export function groundCast(T: any, actors: GroundActor[], identities?: readonly string[]) {
  const root = new T.Group(),
    body = bindHumanAppearance(T)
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
    if (path && (pose !== 'walk' || path.length < 2 || !path.every(validPoint))) throw new Error('E_ACTOR_PATH')
    const label = a.label ?? JSON.stringify(['crowd', index])
    const actor = body({ ...a, label })
    const identity = identities?.[index] ?? label
    if (identities) actor.root.name = identity
    const sampleMotion = prepareCrowdRoot(T, identity, position, facing, speed, path)
    root.add(actor.root)
    const samplePose = prepareGroundAction(T, actor, pose, speed, a.seed)
    if (!path) {
      // A pathless actor has placement, not a running trajectory. Do not
      // overwrite placement changed by the mounted scene between samples.
      adoptActorRoot(actor.root, sampleMotion.placementAt(0).placement)
      return samplePose
    }
    return (seconds: number) => {
      const { placement, poseSeconds } = sampleMotion.placementAt(seconds)
      adoptActorRoot(actor.root, placement)
      samplePose(poseSeconds)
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

export function createCharacterMount(T: any, world?: PerformanceSeedScope) {
  const declaredOwners = new Map(world?.bindings?.map(({ instancePath, ownerKey }) => [instancePath, ownerKey]))
  return function mountCast(
    spec: Cast,
    supportFor?: (ref: ResultRef) => (seconds: number, side: 'left' | 'right') => RigidFrame,
    diveKeepouts: readonly DiveConstraint[] = []
  ) {
    const { outfits, hair, skin, trim, seed } = spec
    const water =
      spec.swimmers?.length || spec.dives?.length
        ? requireWaterSurface(spec.water, spec.instancePath, '/cast aquatic action')
        : undefined
    const footprint = water && centeredWaterFootprint(water.size)
    const inWater = (p: Vec3) => footprint!.contains(p[0], p[2])
    const initialClock = createDomainClock(spec.clock)
    const { fps, validFrames: durationFrames } = initialClock
    if (!(
      Number.isFinite(fps) &&
      fps > 0 &&
      Number.isSafeInteger(durationFrames) &&
      durationFrames > 1 &&
      Number.isSafeInteger(seed) &&
      (!water || (Number.isFinite(water.level) && water.id)) &&
      outfits?.length
    ))
      throw new Error('E_PERFORMERS_INPUT')
    const secondsOf = (frame: number): number => frame / fps
    const root = new T.Group(),
      rigs = new T.Group(),
      body = bindHumanAppearance(T)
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
    const aquaticContacts: typeof contacts = []
    const impacts: DomainContact[] = [],
      wakes: WakeSample[] = [],
      waveSources: Array<{
        contacts: DomainContact[]
        wakes: WakeSample[]
        source: WaterContactSource
      }> = []
    if (typeof spec.instancePath !== 'string' || !spec.instancePath) throw new Error('E_PERFORMER_SCOPE')
    const samples: Array<(frame: number, seconds: number) => void> = []
    const prepareStances: Array<(seconds: number) => () => void> = []
    const members = layoutCrowdRows(T, seed, spec.spectators ?? [])
    const crowd = groundCast(
      T,
      members.map(({ appearanceKey, garment, pose, position, facing, path, speed }) => ({
        ...appearance(appearanceKey),
        bottoms: outfits[Math.floor(garment * outfits.length)],
        pose,
        position,
        facing,
        path,
        speed
      })),
      members.map(({ memberId }) => memberId)
    )
    rigs.add(crowd.root)
    samples.push((_, seconds) => crowd.setTime(seconds))
    function athlete(a: Athlete, aquatic = false) {
      if (typeof a.id !== 'string' || !a.id.trim() || contacts.some((c) => c.id === a.id))
        throw new Error('E_PERFORMER_ID: ' + a.id)
      const look = appearance(a.id, a)
      const actor = body(look)
      const contact = new T.Object3D()
      const target = { id: a.id, object: contact }
      contacts.push(target)
      if (aquatic) aquaticContacts.push(target)
      root.add(contact)
      rigs.add(actor.root)
      return { actor, contact }
    }
    const gait = spec.gait
    const gaitActor =
      gait &&
      (() => {
        const actor = body(appearance(gait.id, gait))
        root.add(actor.root)
        return actor
      })()
    if (gaitActor) {
      gaitActor.root.name = 'gait-actor:' + gait!.id
      gaitActor.root.visible = false
    }
    let gaitBound = false
    function bindGait(ray: Parameters<typeof prepareTerrainGait>[4]) {
      if (!gait || !gaitActor || gaitBound) throw Error('E_TERRAIN_GAIT: invalid or duplicate terrain binding')
      const { from, to, yaw } = gait.root
      const rootAt = prepareLinearActorRoot(T, gait.id, from, to, yaw, gait.fromSeconds, gait.toSeconds)
      prepareStances.push(prepareTerrainGait(T, gaitActor, gait, rootAt, ray, supportFor))
      gaitBound = true
    }
    for (const swim of spec.swimmers ?? []) {
      const { level, id: surface, size: waterSize } = water!
      const { actor, contact } = athlete(swim, true)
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
      const trackWakes = sampleWake(path.surfaceTimeline, WAKE_INTERVAL_SECONDS, 0.25, inWater)
      const accepted = [...new Set([...entries, ...trackWakes.map((wake) => wake.contact)])]
      const source = waterContactProvenance(
        JSON.stringify([unboundedSource.version, waterSize]),
        accepted,
        accepted.find((contact) => unboundedSource.isInitialOverlap(contact))
      ).contactSource(spec.instancePath)
      wakes.push(...trackWakes)
      waveSources.push({ contacts: entries, wakes: trackWakes, source })
      // 划水速率用米/秒：路径长度 ÷ 局部秒，不按帧数换算
      const speed = Math.hypot(to[0] - from[0], to[2] - from[2]) / secondsOf(durationFrames - 1)
      const samplePose = prepareSwimmingAction(T, actor, stroke, speed)
      samples.push((f, seconds) => {
        const { lift, roll } = samplePose(seconds)
        const [x, y, z] = path.at(f)
        adoptActorRoot(actor.root, {
          position: [x, y + (lift - 0.095) * actor.scale, z],
          quaternion: new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2 - 0.2, yaw, roll, 'YXZ')).toArray()
        })
        // Publish the distinct water-body center; it is an output, not an input to the painted root.
        contact.position.set(x, y, z)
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
      actor.root.name = 'support-actor:' + stance.id
      // The named actor owns a separate draw group so the admitted source
      // interval, not a dummy pose, controls its presence.
      root.add(actor.root)
      const leg = actor.sides[foot === 'left' ? 0 : 1]!
      const sole = leg.shoe
      const scale = actor.scale
      const constraint = prepareSupportConstraint(T, stance.id, {
        proximal: leg.thigh.position.clone().multiply(actor.root.scale).toArray(),
        first: -leg.knee.position.y * scale,
        second: -leg.foot.position.y * scale,
        terminal: [0, (sole.position.y - sole.scale.y) * scale, sole.position.z * scale],
        rootHeight: pelvis[0],
        rootForward: pelvis[1]
      })
      // Establish reachability before registering any output. The relative
      // hinge target will be the same in every rigidly carried sample.
      const sample = (seconds: number) => {
        const support = at(seconds, 'right')
        const root = carriedRootInFrame(T, support, constraint.rootOffset)
        return { root, pose: constraint.sample(seconds, root, support) }
      }
      sample(fromSeconds)
      prepareStances.push((seconds) => {
        if (seconds < fromSeconds || seconds >= toSeconds)
          return () => {
            actor.root.visible = false
            contact.visible = false
          }
        const state = sample(seconds)
        const rotations = actor.rig.prepareRotations(
          Object.fromEntries(
            [leg.thigh, leg.knee, leg.foot].map((node, i) => [
              node.name,
              new T.Quaternion().fromArray(state.pose.joints[i]!.localRotation)
            ])
          )
        )
        return () => {
          adoptActorRoot(actor.root, state.root)
          rotations()
          contact.position.copy(
            root.worldToLocal(
              actor.rig.endpoint('toe' + (foot === 'left' ? 'L' : 'R'), [
                0,
                sole.position.y - sole.scale.y,
                sole.position.z
              ])
            )
          )
          actor.root.visible = true
          contact.visible = true
        }
      })
    }
    for (const dive of spec.dives ?? []) {
      const { level, id: surface, size: waterSize } = water!
      const { id, launch, velocity, takeoff } = dive
      if (
        !validPoint(launch) ||
        !validPoint(velocity) ||
        !Number.isFinite(takeoff) ||
        launch[1] < level ||
        velocity[1] <= 0
      )
        throw new Error('E_DIVE_LAUNCH')
      const { actor, contact } = athlete(dive, true)
      contact.name = 'dive-endpoint:' + id
      const takeoffSeconds = secondsOf(takeoff)
      const action = prepareDiveAction(T, actor, { id, launch, velocity, takeoffSeconds, fps, level, diveKeepouts })
      const identity = { subjectId: id, partId: 'hands', surfaceId: surface, crossingIndex: 0 }
      const visibility = { from: 0, to: secondsOf(durationFrames) }
      const entry = firstSurfaceEntry({
        identity,
        span: action.bracket,
        sourceOrigin: takeoffSeconds,
        visibility,
        endpointAt: action.endpointAt,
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
        actor.scale,
        waterSize,
        action.signature
      ])
      const source = waterContactProvenance(trackInput, contacts).contactSource(spec.instancePath)
      impacts.push(...contacts)
      waveSources.push({ contacts, wakes: [], source })
      samples.push((_, seconds) => contact.position.set(...action.apply(seconds)))
    }
    if (gait && contacts.some(({ id }) => id === gait.id)) throw Error('E_PERFORMER_ID: ' + gait.id)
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
      // A failed live support must not leave one actor in the new frame and another in the old one.
      const adoptStances = prepareStances.map((prepare) => prepare(seconds))
      for (const sample of samples) sample(f, seconds)
      for (const adopt of adoptStances) adopt()
      sync()
    }
    setFrame(initialClock)
    return { root, setFrame, bindGait, wakes, contacts, aquaticContacts, impacts, waveSources }
  }
}
