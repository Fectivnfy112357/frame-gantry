import { sampleWake, type WakeSample } from '../environment/wake.ts'
import { centeredWaterFootprint, requireWaterSurface } from '../environment/water-footprint.ts'
import { createDomainClock, localSecondsOf, rngStream, worldObjectStream, type DomainClock } from '@framegantry/det'
import type { Vec3 } from '../model-doc.ts'
import { compareDomainContacts, waterContactProvenance, type WaterContactSource } from '../motion/contact-replay.ts'
import { waterTrack } from '../motion/water-contact-track.ts'
import { firstSurfaceEntry } from '../motion/surface-contact.ts'
import { bindHumanAppearance, type Appearance } from './human-appearance.ts'
import { prepareDiveAction } from './dive-action.ts'
import { prepareSwimmingAction } from './swimming-action.ts'
import { bindGroundCrowd, bindCrowdMatrices, layoutCrowdRows, type CrowdRow, type GroundActor } from './crowd.ts'
import type { DomainContact, ResultRef } from '@framegantry/schema'
import { attachedRigidFrame, rigidPointVelocity, type RigidFrame } from './rigid-attachment.ts'
import { prepareSupportConstraint } from './support-pose.ts'
import { carriedRootInFrame } from '../motion/carried-motion.ts'
import { adoptActorRoot, prepareLinearActorRoot } from '../motion/actor-root.ts'
import type { DiveConstraint } from './dive-constraint-sources.ts'

import { prepareTerrainGait, type TerrainGait } from './terrain-gait.ts'
import { bindPoseClips } from './pose-driver.ts'
import { bindSceneObjectLifetime } from '../bindings.ts'
import { endpointResidual } from './constraint-window.ts'
import type { AdoptedCharacter } from './pose.ts'
import { bindStanceGaze, type StanceGaze } from './gaze.ts'
import { bindFixedActorPlacement } from './adopted-placement.ts'

export function bindCharacter(three: Parameters<typeof bindPoseClips>[0], readScene?: () => unknown) {
  return {
    crowd: (actors: GroundActor[]) => bindGroundCrowd(three, actors, undefined, readScene),
    bindClips: (
      actor: Parameters<typeof bindPoseClips>[1],
      joints: Parameters<typeof bindPoseClips>[2],
      clips: Parameters<typeof bindPoseClips>[3]
    ) => bindPoseClips(three, actor, joints, clips)
  }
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
      gaze?: StanceGaze
    }
  >
}

export type CharacterIntent = Pick<Cast, 'spectators' | 'swimmers' | 'dives' | 'stances' | 'gait'>

export function characterSubjects(intent: CharacterIntent | undefined) {
  return [...(intent?.swimmers ?? []), ...(intent?.dives ?? []), ...(intent?.stances ?? [])]
}

export function bindShotCharacters(
  T: typeof import('three'),
  world: PerformanceSeedScope | undefined,
  readSkinColor: () => InstanceType<typeof T.Color>,
  cloth: (token: string, seed: number) => InstanceType<typeof T.Material>
) {
  const mount = createCharacterMount(T, world)
  return (
    intent: CharacterIntent,
    context: Pick<Cast, 'instancePath' | 'clock' | 'seed' | 'water'>,
    supportFor: Parameters<typeof mount>[1],
    keepouts: Parameters<typeof mount>[2]
  ) => {
    const skins = [0.72, 1, 1.18].map(
      (level) => new T.MeshStandardMaterial({ color: readSkinColor().multiplyScalar(level) })
    )
    const color = (name: string) => cloth('color.' + name, context.seed)
    return mount(
      {
        ...intent,
        ...context,
        skin: skins[1],
        skins,
        hair: color('muted'),
        trim: color('text'),
        outfits: ['muted', 'danger', 'text', 'warning', 'muted'].map(color)
      },
      supportFor,
      keepouts
    )
  }
}

const tau = 2 * Math.PI
const validPoint = (p: Vec3) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)
/** 尾迹采样间隔（秒）；由项目时钟换算成帧，不按固定帧数推进 */
const WAKE_INTERVAL_SECONDS = 0.5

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
    const contactReaders = new Map<string, () => InstanceType<typeof T.Object3D>>()
    const readSkeletalBinding = new Map<string, () => void>()
    const declaredStances = new Set<string>()
    const adoptedStances = new Map<string, AdoptedCharacter>()
    const adoptedSwims = new Map<string, AdoptedCharacter>()
    const swimProjectionRoots = new Map<string, () => InstanceType<typeof T.Object3D>>()
    const adoptedDives = new Map<string, ReturnType<ReturnType<typeof prepareDiveAction>['apply']>>()
    const worldBasis = new T.Matrix4()
    const snapshotAquaticPlacement = bindFixedActorPlacement(T, root)
    let readAquaticPlacement: ReturnType<typeof snapshotAquaticPlacement> = null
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
    const crowd = bindGroundCrowd(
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
      if (typeof a.id !== 'string' || !a.id.trim() || contactReaders.has(a.id))
        throw new Error('E_PERFORMER_ID: ' + a.id)
      const look = appearance(a.id, a)
      const actor = body(look)
      const contact = new T.Object3D()
      const target = { id: a.id, object: contact }
      contacts.push(target)
      if (aquatic) aquaticContacts.push(target)
      root.add(contact)
      contactReaders.set(a.id, bindSceneObjectLifetime(contact, root, a.id))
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
    let adoptedGait: AdoptedCharacter | undefined
    function bindGait(ray: Parameters<typeof prepareTerrainGait>[4]) {
      if (!gait || !gaitActor || gaitBound) throw Error('E_TERRAIN_GAIT: invalid or duplicate terrain binding')
      const { from, to, yaw } = gait.root
      const rootAt = prepareLinearActorRoot(T, gait.id, from, to, yaw, gait.fromSeconds, gait.toSeconds)
      prepareStances.push(
        prepareTerrainGait(T, gaitActor, gait, rootAt, ray, supportFor, (adopted) => {
          adoptedGait = adopted
        })
      )
      gaitBound = true
    }
    for (const swim of spec.swimmers ?? []) {
      const { level, id: surface, size: waterSize } = water!
      const { actor, contact } = athlete(swim, true)
      const readActor = bindSceneObjectLifetime(actor.root, rigs, swim.id)
      swimProjectionRoots.set(swim.id, readActor)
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
        readActor()
        const { lift, liftVelocity, roll } = samplePose.apply(seconds)
        const [x, y, z] = path.at(f)
        const position: Vec3 = [x, y + (lift - 0.095) * actor.scale, z]
        const quaternion = new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2 - 0.2, yaw, roll, 'YXZ')).toArray()
        adoptActorRoot(actor.root, { position, quaternion })
        const parent = actor.root.parent
        parent?.updateWorldMatrix(true, false)
        // The center path clamps at its endpoints; at the clamp itself the
        // two-sided root derivative is not defined. The stroke supplies
        // limb derivatives only where its own joint curves are differentiable.
        const end = secondsOf(durationFrames - 1)
        if (seconds > 0 && seconds !== end && (!parent || parent.matrixWorld.equals(worldBasis))) {
          const velocity: Vec3 = seconds < end ? path.trajectoryAt(seconds).velocity : [0, 0, 0]
          velocity[1] += liftVelocity * actor.scale
          const captured = actor.rig.capturePose(seconds, samplePose.effectors(seconds, velocity))
          adoptedSwims.set(swim.id, {
            verify: captured.verify,
            value: {
              seconds,
              sample: captured.value,
              root: { objectId: swim.id, seconds, position, quaternion, worldVelocity: velocity },
              phase: 'swimming',
              residuals: []
            }
          })
        }
        // Publish the distinct water-body center; it is an output, not an input to the painted root.
        contact.position.set(x, y, z)
      })
    }

    const propHands = new Map<
      string,
      (hand: 'left' | 'right') => {
        from: number
        to: number
        read: (seconds: number, side: 'left' | 'right') => RigidFrame
      }
    >()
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
      declaredStances.add(stance.id)
      contact.name = 'support-endpoint:' + stance.id
      actor.root.name = 'support-actor:' + stance.id
      // The named actor owns a separate draw group so the admitted source
      // interval, not a dummy pose, controls its presence.
      root.add(actor.root)
      const readActor = bindSceneObjectLifetime(actor.root, root, stance.id)
      readSkeletalBinding.set(stance.id, () => {
        readActor()
        actor.rig.verify()
      })
      const gaze =
        stance.gaze === undefined
          ? undefined
          : bindStanceGaze(
              T,
              stance.id,
              actor.root,
              actor.head,
              stance.gaze,
              [fromSeconds, toSeconds],
              supportFor,
              actor.rig.joint
            )
      const leg = actor.sides[foot === 'left' ? 0 : 1]!
      const sole = leg.shoe
      const effector = 'toe' + (foot === 'left' ? 'L' : 'R')
      const offset: Vec3 = [0, sole.position.y - sole.scale.y, sole.position.z]
      const scale = actor.scale
      const constraint = prepareSupportConstraint(T, stance.id, {
        proximal: leg.thigh.position.clone().multiply(actor.root.scale).toArray(),
        first: -leg.knee.position.y * scale,
        second: -leg.foot.position.y * scale,
        terminal: offset.map((value) => value * scale) as Vec3,
        rootHeight: pelvis[0],
        rootForward: pelvis[1]
      })
      // Establish reachability before registering any output. The relative
      // hinge target will be the same in every rigidly carried sample.
      const sample = (seconds: number) => {
        const support = at(seconds, 'right')
        const root = carriedRootInFrame(T, support, constraint.rootOffset)
        return { root, support, pose: constraint.sample(seconds, root, support) }
      }
      sample(fromSeconds)
      propHands.set(stance.id, (hand) => {
        // The rig's registered effector, not the palm display mesh, defines the held point.
        // Supported stance arms remain rigid relative to the driven actor root.
        const suffix = hand === 'left' ? 'L' : 'R'
        const effector = 'palm' + suffix
        const point = actor.rig.endpoint(effector)
        const handNode = actor.rig.joint('hand' + suffix)
        const chain = [handNode]
        for (let node = handNode.parent; node && node !== actor.root; node = node.parent) chain.push(node)
        const rotations = chain.map((node) => node.quaternion.clone())
        const positions = chain.map((node) => node.position.clone())
        const scales = chain.map((node) => node.scale.clone())
        const handRootScale = actor.root.scale.clone()
        const quaternion = new T.Quaternion()
        for (const rotation of rotations) quaternion.premultiply(rotation)
        const local = {
          position: actor.root.worldToLocal(point).multiply(handRootScale).toArray() as Vec3,
          quaternion: quaternion.toArray(),
          velocity: [0, 0, 0] as Vec3,
          angularVelocity: [0, 0, 0] as Vec3
        }
        return {
          from: fromSeconds,
          to: toSeconds,
          read(seconds, side) {
            readActor()
            actor.rig.verify()
            if (
              chain.some(
                (node, i) =>
                  node.parent !== (chain[i + 1] ?? actor.root) ||
                  !node.position.equals(positions[i]!) ||
                  !node.quaternion.equals(rotations[i]!) ||
                  !node.scale.equals(scales[i]!)
              ) ||
              !actor.root.scale.equals(handRootScale)
            )
              throw Error('E_PROP_HAND: adopted hand frame changed for ' + stance.id + '/' + effector)
            root.updateWorldMatrix(true, false)
            if (!root.matrixWorld.equals(new T.Matrix4()))
              throw Error('E_PROP_HAND: character requires the identity shot basis')
            return attachedRigidFrame(T, carriedRootInFrame(T, at(seconds, side), constraint.rootOffset), local)
          }
        }
      })
      prepareStances.push((seconds) => {
        if (seconds < fromSeconds || seconds >= toSeconds)
          return () => {
            actor.root.visible = false
            contact.visible = false
          }
        readActor()
        const state = sample(seconds)
        const head = gaze?.prepare(seconds, state.root)
        const rotations = actor.rig.prepareRotations({
          ...Object.fromEntries(
            [leg.thigh, leg.knee, leg.foot].map((node, i) => [
              node.name,
              new T.Quaternion().fromArray(state.pose.joints[i]!.localRotation)
            ])
          ),
          ...(head ? head.rotations : {})
        })
        return () => {
          adoptActorRoot(actor.root, state.root)
          rotations()
          const solved = state.pose.endpoints[0]!
          // The opposite leg and both palms retain their local pose;
          // carry their actual offsets with the solved root derivative.
          const freeLeg = actor.sides[foot === 'left' ? 1 : 0]!
          const movingEndpoints = [
            ...actor.sides.map(({ side, palm }) => ({
              name: side < 0 ? 'palmL' : 'palmR',
              offset: [0, palm.position.y, 0] as Vec3
            })),
            {
              name: foot === 'left' ? 'toeR' : 'toeL',
              offset: [0, freeLeg.shoe.position.y - freeLeg.shoe.scale.y, freeLeg.shoe.position.z] as Vec3
            }
          ].map(({ name, offset }) => {
            const point = actor.rig.endpoint(name, offset)
            return {
              name,
              offset,
              expectedPoint: point.toArray(),
              velocity: rigidPointVelocity(
                state.root.worldVelocity,
                state.root.worldAngularVelocity,
                point.sub(new T.Vector3(...state.root.position)).toArray()
              )
            }
          })
          const adopted = actor.rig.capturePose(seconds, [
            {
              name: effector,
              offset,
              expectedPoint: solved.worldPoint,
              velocity: solved.worldVelocity
            },
            ...movingEndpoints
          ])
          const actual = adopted.value.endpoints[0]!
          contact.position.copy(root.worldToLocal(new T.Vector3(...actual.worldPoint)))
          adoptedStances.set(stance.id, {
            verify: adopted.verify,
            value: {
              seconds,
              phase: 'planted',
              root: {
                objectId: stance.id,
                seconds,
                position: [...state.root.position],
                quaternion: [...state.root.quaternion],
                worldVelocity: [...state.root.worldVelocity]
              },
              sample: adopted.value,
              residuals: [endpointResidual(state.support.position, actual.worldPoint)],
              ...(head?.report ? { gaze: head.report() } : {})
            }
          })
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
      const readActor = bindSceneObjectLifetime(actor.root, rigs, id)
      readSkeletalBinding.set(id, () => {
        readActor()
        actor.rig.verify()
      })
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
      samples.push((_, seconds) => {
        readActor()
        const adopted = action.apply(seconds)
        contact.position.set(...adopted.point)
        adoptedDives.set(id, adopted)
      })
    }
    if (gait && contactReaders.has(gait.id)) throw Error('E_PERFORMER_ID: ' + gait.id)
    const sync = bindCrowdMatrices(T, rigs, root)
    impacts.sort(compareDomainContacts)
    let adoptedSourceSeconds: number | undefined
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
      adoptedSourceSeconds = undefined
      readAquaticPlacement = null
      adoptedStances.clear()
      adoptedGait = undefined
      adoptedDives.clear()
      adoptedSwims.clear()
      // A failed live support must not leave one actor in the new frame and another in the old one.
      const adoptStances = prepareStances.map((prepare) => prepare(seconds))
      for (const sample of samples) sample(f, seconds)
      for (const adopt of adoptStances) adopt()
      sync()
      if (adoptedDives.size || adoptedSwims.size) readAquaticPlacement = snapshotAquaticPlacement()
      // Match the scheduler's source-time conversion, including nonzero start
      // frames. A failed adoption invalidates the last publication.
      adoptedSourceSeconds = clock.projectSeconds - initialClock.instanceStartFrame / fps
    }
    setFrame(initialClock)
    function adoptedEndpoint(id: string, sourceSeconds?: number) {
      const read = contactReaders.get(id)
      if (!read) throw Error('E_SCENE_BINDING_MISSING: ' + spec.instancePath + '/' + id)
      const endpoint = read()
      readSkeletalBinding.get(id)?.()
      adoptedStances.get(id)?.verify()
      adoptedDives.get(id)?.verify()
      adoptedSwims.get(id)?.verify()
      if (sourceSeconds !== undefined && sourceSeconds !== adoptedSourceSeconds)
        throw Error('E_CHARACTER_SAMPLE_TIME: ' + spec.instancePath + '/' + id + ' / ' + sourceSeconds)
      return endpoint
    }
    function adoptedCharacter(id: string, sourceSeconds: number) {
      if (id === gait?.id) {
        if (sourceSeconds !== adoptedSourceSeconds)
          throw Error('E_CHARACTER_SAMPLE_TIME: ' + spec.instancePath + '/' + id + ' / ' + sourceSeconds)
        adoptedGait?.verify()
        return adoptedGait ? structuredClone(adoptedGait.value) : null
      }
      adoptedEndpoint(id, sourceSeconds)
      const stance = adoptedStances.get(id)
      if (stance) return structuredClone(stance.value)
      const flight = adoptedDives.get(id)?.adopted ?? adoptedSwims.get(id)
      if (!flight) return null
      const placed = readAquaticPlacement?.(flight.value)
      return placed ? structuredClone(placed) : null
    }
    function adoptedPoint(id: string, sourceSeconds: number): Vec3 {
      const marker = adoptedEndpoint(id, sourceSeconds)
      const stance = adoptedStances.get(id)
      if (stance) return [...stance.value.sample.endpoints[0]!.worldPoint]
      if (declaredStances.has(id)) throw Error('E_CHARACTER_SAMPLE_WINDOW: ' + spec.instancePath + '/' + id)
      const dive = adoptedDives.get(id)
      if (dive) return root.localToWorld(new T.Vector3(...dive.point)).toArray()
      // Screen placement follows the painted actor, not the separate water contact.
      const readSwimRoot = swimProjectionRoots.get(id)
      if (readSwimRoot) return root.localToWorld(readSwimRoot().getWorldPosition(new T.Vector3())).toArray()
      return marker.getWorldPosition(new T.Vector3()).toArray()
    }
    return {
      root,
      setFrame,
      bindGait,
      adoptedEndpoint,
      adoptedPoint,
      adoptedCharacter,
      propHand: (actorId: string, hand: 'left' | 'right') => propHands.get(actorId)?.(hand),
      wakes,
      contacts,
      aquaticContacts,
      impacts,
      waveSources
    }
  }
}
