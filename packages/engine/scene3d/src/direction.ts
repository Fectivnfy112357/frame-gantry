import { createDomainClock, type DomainClock } from '@framegantry/det'
import { createSetPieces, type SetPiecesSpec } from './set-pieces.ts'
import { platform, type Platform } from './platform.ts'
import { projectScreenPoint } from './camera/projection.ts'
import { bindSceneObjectLifetime, createSceneBindings } from './bindings.ts'

import type { LightSpec, CameraSpec, SkySpec, WaterSpec } from './scene-doc.ts'
import type { HallSpec } from './architecture.ts'
import type { createPerformers, PerformanceSeedScope } from './performers.ts'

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
  cast?: Pick<Cast, 'spectators' | 'swimmers' | 'dives'>
  spray?: { count: number; radius: number }
}
export function createDirection(
  T: any,
  k: any,
  resolve?: (key: string) => unknown,
  readView?: () => any,
  performanceSeed?: PerformanceSeedScope
) {
  function direct(o: any, s: Shot) {
    const { fps, frames: durationFrames, scene, camera } = o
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
    if (s.samples !== undefined) o.multisample(s.samples)
    const pieces = s.pieces && createSetPieces(T, k, resolve).setPieces(s.pieces)
    if (pieces) scene.add(pieces.root)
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
    const surface = s.water?.reflection?.id ?? 'surface'
    const skins = s.cast
      ? [0.72, 1, 1.18].map((a) => new T.MeshStandardMaterial({ color: color('success').multiplyScalar(a) }))
      : []
    let cast: ReturnType<ReturnType<typeof createPerformers>['performers']> | null = null
    let applyFrame: ((clock: DomainClock) => void) | null = null
    const result: { setFrame(clock: DomainClock): void; impacts: import('@framegantry/schema').DomainContact[] } = {
      setFrame(clock) {
        if (!applyFrame) throw new Error('E_DOMAIN_NOT_READY: ' + o.instancePath)
        applyFrame(clock)
      },
      impacts: []
    }
    const finishScene = (prepared: import('@framegantry/schema').DomainContact[]) => {
      let offset = 0
      const waveSources = (cast?.waveSources ?? []).map((group) => {
        const contacts = prepared.slice(offset, offset + group.contacts.length)
        offset += group.contacts.length
        return { ...group, contacts }
      })
      if (offset !== prepared.length) throw new Error('E_DOMAIN_OUTPUT: contact count changed')
      if (cast) scene.add(cast.root)
      const interactionGroup = cast?.contacts.length ? surface + 'Contacts' : undefined
      if (interactionGroup && cast) o.entityGroup({ id: interactionGroup, entities: cast.contacts })
      const spray =
        s.spray && cast?.impacts.length
          ? k.spray(
              waveSources,
              fps,
              s.spray.count,
              s.spray.radius,
              new T.MeshBasicMaterial({ color: color('text').multiplyScalar(1.55) })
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
          waveSources: cast && s.water ? waveSources : undefined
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
        pieces?.setFrame(clock)
        cast?.setFrame(clock)
        spray?.setFrame(frame)
        environment.water?.setFrame(clock)
        const { position, lookAt } = environment.camera.poseAt(frame)
        camera.position.set(...position)
        camera.lookAt(...lookAt)
        environment.sky.mesh.position.copy(camera.position)
      }

      applyFrame = setFrame
      result.impacts = cast?.impacts ?? []
      setFrame(initialClock)
    }
    if (s.cast) {
      if (!o.domain || typeof o.domain.add !== 'function') throw new Error('E_DOMAIN_MOUNT: missing domain preparation')
      const castSpec = s.cast
      const targets = createSceneBindings<() => any>(o.instancePath)
      for (const subject of [...(castSpec.swimmers ?? []), ...(castSpec.dives ?? [])]) {
        targets.require(subject.id)
        const ref = { instancePath: o.instancePath, objectId: subject.id, resultName: 'screen' }
        o.domain.publish({
          ref,
          kind: 'screenProjection',
          space: 'screen',
          instanceStartSeconds: initialClock.instanceStartFrame / fps,
          window: {
            fromSeconds: initialClock.instanceStartFrame / fps,
            toSeconds: (initialClock.instanceStartFrame + durationFrames) / fps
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
      o.domain.add(
        {
          identity: { instancePath: o.instancePath, objectId: 'cast', resultName: 'contacts' },
          inputVersion: JSON.stringify({
            castSpec,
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
            level: s.water?.level ?? 0,
            waterSize: s.water?.size
          }),
          cache: { seed, units: 'm', stepSeconds: 1 / fps, assets: [], solverVersion: 'performers-v3' },
          dependencies: [],
          control: [],
          window: {
            fromSeconds: initialClock.instanceStartFrame / fps,
            toSeconds: (initialClock.instanceStartFrame + durationFrames) / fps
          },
          execution: {
            level: 'L0',
            prepare: () => {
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
                s.water?.size
              )
              for (const contact of cast!.contacts)
                targets.declare(contact.id, bindSceneObjectLifetime(contact.object, cast!.root, contact.id))
              targets.seal()
              return cast!.waveSources.flatMap((group) => group.contacts)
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
