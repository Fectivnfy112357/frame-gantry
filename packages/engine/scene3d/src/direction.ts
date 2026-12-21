import { gazeReference } from './character/gaze.ts'
import { createAtmosphere } from './environment/atmosphere.ts'
import { mountSpray } from './environment/spray-mesh.ts'
import { requireWaterSurface } from './environment/water-footprint.ts'
import { createDomainClock, localSecondsOf, type DomainClock } from '@framegantry/det'
import { createSetPieces, validateLandingGroups, type SetPiecesSpec } from './set-pieces.ts'
import { projectScreenPoint } from './camera/projection.ts'
import { compareSurfaceHits } from './geometry/surface-selection.ts'
import { bindSceneObjectLifetime } from './bindings.ts'
import { waterEventLedger } from './motion/contact-replay.ts'
import { prepareHandoff, prepareOwnership, type RigidReader } from './character/interaction.ts'
import { attachedRigidFrame } from './character/rigid-attachment.ts'
import { prepareSupportedDrop, type HandOwner, type SupportedDrop } from './motion/supported-drop.ts'
import { gaitSupports, validateTerrainGait } from './character/terrain-gait.ts'
import { pinLandingGeometry } from './character/landing-surface.ts'
import { bindPlanarGraspSet, type PlanarGrasp } from './character/planar-grasp.ts'
import type { DomainContact, ResultRef, SurfaceHit } from '@framegantry/schema'

import type { LightSpec, CameraSpec, SkySpec, WaterSpec, createSceneDoc } from './scene-doc.ts'
import {
  characterSubjects,
  type bindShotCharacters,
  type CharacterIntent,
  type PerformanceSeedScope
} from './character/index.ts'
import type { createDiveConstraintSources } from './character/dive-constraint-sources.ts'

interface Shot {
  camera: CameraSpec
  sky: SkySpec
  pieces?: SetPiecesSpec
  lights?: LightSpec[]
  samples?: number
  fill?: boolean
  water?: WaterSpec
  cast?: CharacterIntent
  drops?: SupportedDrop[]
  planarGrasps?: readonly PlanarGrasp[]
  contactSound?: { asset: string; gain?: number }
  /** Explicit finite, wettable landing surface; never infer it from a camera or prop. */
  contactFloor?: {
    id: string
    level: number
    size: [number, number]
    wetness: {
      radius: number
      lifetimeSeconds: number
      resolution: [number, number]
      dry: string
      wet: string
    }
  }
  spray?: { count: number; radius: number }
}
const SHOT_FIELDS = {
  camera: true,
  sky: true,
  pieces: true,
  lights: true,
  samples: true,
  fill: true,
  water: true,
  cast: true,
  drops: true,
  planarGrasps: true,
  contactSound: true,
  contactFloor: true,
  spray: true
} satisfies Record<keyof Shot, true>

export function createDirection(
  T: any,
  k: any,
  mountCharacters: ReturnType<typeof bindShotCharacters>,
  prepareScene: ReturnType<typeof createSceneDoc>['prepare'],
  resolve?: (key: string) => unknown,
  readView?: () => any,
  performanceSeed?: PerformanceSeedScope,
  stageContactSound?: (asset: string, gain: number, events: readonly DomainContact[]) => void,
  captureDiveConstraints?: ReturnType<typeof createDiveConstraintSources>['capture']
) {
  function direct(o: any, s: Shot) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw Error('E_SHOT_INPUT: expected scene intent')
    for (const field of Object.keys(s))
      if (!Object.hasOwn(SHOT_FIELDS, field)) throw Error('E_SHOT_INPUT: unknown /' + field)
    const { fps, frames: durationFrames, scene, camera } = o
    const secondsLimit = durationFrames / fps
    if (s.cast?.gait !== undefined) validateTerrainGait(s.cast.gait, secondsLimit)
    const landingGroups = s.cast?.gait?.landingGroups
    validateLandingGroups(s.pieces, landingGroups)
    const floor = s.contactFloor
    if (s.water && floor) throw Error('E_PROP_CONTACT: choose exactly one finite water or wettable landing surface')
    // Normalize the real scene input before any host callback or resource mount.
    const preparedScene = prepareScene({
      terrain: s.cast?.gait?.terrain ?? null,
      water: s.water ?? null,
      camera: s.camera,
      sky: s.sky,
      entities: [],
      lights: [{ id: 'key', type: 'sun', shadow: true }, ...(s.lights ?? [])],
      timeline: { durationFrames }
    })
    const { water } = preparedScene
    const diveConstraints = s.cast?.dives?.length ? captureDiveConstraints?.(scene) : undefined
    const initialClock = createDomainClock(o.clock)
    const seed = s.cast ? o.instanceSeed : 0
    const color = (name: string) => {
      const token = 'color.' + name
      const hex = resolve?.(token)
      if (typeof hex !== 'string') throw Error('E_MODEL_TOKEN_MISSING: ' + token)
      return new T.Color(hex)
    }
    if (s.spray) requireWaterSurface(water ?? undefined, o.instancePath, '/spray')
    const plane = water ?? floor
    const declaredDrops = (s.drops ?? []).map((drop) => {
      if ((drop.hold === undefined) === (drop.support === undefined))
        throw Error('E_PROP_HAND: declare exactly one support or initial hand for ' + drop.id)
      if (!drop.hold) return { ...drop }
      if (drop.hold.transfers !== undefined && !Array.isArray(drop.hold.transfers))
        throw Error('E_PROP_HAND: expected transfers for ' + drop.id)
      return { ...drop, hold: { ...drop.hold, transfers: drop.hold.transfers?.map((x) => ({ ...x })) } }
    })
    const rebounds = declaredDrops.filter(({ restitution }) => restitution !== undefined)
    if (
      rebounds.length > 1 ||
      (rebounds.length === 1 &&
        (!floor ||
          !Number.isFinite(rebounds[0]!.restitution) ||
          rebounds[0]!.restitution! < 0 ||
          rebounds[0]!.restitution! > 1))
    )
      throw Error('E_PROP_RESTITUTION: a single drop on contactFloor may declare a finite coefficient in [0,1]')
    if (declaredDrops.length && !plane)
      throw Error('E_PROP_CONTACT: choose exactly one finite water or wettable landing surface')
    if (
      floor &&
      (!floor.id ||
        !Number.isFinite(floor.level) ||
        !Array.isArray(floor.size) ||
        floor.size.length !== 2 ||
        !floor.size.every((value) => Number.isFinite(value) && value > 0) ||
        !floor.wetness ||
        !Number.isFinite(floor.wetness.radius) ||
        floor.wetness.radius <= 0 ||
        !Number.isFinite(floor.wetness.lifetimeSeconds) ||
        floor.wetness.lifetimeSeconds <= 0)
    )
      throw Error('E_COVERAGE_IMPACT: invalid declared floor or wetness')
    if (s.contactSound && (!plane || typeof stageContactSound !== 'function'))
      throw Error('E_DOMAIN_CONTACT_AUDIO: needs a contact producer and the capture host')
    if (s.samples !== undefined) o.multisample(s.samples)
    const instanceStartSeconds = initialClock.instanceStartFrame / fps
    const pieces = s.pieces && createSetPieces(T, k, resolve).setPieces(s.pieces, landingGroups)
    if (pieces) scene.add(pieces.root)
    if (pieces?.outputs.length) {
      if (!o.domain?.publish) throw Error('E_DOMAIN_MOUNT: missing attach-point producer')
      for (const { point, checkLifetime } of pieces.outputs) {
        o.domain.publish({
          ref: { instancePath: o.instancePath, objectId: point.objectId, resultName: point.pointId },
          kind: 'attachPoint',
          space: 'local',
          instanceStartSeconds,
          window: {
            fromSeconds: instanceStartSeconds,
            toSeconds: (initialClock.instanceStartFrame + durationFrames) / fps
          },
          checkLifetime,
          dependencies: [],
          sample: () => point
        })
      }
    }
    function anchorFor(ref: ResultRef) {
      if (!pieces || !ref || Object.keys(ref).length !== 3)
        throw Error('E_PIECE_SUPPORT: missing explicit ResultRef and supporting set piece')
      const anchor = pieces.anchor(ref, o.instancePath)
      return (seconds: number, side: 'left' | 'right') =>
        anchor.at(
          {
            ...initialClock,
            localFrame: seconds * fps,
            projectSeconds: instanceStartSeconds + seconds
          },
          side,
          seconds
        )
    }
    if (s.fill) {
      const [x, y, z] = createAtmosphere({ sun: s.sky.sun }).sunDirection
      o.light('fill').position.set(-x, Math.abs(y), -z)
    }
    // Reflection owns a view buffer, never a physical contact namespace.
    const surface = floor?.id ?? 'surface'
    let cast: ReturnType<typeof mountCharacters> | undefined
    let sampleGrasps: ReturnType<ReturnType<typeof bindPlanarGraspSet>['prepare']> | undefined
    let drops: ReturnType<typeof prepareSupportedDrop>[] = []
    const propOwners = new WeakMap<DomainContact[], typeof drops>()
    const sources = () => [...(cast?.waveSources ?? []), ...drops.map((item) => item.waveSource)]
    let applyFrame: ((clock: DomainClock) => void) | null = null
    type GazeSample = NonNullable<ReturnType<NonNullable<typeof cast>['adoptedCharacter']>>['gaze']
    const result: {
      setFrame(clock: DomainClock): void
      gazeAt(id: string, clock: DomainClock): GazeSample
      impacts: readonly DomainContact[]
    } = {
      setFrame(clock) {
        if (!applyFrame) throw new Error('E_DOMAIN_NOT_READY: ' + o.instancePath)
        applyFrame(clock)
      },
      gazeAt(id, clock) {
        if (!applyFrame) throw new Error('E_DOMAIN_NOT_READY: ' + o.instancePath)
        return cast?.adoptedCharacter(id, localSecondsOf(createDomainClock(clock)))?.gaze
      },
      impacts: []
    }
    const finishScene = (prepared: DomainContact[]) => {
      let offset = 0
      const waveSources = sources().map((group) => {
        const contacts = prepared.slice(offset, offset + group.contacts.length)
        offset += group.contacts.length
        return { ...group, contacts }
      })
      if (offset !== prepared.length) throw new Error('E_DOMAIN_OUTPUT: contact count changed')
      const ledger = waterEventLedger()
      const enters: DomainContact[] = []
      for (const { contacts, source } of waveSources) {
        for (const event of contacts) {
          const { initial, duplicate } = ledger.admit(source, event)
          if (event.kind === 'enter' && !initial && !duplicate) enters.push(event)
        }
      }
      // The material occupies exactly the finite floor adopted by contact.
      // It and sound consume the same committed event, never a prediction.
      const wetGround = floor
        ? k.coverageSurface(
            {
              descriptor: {
                owner: { instancePath: o.instancePath, objectId: floor.id, resultName: 'wetness' },
                surfaceId: floor.id,
                space: 'world-xz',
                rect: { origin: [-floor.size[0] / 2, floor.level, -floor.size[1] / 2], size: floor.size },
                resolution: floor.wetness.resolution,
                validWindow: { fromSeconds: 0, toSeconds: secondsLimit }
              },
              rainRect: null,
              shelterRects: [],
              impacts: enters
                .filter(({ surfaceId }) => surfaceId === floor.id)
                .map((event) => ({
                  event,
                  radius: floor.wetness.radius,
                  lifetime: floor.wetness.lifetimeSeconds
                })),
              subsamples: 2,
              byteLimit: 8 * 1024 * 1024,
              maxSampleTests: 16 * 1024 * 1024
            },
            { dry: floor.wetness.dry, wet: floor.wetness.wet }
          )
        : null
      if (wetGround) {
        wetGround.mesh.name = 'contact-wetness:' + floor!.id
        scene.add(wetGround.mesh)
      }
      if (cast) scene.add(cast.root)
      // Consume only the endpoint proxies emitted by declared aquatic actions.
      const waterBodies = cast?.aquaticContacts ?? []
      const interactionGroup = waterBodies.length ? surface + 'Contacts' : undefined
      if (interactionGroup) o.entityGroup({ id: interactionGroup, entities: waterBodies })
      const spray = s.spray
        ? mountSpray(
            T,
            waveSources,
            s.spray.count,
            s.spray.radius,
            () => new T.MeshBasicMaterial({ color: color('text').multiplyScalar(1.55) })
          )
        : null
      if (spray) scene.add(spray.root)
      if (typeof o.onBeforePaintFromView !== 'function')
        throw Error('E_DOMAIN_CAMERA_COMMIT: missing locked view consumer')
      const environment = preparedScene.build({
        interactionGroup,
        clock: initialClock,
        waveSources: waveSources.length && water ? waveSources : undefined
      })
      const key = environment.lights.find(({ id }) => id === 'key')!.light
      key.shadow.mapSize.set(2048, 2048)
      key.shadow.normalBias = 0.018
      if (environment.root.userData.fog) scene.fog = environment.root.userData.fog
      scene.add(environment.root)
      if (s.cast?.gait) {
        if (!cast || !environment.terrain) throw Error('E_TERRAIN_GAIT: missing adopted terrain')
        const terrain = environment.terrain
        const boxRay = pieces?.landingRay(initialClock)
        const readTerrain = bindSceneObjectLifetime(terrain.mesh, environment.root, 'gait terrain')
        const checkGeometry = pinLandingGeometry(terrain.mesh, 'terrain', readTerrain, () => environment.root.visible)
        terrain.mesh.updateWorldMatrix(true, false)
        const terrainMatrix = terrain.mesh.matrixWorld.clone()
        const checkLifetime = () => {
          checkGeometry()
          terrain.mesh.updateWorldMatrix(true, false)
          if (!terrain.mesh.matrixWorld.equals(terrainMatrix))
            throw Error('E_TERRAIN_GAIT_SUPPORT: terrain changed outside its adopted world transform')
        }
        cast.bindGait((origin, maxDistance, seconds) => {
          const terrainHits = terrain
            .raySurface(origin, [0, -1, 0], maxDistance)
            .map((hit: SurfaceHit) => ({ hit, checkLifetime }))
          return [...terrainHits, ...(boxRay?.(origin, maxDistance, seconds) ?? [])].sort(({ hit: a }, { hit: b }) =>
            compareSurfaceHits(a, b)
          )
        })
      }
      o.onBeforePaintFromView(({ position }: { position: { x: number; y: number; z: number } }) =>
        environment.sky.mesh.position.set(position.x, position.y, position.z)
      )
      if (s.camera.fov !== undefined) {
        camera.fov = s.camera.fov
        camera.updateProjectionMatrix()
      }
      function setFrame(clock: DomainClock) {
        createDomainClock(clock)
        const frame = clock.localFrame
        if (
          clock.fps !== fps ||
          clock.validFrames !== durationFrames ||
          clock.instanceStartFrame !== initialClock.instanceStartFrame ||
          frame < 0 ||
          frame >= durationFrames
        )
          throw Error('E_SHOT_FRAME')
        diveConstraints?.verify()
        const seconds = localSecondsOf(clock)
        const adoptDrops = drops.map((item) => item.prepareSeconds(seconds))
        const adoptGrasps = sampleGrasps?.(clock)
        pieces?.setFrame(clock)
        cast?.setFrame(clock)
        adoptGrasps?.()
        for (const adoptDrop of adoptDrops) adoptDrop()
        spray?.atSeconds(seconds)
        environment.water?.setFrame(clock)
        wetGround?.at(seconds)
        const { position, lookAt, roll } = environment.camera.poseAt(frame)
        camera.position.set(...position)
        camera.lookAt(...lookAt)
        if (roll) camera.rotateZ((roll * Math.PI) / 180)
      }

      applyFrame = setFrame
      result.impacts = [...(cast?.impacts ?? []), ...drops.flatMap(({ waveSource }) => waveSource.contacts)]
      setFrame(initialClock)
      if (s.contactSound) stageContactSound!(s.contactSound.asset, s.contactSound.gain ?? 1, enters)
    }
    if (s.planarGrasps !== undefined && !Array.isArray(s.planarGrasps))
      throw Error('E_POSE_GRASP: expected a list of declared phases')
    if (s.cast || declaredDrops.length || s.planarGrasps?.length) {
      if (!o.domain || typeof o.domain.add !== 'function') throw new Error('E_DOMAIN_MOUNT: missing domain preparation')
      const castSpec = s.cast
      const characters = () => {
        if (!cast) throw Error('E_SCENE_BINDING_NOT_READY: ' + o.instancePath)
        return cast
      }
      for (const subject of characterSubjects(castSpec)) {
        const ref = { instancePath: o.instancePath, objectId: subject.id, resultName: 'screen' }
        o.domain.publish({
          ref,
          kind: 'screenProjection',
          space: 'screen',
          instanceStartSeconds: initialClock.instanceStartFrame / fps,
          window: {
            fromSeconds: 'fromSeconds' in subject ? instanceStartSeconds + subject.fromSeconds : instanceStartSeconds,
            toSeconds:
              'toSeconds' in subject
                ? instanceStartSeconds + subject.toSeconds
                : (initialClock.instanceStartFrame + durationFrames) / fps
          },
          dependencies: [],
          checkLifetime: () => {
            characters().adoptedEndpoint(subject.id)
          },
          sample: (seconds: number) => {
            const point = characters().adoptedPoint(subject.id, seconds)
            const view = readView?.()
            if (!view) throw new Error('E_DOMAIN_VIEW: missing host view for ' + o.instancePath)
            return projectScreenPoint(
              T,
              view,
              point,
              { width: o.rect?.w ?? o.composition.width, height: o.rect?.h ?? o.composition.height },
              { objectId: subject.id, resultName: 'screen', viewId: o.instancePath, seconds }
            )
          }
        })
      }
      const ownerKey = performanceSeed?.bindings?.find((binding) => binding.instancePath === o.instancePath)?.ownerKey
      const declaredGrasps = (s.planarGrasps ?? []).map((grasp): PlanarGrasp => {
        if (
          !grasp?.rig ||
          !Array.isArray(grasp.rig.joints) ||
          !grasp.support ||
          Object.keys(grasp.support).length !== 3
        )
          throw Error('E_POSE_GRASP: expected a declared rig, joint chain and an exact ResultRef')
        return { ...grasp, rig: { ...grasp.rig, joints: [...grasp.rig.joints] }, support: { ...grasp.support } }
      })
      const requested = [
        ...[
          ...(castSpec?.stances ?? []),
          ...declaredDrops.flatMap(({ support }) => (support === undefined ? [] : [{ support }])),
          ...declaredGrasps
        ].map(({ support }) => support),
        ...(castSpec?.stances ?? []).flatMap(({ gaze }) => {
          const ref = gazeReference(gaze)
          return ref ? [ref] : []
        }),
        ...gaitSupports(castSpec?.gait)
      ]
      const supportIdentity = { instancePath: o.instancePath, objectId: 'set-pieces', resultName: 'support-motion' }
      const window = {
        fromSeconds: instanceStartSeconds,
        toSeconds: (initialClock.instanceStartFrame + durationFrames) / fps
      }
      if (requested.length) {
        const anchorKeys = new Set(
          requested.map((ref) => JSON.stringify([ref?.instancePath, ref?.objectId, ref?.resultName]))
        )
        const dependencyGroups = s.pieces?.groups
          .filter(({ id }) => id && requested.some((ref) => ref?.objectId === id))
          .map(({ id, from, to, spin, parts }) => [
            id,
            from,
            to,
            spin,
            parts.flatMap((part) =>
              part.kind === 'box' && part.topAnchors ? [[part.at, part.size, part.repeat?.count, part.topAnchors]] : []
            )
          ])
        o.domain.add(
          {
            identity: supportIdentity,
            internal: true,
            inputVersion: JSON.stringify([fps, durationFrames, [...anchorKeys].sort(), dependencyGroups]),
            cache: { seed: null, units: 'm', stepSeconds: null, assets: [], solverVersion: 'set-piece-anchor-v1' },
            dependencies: [],
            control: [],
            window,
            execution: {
              level: 'L0',
              prepare() {
                const bound = new Map<string, ReturnType<typeof anchorFor>>()
                for (const ref of requested) {
                  const source = anchorFor(ref)
                  bound.set(JSON.stringify([ref.instancePath, ref.objectId, ref.resultName]), source)
                }
                return (ref: ResultRef) => {
                  const origin = bound.get(JSON.stringify([ref.instancePath, ref.objectId, ref.resultName]))
                  if (!origin) throw Error('E_PIECE_SUPPORT: undeclared dependency in prepared anchor set')
                  return origin
                }
              }
            }
          },
          () => {}
        )
      }
      const graspIdentity = { instancePath: o.instancePath, objectId: 'planar-grasps', resultName: 'joint-bindings' }
      if (declaredGrasps.length) {
        for (const grasp of declaredGrasps) {
          // The proof checks the entire affine target segment, not just frame samples.
          const group = s.pieces?.groups.find(({ id }) => id === grasp.support.objectId)
          if (!group || group.spin?.some((value) => value !== 0))
            throw Error('E_POSE_GRASP: phase requires a translating declared local anchor')
        }
        const bindings = bindPlanarGraspSet(T, scene, o.instancePath, secondsLimit, declaredGrasps)
        o.domain.add(
          {
            identity: graspIdentity,
            internal: true,
            inputVersion: JSON.stringify(bindings.signature),
            cache: { seed: null, units: 'm', stepSeconds: null, assets: [], solverVersion: 'planar-grasp-v2' },
            dependencies: [supportIdentity],
            control: declaredGrasps.map(({ id, fromSeconds, toSeconds }) => ({
              objectId: id,
              channel: 'pose',
              mode: 'hard',
              fromSeconds: instanceStartSeconds + fromSeconds,
              toSeconds: instanceStartSeconds + toSeconds
            })),
            window,
            execution: {
              level: 'L0',
              prepare: ([preparedSupports]: readonly unknown[]) => {
                if (typeof preparedSupports !== 'function') throw Error('E_POSE_GRASP: missing prepared target')
                return bindings.prepare((ref) => preparedSupports(ref))
              },
              release(prepared: typeof sampleGrasps) {
                prepared?.release()
              }
            }
          },
          (prepared: typeof sampleGrasps) => {
            sampleGrasps = prepared
          }
        )
      }
      o.domain.add(
        {
          identity: { instancePath: o.instancePath, objectId: 'cast', resultName: 'contacts' },
          inputVersion: JSON.stringify({
            castSpec,
            drops: s.drops === undefined ? undefined : declaredDrops,
            surface,
            seed,
            performanceSeed:
              performanceSeed && ownerKey !== undefined
                ? {
                    worldKey: performanceSeed.worldKey,
                    worldSeed: performanceSeed.worldSeed,
                    ownerKey
                  }
                : undefined,
            fps,
            durationFrames,
            contactPlane: plane && [plane.level, plane.size],
            diveKeepouts: diveConstraints?.members
          }),
          cache: { seed, units: 'm', stepSeconds: 1 / fps, assets: [], solverVersion: 'performance-contacts-v7' },
          dependencies: requested.length ? [supportIdentity, ...(declaredGrasps.length ? [graspIdentity] : [])] : [],
          control: [],
          window,
          execution: {
            level: 'L0',
            prepare: ([preparedSupports]: readonly unknown[]) => {
              diveConstraints?.verify()
              const readSupport = preparedSupports as typeof anchorFor | undefined
              if (requested.length && typeof readSupport !== 'function')
                throw Error('E_PIECE_SUPPORT: anchor producer did not prepare its dependency')
              if (castSpec)
                cast = mountCharacters(
                  castSpec,
                  {
                    instancePath: o.instancePath,
                    seed,
                    clock: initialClock,
                    ...(water && { water: { id: surface, level: water.level, size: water.size } })
                  },
                  readSupport,
                  diveConstraints?.members
                )
              const ids = new Set(cast?.contacts.map(({ id }) => id))
              const preparedDrops: typeof drops = []
              try {
                for (const drop of declaredDrops) {
                  if (
                    typeof drop.id !== 'string' ||
                    !drop.id ||
                    ids.has(drop.id) ||
                    !Number.isFinite(drop.fromSeconds) ||
                    drop.fromSeconds < 0 ||
                    drop.toSeconds > secondsLimit
                  )
                    throw Error('E_PROP_DECLARATION: duplicate prop or unsupported source interval')
                  ids.add(drop.id)
                  let support: RigidReader
                  let motionDrop: SupportedDrop = drop
                  if (drop.hold) {
                    const handAt = ({ actorId, hand }: HandOwner, from: number, to: number) => {
                      const binding = (hand === 'left' || hand === 'right') && cast?.propHand(actorId, hand)
                      if (!binding || from < binding.from || to > binding.to)
                        throw Error(
                          'E_PROP_HAND: ' + drop.id + ' / unsupported hand window for ' + actorId + '/' + hand
                        )
                      return binding.read
                    }
                    const stages = [
                      { actorId: drop.hold.actorId, hand: drop.hold.hand, seconds: drop.fromSeconds },
                      ...(drop.hold.transfers ?? [])
                    ]
                    let read: RigidReader | undefined
                    const owners = stages.map((stage, i) => {
                      const to = stages[i + 1]?.seconds ?? drop.releaseSeconds
                      if (!Number.isFinite(stage.seconds) || !(stage.seconds < to))
                        throw Error('E_PROP_HAND: transfers must be increasing within the hold window for ' + drop.id)
                      const incoming = handAt(stage, stage.seconds, to)
                      read = read
                        ? prepareHandoff(T, drop.id, stage.seconds, read, incoming)
                        : (seconds, side) =>
                            attachedRigidFrame(T, incoming(seconds, side), {
                              position: drop.offset,
                              quaternion: drop.orientation ?? [0, 0, 0, 1],
                              velocity: [0, 0, 0],
                              angularVelocity: [0, 0, 0]
                            })
                      return { id: stage.actorId + '/' + stage.hand, from: stage.seconds, to, read }
                    })
                    const sample = prepareOwnership(drop.id, owners)
                    support = (seconds, side) => sample(seconds, side).frame
                    motionDrop = { ...drop, offset: [0, 0, 0], orientation: [0, 0, 0, 1] }
                  } else support = readSupport!(drop.support)
                  const object = k.build(drop.model).root
                  object.name = 'supported-drop:' + drop.id
                  // Keep staged resources in the host's teardown path. A
                  // prepared value is still not visible until the whole mount.
                  object.visible = false
                  scene.add(object)
                  preparedDrops.push(
                    prepareSupportedDrop(T, motionDrop, object, scene, support, {
                      scope: o.instancePath,
                      surfaceId: surface,
                      level: plane!.level,
                      size: plane!.size
                    })
                  )
                }
              } catch (error) {
                for (const drop of preparedDrops) drop.retire()
                throw error
              }
              drops = preparedDrops
              const contacts = sources().flatMap((group) => group.contacts)
              propOwners.set(contacts, preparedDrops)
              return contacts
            },
            release(prepared: DomainContact[]) {
              const props = propOwners.get(prepared)
              if (!props) return
              propOwners.delete(prepared)
              for (const drop of props) drop.retire()
              if (drops === props) applyFrame = null
            }
          }
        },
        finishScene
      )
    } else finishScene([])
    return result
  }
  return { direct }
}
