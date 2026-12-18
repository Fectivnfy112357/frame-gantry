import { mountSpray } from './environment/spray-mesh.ts'
import { createDomainClock, localSecondsOf, type DomainClock } from '@framegantry/det'
import { createSetPieces, type SetPiecesSpec } from './set-pieces.ts'
import { platform, type Platform } from './platform.ts'
import { projectScreenPoint } from './camera/projection.ts'
import { bindSceneObjectLifetime, createSceneBindings } from './bindings.ts'
import { waterEventLedger } from './motion.ts'
import { prepareSupportedDrop, type SupportedDrop } from './motion/supported-drop.ts'
import { bindPlanarGrasp, type PlanarGrasp } from './character/planar-grasp.ts'
import type { DomainContact, ResultRef } from '@framegantry/schema'

import type { LightSpec, CameraSpec, SkySpec, WaterSpec } from './scene-doc.ts'
import type { HallSpec } from './architecture.ts'
import type { createPerformers, PerformanceSeedScope } from './character/index.ts'
import type { createDiveConstraintSources } from './character/dive-constraint-sources.ts'

type Cast = Parameters<ReturnType<typeof createPerformers>['performers']>[0]
interface Shot {
  camera: CameraSpec
  sky: SkySpec
  pieces?: SetPiecesSpec
  lights?: LightSpec[]
  samples?: number
  fill?: boolean
  hall?: HallSpec
  platforms?: Platform[]
  water?: WaterSpec
  cast?: Pick<Cast, 'spectators' | 'swimmers' | 'dives' | 'stances'>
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
export function createDirection(
  T: any,
  k: any,
  resolve?: (key: string) => unknown,
  readView?: () => any,
  performanceSeed?: PerformanceSeedScope,
  stageContactSound?: (asset: string, gain: number, events: readonly DomainContact[]) => void,
  captureDiveConstraints?: ReturnType<typeof createDiveConstraintSources>['capture']
) {
  function direct(o: any, s: Shot) {
    const { fps, frames: durationFrames, scene, camera } = o
    const floor = s.contactFloor
    if (s.water && floor) throw Error('E_PROP_CONTACT: choose exactly one finite water or wettable landing surface')
    const diveConstraints = s.cast?.dives?.length ? captureDiveConstraints?.(scene) : undefined
    const initialClock = createDomainClock(o.clock)
    const seed = s.cast || s.hall || s.platforms?.length ? o.instanceSeed : 0
    const color = (name: string) => {
      const token = 'color.' + name
      const hex = resolve?.(token)
      if (typeof hex !== 'string') throw Error('E_MODEL_TOKEN_MISSING: ' + token)
      return new T.Color(hex)
    }
    const finish = (kind: string, name: string, wear = 0) => k.surface({ kind, color: 'color.' + name, seed, wear })
    if (!s.water && (s.cast?.swimmers?.length || s.cast?.dives?.length || s.spray)) throw Error('E_PERFORMER_WATER')
    const plane = s.water ?? floor
    if (s.drops?.length && !plane)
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
    const pieces = s.pieces && createSetPieces(T, k, resolve).setPieces(s.pieces)
    if (pieces) scene.add(pieces.root)
    const instanceStartSeconds = initialClock.instanceStartFrame / fps
    const secondsLimit = durationFrames / fps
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
    if (s.fill) o.light('fill')
    if (s.hall) scene.add(k.hall({ ...s.hall, seed }))
    if (s.platforms?.length) {
      const frame = k.structure(),
        wood = finish('wood', 'warning', 0.26),
        metal = finish('metal', 'text')
      metal.metalness = 0.22
      metal.emissive.copy(metal.color).multiplyScalar(0.17)
      wood.roughness = 0.38
      wood.clearcoat = 0.42
      wood.clearcoatRoughness = 0.28
      wood.color.multiplyScalar(0.89)
      const boards = [
        wood,
        ...[0.56, 1.5, 0.82, 1.15].map((a) => {
          const m = wood.clone()
          m.color.multiplyScalar(a)
          return m
        })
      ]
      for (const deck of s.platforms) platform(frame, deck, boards, metal)
      scene.add(frame.build())
    }
    // Reflection owns a view buffer, never a physical contact namespace.
    const surface = floor?.id ?? 'surface'
    const skins = s.cast
      ? [0.72, 1, 1.18].map((a) => new T.MeshStandardMaterial({ color: color('success').multiplyScalar(a) }))
      : []
    let cast: ReturnType<ReturnType<typeof createPerformers>['performers']> | null = null
    let grasps: Array<ReturnType<ReturnType<typeof bindPlanarGrasp>['prepare']>> = []
    let drops: ReturnType<typeof prepareSupportedDrop>[] = []
    const sources = () => [...(cast?.waveSources ?? []), ...drops.map((item) => item.waveSource)]
    let applyFrame: ((clock: DomainClock) => void) | null = null
    const result: { setFrame(clock: DomainClock): void; impacts: readonly DomainContact[] } = {
      setFrame(clock) {
        if (!applyFrame) throw new Error('E_DOMAIN_NOT_READY: ' + o.instancePath)
        applyFrame(clock)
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
      // Only actors with a declared water action have a point proxy in this
      // shader. A support stance's latched sole is for pose/projection, not
      // a foam source (nor does a dry floor acquire a water entity group).
      const waterActors = new Set([...(s.cast?.swimmers ?? []), ...(s.cast?.dives ?? [])].map(({ id }) => id))
      const waterBodies = s.water ? (cast?.contacts ?? []).filter(({ id }) => waterActors.has(id)) : []
      const interactionGroup = waterBodies.length ? surface + 'Contacts' : undefined
      if (interactionGroup) o.entityGroup({ id: interactionGroup, entities: waterBodies })
      const spray = s.spray
        ? mountSpray(
            T,
            waveSources,
            fps,
            s.spray.count,
            s.spray.radius,
            () => new T.MeshBasicMaterial({ color: color('text').multiplyScalar(1.55) })
          )
        : null
      if (spray) scene.add(spray.root)
      const environment = k.buildScene(
        {
          terrain: null,
          water: s.water ?? null,
          camera: s.camera,
          sky: s.sky,
          entities: [],
          lights: [{ id: 'key', type: 'sun', shadow: true }, ...(s.lights ?? [])],
          timeline: { durationFrames }
        },
        {
          interactionGroup,
          clock: initialClock,
          waveSources: waveSources.length && s.water ? waveSources : undefined
        }
      )
      const key = environment.lights.find((l: { id: string }) => l.id === 'key').light
      const span = Math.max(
        14,
        ...(s.water?.size ?? []).map((n) => n * 0.55),
        (s.hall?.depth ?? 0) * 0.6,
        (s.hall?.span ?? 0) * 0.75
      )
      Object.assign(key.shadow.camera, { left: -span, right: span, top: span, bottom: -span })
      key.shadow.camera.updateProjectionMatrix()
      key.shadow.mapSize.set(2048, 2048)
      key.shadow.normalBias = 0.018
      if (environment.root.userData.fog) scene.fog = environment.root.userData.fog
      scene.add(environment.root)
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
        const solvedGrasps = grasps.map((grasp) => grasp.sample(clock))
        pieces?.setFrame(clock)
        cast?.setFrame(clock)
        for (const [index, grasp] of grasps.entries()) grasp.adopt(solvedGrasps[index]!)
        for (const item of drops) item.setSeconds(localSecondsOf(clock))
        spray?.setFrame(frame)
        environment.water?.setFrame(clock)
        wetGround?.at(localSecondsOf(clock))
        const { position, lookAt } = environment.camera.poseAt(frame)
        camera.position.set(...position)
        camera.lookAt(...lookAt)
        environment.sky.mesh.position.copy(camera.position)
      }

      applyFrame = setFrame
      result.impacts = [...(cast?.impacts ?? []), ...drops.flatMap(({ waveSource }) => waveSource.contacts)]
      setFrame(initialClock)
      if (s.contactSound) stageContactSound!(s.contactSound.asset, s.contactSound.gain ?? 1, enters)
    }
    if (s.planarGrasps !== undefined && !Array.isArray(s.planarGrasps))
      throw Error('E_POSE_GRASP: expected a list of declared phases')
    if (s.cast || s.drops?.length || s.planarGrasps?.length) {
      if (!o.domain || typeof o.domain.add !== 'function') throw new Error('E_DOMAIN_MOUNT: missing domain preparation')
      const castSpec = s.cast
      const targets = createSceneBindings<() => any>(o.instancePath)
      for (const subject of [...(castSpec?.swimmers ?? []), ...(castSpec?.dives ?? []), ...(castSpec?.stances ?? [])]) {
        targets.require(subject.id)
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
            targets.read(subject.id)()
          },
          sample: (seconds: number) => {
            const target = targets.read(subject.id)()
            scene.updateMatrixWorld(true)
            const view = readView?.()
            if (!view) throw new Error('E_DOMAIN_VIEW: missing host view for ' + o.instancePath)
            const point = target.getWorldPosition(new T.Vector3()).toArray()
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
      const requested = [...(castSpec?.stances ?? []), ...(s.drops ?? []), ...declaredGrasps].map(
        ({ support }) => support
      )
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
        const owned = new Set<object>()
        const fixedBaseInputs = new Set<object>()
        const names = new Set<string>()
        const bindings = declaredGrasps.map((grasp) => {
          if (!grasp || names.has(grasp.id)) throw Error('E_POSE_GRASP: duplicate or missing constraint owner')
          names.add(grasp.id)
          // The proof checks the entire affine target segment, not just
          // frame samples. A rotating target has a different swept path.
          const group = s.pieces?.groups.find(({ id }) => id === grasp.support?.objectId)
          if (!group || group.spin?.some((value) => value !== 0))
            throw Error('E_POSE_GRASP: phase requires a translating declared local anchor')
          const binding = bindPlanarGrasp(T, scene, o.instancePath, secondsLimit, grasp)
          if (binding.joints.some((joint) => owned.has(joint)))
            throw Error('E_POSE_GRASP: multiple writers for one joint')
          // All constraints sample before any writes. A seemingly separate
          // joint chain is not fixed if another solver moves a base ancestor.
          if (
            binding.fixedBaseInputs.some((input) => owned.has(input)) ||
            binding.joints.some((joint) => fixedBaseInputs.has(joint))
          )
            throw Error('E_POSE_GRASP: another constraint writes a fixed-base ancestor')
          for (const joint of binding.joints) owned.add(joint)
          for (const input of binding.fixedBaseInputs) fixedBaseInputs.add(input)
          return binding
        })
        o.domain.add(
          {
            identity: graspIdentity,
            internal: true,
            inputVersion: JSON.stringify(bindings.map(({ signature }) => signature)),
            cache: { seed: null, units: 'm', stepSeconds: null, assets: [], solverVersion: 'planar-grasp-v1' },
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
                return bindings.map((binding, i) => binding.prepare(preparedSupports(declaredGrasps[i]!.support)))
              }
            }
          },
          (prepared: typeof grasps) => {
            grasps = prepared
          }
        )
      }
      o.domain.add(
        {
          identity: { instancePath: o.instancePath, objectId: 'cast', resultName: 'contacts' },
          inputVersion: JSON.stringify({
            castSpec,
            drops: s.drops,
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
          cache: { seed, units: 'm', stepSeconds: 1 / fps, assets: [], solverVersion: 'performance-contacts-v6' },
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
                cast = k.performers(
                  {
                    ...castSpec,
                    instancePath: o.instancePath,
                    seed,
                    clock: initialClock,
                    surface,
                    level: s.water?.level ?? 0,
                    skin: skins[1],
                    skins,
                    hair: finish('cloth', 'muted'),
                    outfits: ['muted', 'danger', 'text', 'warning', 'muted'].map((name) => finish('cloth', name)),
                    trim: finish('cloth', 'text')
                  },
                  s.water?.size,
                  readSupport,
                  diveConstraints?.members
                )
              const ids = new Set(cast?.contacts.map(({ id }) => id))
              drops = (s.drops ?? []).map((drop) => {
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
                const support = readSupport!(drop.support)
                const object = k.build(drop.model).root
                object.name = 'supported-drop:' + drop.id
                // Keep staged resources in the host's teardown path. A
                // prepared value is still not visible until the whole mount.
                object.visible = false
                scene.add(object)
                return prepareSupportedDrop(T, drop, object, scene, support, {
                  scope: o.instancePath,
                  surfaceId: surface,
                  level: plane!.level,
                  size: plane!.size
                })
              })
              for (const contact of cast?.contacts ?? [])
                targets.declare(contact.id, bindSceneObjectLifetime(contact.object, cast!.root, contact.id))
              targets.seal()
              return sources().flatMap((group) => group.contacts)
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
