import { type DomainClock, createDomainClock } from '@framegantry/det'
import type { DomainContact, ResultRef, ScreenProjection, SurfaceHit } from '@framegantry/schema'
import { bindSceneObjectLifetime } from '../bindings.ts'
import { projectScreenPoint } from '../camera/projection.ts'
import { compareSurfaceHits } from '../geometry/surface-selection.ts'
import type { BuiltScene, WaterSpec } from '../scene-doc.ts'
import type { RigidReader } from './interaction.ts'

type ReadSupport = (ref: ResultRef) => RigidReader
type PreparedContacts = {
  contacts: DomainContact[]
  retire(): void
}
type ContactNode = {
  identity: ResultRef
  inputVersion: string
  cache: {
    seed: number
    units: 'm'
    stepSeconds: number
    assets: []
    solverVersion: string
  }
  dependencies: ResultRef[]
  control: []
  window: { fromSeconds: number; toSeconds: number }
  execution: {
    level: 'L0'
    prepare(dependencies: readonly unknown[]): DomainContact[]
    release(value: DomainContact[]): void
  }
}
import type { createDiveConstraintSources } from './dive-constraint-sources.ts'
import { gazeReference } from './gaze.ts'
import { gaitSupports, validateTerrainGait } from './terrain-gait.ts'
import { pinLandingGeometry, type LandingRay } from './landing-surface.ts'
import { characterSubjects, type bindShotCharacters, type CharacterIntent, type PerformanceSeedScope } from './index.ts'

type Viewport = { width: number; height: number }
type Scene = InstanceType<(typeof import('three'))['Scene']>
type PerformanceMount = {
  fps: number
  frames: number
  instancePath: string
  instanceSeed: number
  clock: DomainClock
  scene: Scene
  composition: Viewport
  rect?: { w: number; h: number } | null
  entityGroup?(group: { id: string; entities: readonly object[] }): void
  domain?: {
    add?(node: ContactNode, adopt: (value: DomainContact[]) => void): void
    publish(projection: {
      ref: ResultRef
      kind: 'screenProjection'
      space: 'screen'
      instanceStartSeconds: number
      window: { fromSeconds: number; toSeconds: number }
      dependencies: readonly ResultRef[]
      checkLifetime(): void
      sample(seconds: number): ScreenProjection
    }): void
  }
}

/** The character mount owns the roster, its typed dependencies and pose reads.
 * Other domains borrow adopted results. They neither interpret actor intent nor pose a rig. */
export function bindShotPerformance(
  T: typeof import('three'),
  mountCharacters: ReturnType<typeof bindShotCharacters>,
  readView: (() => any) | undefined,
  performanceSeed: PerformanceSeedScope | undefined,
  captureDiveConstraints: ReturnType<typeof createDiveConstraintSources>['capture'] | undefined
) {
  return (o: PerformanceMount, intent: CharacterIntent | undefined) => {
    const { fps, frames: durationFrames, scene } = o
    if (intent?.gait !== undefined) validateTerrainGait(intent.gait, durationFrames / fps)
    const initialClock = createDomainClock(o.clock)
    const instanceStartSeconds = initialClock.instanceStartFrame / fps
    // Capture after scene intent validation, before any staging creates a new scene object.
    let diveConstraints: ReturnType<NonNullable<typeof captureDiveConstraints>> | undefined
    let adopted: ReturnType<typeof mountCharacters> | undefined
    const ownerKey = performanceSeed?.bindings?.find((binding) => binding.instancePath === o.instancePath)?.ownerKey
    function publishProjections() {
      const requirePrepared = () => {
        if (!adopted) throw Error('E_SCENE_BINDING_NOT_READY: ' + o.instancePath)
        return adopted
      }
      const subjects = characterSubjects(intent)
      if (!subjects.length) return
      const domain = o.domain
      if (!domain || typeof domain.publish !== 'function')
        throw Error('E_DOMAIN_MOUNT: missing screen projection producer')
      for (const subject of subjects) {
        const ref = { instancePath: o.instancePath, objectId: subject.id, resultName: 'screen' }
        domain.publish({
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
            requirePrepared().adoptedEndpoint(subject.id)
          },
          sample: (seconds: number) => {
            const point = requirePrepared().adoptedPoint(subject.id, seconds)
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
    }
    return {
      terrain: intent?.gait?.terrain ?? null,
      landingGroups: intent?.gait?.landingGroups,
      exists: intent !== undefined,
      resolveBeforeMount() {
        if (intent?.dives?.length) diveConstraints = captureDiveConstraints?.(scene)
        return [
          ...(intent?.stances ?? []).map(({ support }) => support),
          ...(intent?.stances ?? []).flatMap(({ gaze }) => {
            const ref = gazeReference(gaze)
            return ref ? [ref] : []
          }),
          ...gaitSupports(intent?.gait)
        ]
      },
      registerContacts(input: {
        water: WaterSpec | null
        surface: string
        plane: { level: number; size: readonly number[] } | null | undefined
        support?: ResultRef
        grasp?: ResultRef
        motionIntent: unknown
        prepareMotion(
          readSupport: ReadSupport | undefined,
          characterIds: Set<string>,
          hand: (
            id: string,
            side: 'left' | 'right'
          ) => ReturnType<ReturnType<typeof mountCharacters>['propHand']> | undefined
        ): PreparedContacts
        adopt(value: DomainContact[]): void
      }) {
        const { water, surface, plane, support, grasp } = input
        const domain = o.domain
        if (!domain || typeof domain.add !== 'function') throw Error('E_DOMAIN_MOUNT: missing domain preparation')
        publishProjections()
        const ownership = new WeakMap<DomainContact[], { character: typeof adopted; motion: PreparedContacts }>()
        domain.add(
          {
            identity: { instancePath: o.instancePath, objectId: 'cast', resultName: 'contacts' },
            inputVersion: JSON.stringify({
              castSpec: intent,
              seed: intent ? o.instanceSeed : 0,
              performanceSeed:
                performanceSeed && ownerKey !== undefined
                  ? { worldKey: performanceSeed.worldKey, worldSeed: performanceSeed.worldSeed, ownerKey }
                  : undefined,
              diveKeepouts: diveConstraints?.members,
              motion: input.motionIntent,
              surface,
              fps,
              durationFrames,
              contactPlane: plane && [plane.level, plane.size]
            }),
            cache: {
              seed: intent ? o.instanceSeed : 0,
              units: 'm',
              stepSeconds: 1 / fps,
              assets: [],
              solverVersion: 'performance-contacts-v8'
            },
            dependencies: [...(support ? [support] : []), ...(grasp ? [grasp] : [])],
            control: [],
            window: {
              fromSeconds: instanceStartSeconds,
              toSeconds: (initialClock.instanceStartFrame + durationFrames) / fps
            },
            execution: {
              level: 'L0',
              prepare(dependencies) {
                const reader = dependencies[0] as ReadSupport | undefined
                if (support && typeof reader !== 'function')
                  throw Error('E_PIECE_SUPPORT: anchor producer did not prepare its dependency')
                diveConstraints?.verify()
                const next = intent
                  ? mountCharacters(
                      intent,
                      {
                        instancePath: o.instancePath,
                        seed: o.instanceSeed,
                        clock: initialClock,
                        ...(water && { water: { id: surface, level: water.level, size: water.size } })
                      },
                      reader,
                      diveConstraints?.members
                    )
                  : undefined
                const prepared = input.prepareMotion(reader, new Set(next?.contacts.map(({ id }) => id)), (id, side) =>
                  next?.propHand(id, side)
                )
                const contacts = [
                  ...(next?.waveSources.flatMap(({ contacts }) => contacts) ?? []),
                  ...prepared.contacts
                ]
                ownership.set(contacts, { character: next, motion: prepared })
                return contacts
              },
              release(contacts) {
                const prepared = ownership.get(contacts)
                if (!prepared) return
                ownership.delete(contacts)
                if (adopted === prepared.character) adopted = undefined
                prepared.motion.retire()
              }
            }
          },
          (contacts) => {
            const prepared = ownership.get(contacts)
            if (!prepared) throw Error('E_DOMAIN_OUTPUT: missing adopted performance for ' + o.instancePath)
            adopted = prepared.character
            input.adopt(contacts)
          }
        )
      },
      mount(surface: string) {
        if (!adopted) return undefined
        scene.add(adopted.root)
        const entities = adopted.aquaticContacts
        if (!entities.length) return undefined
        const id = surface + 'Contacts'
        if (typeof o.entityGroup !== 'function') throw Error('E_DOMAIN_MOUNT: missing entity group consumer')
        o.entityGroup({ id, entities })
        return id
      },
      bindTerrain(environment: BuiltScene, readPieceRay: () => LandingRay | undefined) {
        if (intent?.gait) {
          if (!adopted || !environment.terrain) throw Error('E_TERRAIN_GAIT: missing adopted terrain')
          const terrain = environment.terrain
          const boxRay = readPieceRay()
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
          adopted.bindGait((origin, maxDistance, seconds) => {
            const terrainHits = terrain
              .raySurface(origin, [0, -1, 0], maxDistance)
              .map((hit: SurfaceHit) => ({ hit, checkLifetime }))
            return [...terrainHits, ...(boxRay?.(origin, maxDistance, seconds) ?? [])].sort(({ hit: a }, { hit: b }) =>
              compareSurfaceHits(a, b)
            )
          })
        }
      },
      prepareFrame(clock: DomainClock) {
        diveConstraints?.verify()
        return () => adopted?.setFrame(clock)
      },
      gazeAt(id: string, clock: DomainClock) {
        const source = createDomainClock(clock)
        return adopted?.adoptedCharacter(id, source.projectSeconds - instanceStartSeconds)?.gaze
      },
      impacts: () => adopted?.impacts ?? [],
      waveSources: () => adopted?.waveSources ?? []
    }
  }
}
