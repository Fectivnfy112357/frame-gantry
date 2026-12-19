import { createDomainClock, timeOf, type DomainClock } from '@framegantry/det'
import { encodeCheckpointJson } from '@framegantry/authoring/internal'
import { VEHICLE_SOLVER_VERSION } from './vehicle-step.ts'
import type { VehicleSourceClock } from './vehicle-clock.ts'
import type { RootSample } from '@framegantry/schema'
import type { PerformanceSeedScope } from '../character/index.ts'
import type { BuiltScene, NormalizedScene } from '../scene-doc.ts'
import { createVehicleSession } from './vehicle-session.ts'
import {
  prepareGame,
  type bakeGameWindow,
  estimateTable,
  type BakeEntityInput,
  type BakedCamera,
  type HudValues,
  type VehicleCommittedContact
} from '../game-doc.ts'

interface VehicleFrame {
  root: RootSample
  camera: BakedCamera
  spin: number
  hud: HudValues
  digest: string
  bytes: number
}
export interface VehicleCaptureCheckpoint {
  owner: { instancePath: string; objectId: string }
  state: ReturnType<typeof bakeGameWindow>['checkpoint']
}

interface VehicleCapturePreparation {
  // The renderer supplies a local source range for each owned instance.
  from: number
  to: number
  checkpoints?: readonly VehicleCaptureCheckpoint[]
  sourceClock?: VehicleSourceClock
  // Stage in memory. Only the caller, after all host preparation succeeds, can publish this record.
  stage: (
    checkpoint: VehicleCaptureCheckpoint,
    steps: number,
    contacts: readonly VehicleCommittedContact[],
    adopted: ReturnType<typeof bakeGameWindow>['adopted']
  ) => void
}

// The built scene owns its declared static collision directory. The
// user-facing edit path builds a new scene; drawing may not change these
// physical inputs behind the already prepared broad phase.
const mountedWorlds = new WeakMap<BuiltScene, ReturnType<typeof bindMountedWorld>>()
function mountedVehicleWorld(built: BuiltScene) {
  const existing = mountedWorlds.get(built)
  if (existing) return existing
  const world = bindMountedWorld(built)
  mountedWorlds.set(built, world)
  return world
}
function bindMountedWorld(built: BuiltScene) {
  const entities = built.entities
    .map((e): BakeEntityInput => ({
      id: e.id,
      position: e.object.position.toArray(),
      rotation: [e.object.rotation.x, e.object.rotation.y, e.object.rotation.z],
      motion: e.physics.motion,
      collider: structuredClone(e.physics.collider)
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))
  const entries = built.entities.filter(
    ({ id, physics }) => id !== built.gameSpec?.vehicle.entity && physics.motion !== 'dynamic' && physics.collider
  )
  let retired: string | undefined
  const restore: Array<() => void> = []
  function retire(id: string) {
    if (retired !== undefined) return
    retired = id
  }
  function refuseWrite(id: string, label: string): never {
    retire(id)
    throw Error('E_GAME_CONSTRAINT_STATIC: ' + id + ': ' + label + ' is immutable; rebuild the scene')
  }
  function own<T extends object>(value: T, id: string, label: string): T {
    // The owner is a copy, not the caller's object or a Three prototype.
    // Mutating, replacing or splicing a vector/size never changes that copy.
    Object.freeze(value)
    return new Proxy(value, {
      set(target, key, next: unknown) {
        if (Object.is(next, Reflect.get(target, key))) return true
        return refuseWrite(id, label)
      },
      defineProperty: () => refuseWrite(id, label),
      deleteProperty: () => refuseWrite(id, label),
      setPrototypeOf: () => refuseWrite(id, label)
    })
  }
  function installValue(target: object, key: PropertyKey, id: string, label: string, value: unknown) {
    const original = Object.getOwnPropertyDescriptor(target, key)
    if (!original || !original.configurable || !('value' in original))
      throw Error('E_GAME_CONSTRAINT_OWNER: cannot protect ' + id + '/' + String(key))
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: original.enumerable,
      get: () => value,
      set(next: unknown) {
        if (Object.is(next, value)) return
        refuseWrite(id, label)
      }
    })
    restore.push(() => Object.defineProperty(target, key, original))
  }
  const ids = new Set(entries.map(({ id }) => id))
  function release() {
    retire(entries[0]?.id ?? '<world>')
    while (restore.length) restore.pop()!()
  }
  try {
    for (const entry of entries) {
      const { id, object } = entry
      if (object.parent !== built.root) throw Error('E_GAME_CONSTRAINT_OWNER: ' + id)
      installValue(entry, 'object', id, 'mounted static owner', object)
      installValue(object, 'position', id, 'mounted position', own(object.position.clone(), id, 'mounted position'))
      const { motion, collider } = entry.physics
      const shape = structuredClone(collider)
      if (shape.shape === 'box') shape.size = own(shape.size, id, 'mounted collider size')
      const physical = own(
        { motion, collider: own(shape, id, 'mounted collider') },
        id,
        'mounted collision declaration'
      )
      installValue(entry, 'physics', id, 'mounted collision declaration', physical)
      const removed = () => retire(id)
      object.addEventListener('removed', removed)
      restore.push(() => object.removeEventListener('removed', removed))
    }
    built.root.addEventListener('removed', release)
    restore.push(() => built.root.removeEventListener('removed', release))
  } catch (error) {
    release()
    throw error
  }
  const constraintRevision = (id: string) => retired === undefined && ids.has(id)
  constraintRevision.validateDirectory = () => {
    if (retired !== undefined) throw Error('E_GAME_CONSTRAINT_MISSING: ' + retired)
  }
  return { entities, constraintRevision }
}

/** Existing local preview creates an isolated run; ordinary capture still uses the L2 path. */
export function bindLiveVehicle(T: any) {
  return (built: BuiltScene, clock: DomainClock, consume: (frame: VehicleFrame) => void) => {
    const spec = built.gameSpec
    if (!spec) throw Error('E_GAME_SESSION: scene requires game')
    const validated = createDomainClock(clock)
    const { entities, constraintRevision } = mountedVehicleWorld(built)
    const terrain = built.terrain
    return () => {
      const run = createVehicleSession({
        spec,
        entities,
        constraintRevision,
        clock: validated,
        ...(terrain ? { heightAt: terrain.heightAt } : {})
      })
      return {
        adopt: run.adopt,
        receipt: run.receipt,
        present(frame: number) {
          const { motion, rotation } = run.read(frame)
          const { x, y, z, heading, speed, lateral, vy, wheelSpin, nitro, steerNow } = motion
          const q = new T.Quaternion().setFromEuler(new T.Euler(...rotation, 'YXZ'))
          consume({
            root: {
              objectId: spec.vehicle.entity,
              seconds: timeOf(frame, validated.fps),
              position: [x, y, z],
              quaternion: q.toArray(),
              worldVelocity: [
                Math.sin(heading) * speed + Math.cos(heading) * lateral,
                vy,
                Math.cos(heading) * speed - Math.sin(heading) * lateral
              ]
            },
            camera: { kind: 'scene' },
            spin: wheelSpin,
            hud: {
              frame,
              speedMs: Math.abs(speed),
              speedKmh: Math.abs(speed) * 3.6,
              nitro,
              progress: frame / Math.max(1, validated.validFrames - 1),
              steering: steerNow
            },
            digest: 'live-source',
            bytes: 0
          })
        }
      }
    }
  }
}

/** Private host hook; component inputs cannot select or publish a checkpoint. */
export function bindVehicleMotion(
  T: any,
  captureFor?: (instancePath: string, objectId: string) => VehicleCapturePreparation | undefined,
  authoredWorld?: Pick<PerformanceSeedScope, 'worldKey' | 'bindings'>
) {
  const authoredOwners = new Map(authoredWorld?.bindings?.map(({ instancePath, ownerKey }) => [instancePath, ownerKey]))
  return function (o: any, built: BuiltScene, consume: (frame: VehicleFrame) => void) {
    const spec = built.gameSpec
    if (!spec) throw new Error('E_DOMAIN_MOTION_GAME: scene requires game')
    const clock = createDomainClock(o.clock)
    const { fps, validFrames, instanceStartFrame } = clock
    const objectId = spec.vehicle.entity
    const owner = { instancePath: o.instancePath as string, objectId }
    const ownerKey = authoredOwners.get(owner.instancePath)
    const worldSourceKey =
      authoredWorld?.worldKey && ownerKey ? ([authoredWorld.worldKey, ownerKey, objectId] as const) : undefined
    const capture = captureFor?.(owner.instancePath, owner.objectId)
    if (
      capture?.checkpoints?.some(
        ({ owner: source }) => source.instancePath !== owner.instancePath || source.objectId !== owner.objectId
      )
    )
      throw new Error('E_DOMAIN_MOTION_CHECKPOINT_OWNER: wrong vehicle instance or object')
    const from = capture?.from ?? 0
    const to = capture?.to ?? validFrames
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > validFrames)
      throw new Error(
        `E_DOMAIN_MOTION_WINDOW: ${owner.instancePath}/${objectId}/vehicle requested [${from},${to}) within [0,${validFrames})`
      )
    const window = {
      fromSeconds: (instanceStartFrame + from) / fps,
      toSeconds: (instanceStartFrame + to) / fps
    }
    const layout = estimateTable(to - from, built.entities.length, spec.camera?.mode === 'chase')
    const limit = spec.budget.maxTableFloats
    const terrain = built.terrain
    // The bytes identify elevations; XZ extent and grid shape affect sampling those elevations.
    const terrainVersion = terrain ? JSON.stringify([terrain.digest, terrain.size, terrain.segments]) : undefined
    if (typeof o.domain?.add !== 'function') throw new Error('E_DOMAIN_MOTION_GAME: scene requires domain preparation')
    const { entities, constraintRevision } = mountedVehicleWorld(built)
    o.domain.add(
      {
        identity: { instancePath: o.instancePath, objectId, resultName: 'vehicle' },
        inputVersion: JSON.stringify(
          [
            spec,
            entities,
            validFrames,
            ...(capture ? [worldSourceKey ?? null, capture.checkpoints ?? null, capture.sourceClock ?? null] : [])
          ],
          (_field, value: unknown) => (Object.is(value, -0) ? { negativeZero: true } : value)
        ),
        cache: {
          seed: null,
          units: 'm',
          stepSeconds: timeOf(1, capture?.sourceClock?.physicsFps ?? fps),
          assets: terrainVersion ? [{ id: 'terrain', digest: terrainVersion }] : [],
          solverVersion: VEHICLE_SOLVER_VERSION
        },
        control: [{ objectId, channel: 'root', mode: 'hard', ...window }],
        dependencies: [],
        window,
        execution: {
          level: 'L2',
          fps,
          budgetMs: null,
          maxTableBytes: layout.bytes,
          maxBytesPerFrame: layout.bytes / (to - from),
          bake() {
            // 显式整帧表不允许关键帧降采样。限制以浮点数计，切镜字节另计入实际存储。
            if (limit !== undefined && layout.floats > limit)
              throw new Error(
                `E_DOMAIN_L2_CAPACITY: ${owner.instancePath}/${objectId}/vehicle at prepare [${from},${to}): ${layout.floats} floats exceed ${limit}`
              )
            const checkpointStarted = capture ? performance.now() : 0
            const checkpointStates = capture?.checkpoints?.map(({ state }) => state)
            const checkpointBytes = checkpointStates?.length
              ? new TextEncoder().encode(encodeCheckpointJson(checkpointStates)).byteLength
              : 0
            const opts = {
              clock,
              spec,
              entities,
              constraintRevision,
              ...(terrain ? { heightAt: terrain.heightAt } : {}),
              ...(capture?.sourceClock ? { sourceClock: capture.sourceClock } : {})
            }
            const prepared = capture
              ? prepareGame(opts, {
                  from,
                  to,
                  recoverPrefix: true,
                  ...(worldSourceKey ? { worldSourceKey } : {}),
                  ...(terrainVersion ? { terrainVersion } : {}),
                  ...(checkpointStates ? { checkpoints: checkpointStates } : {})
                })
              : prepareGame(opts)
            const { table } = prepared
            const checkpoint = capture
              ? { checkpointBytes, replaySteps: prepared.steps, elapsedMs: performance.now() - checkpointStarted }
              : undefined
            if (capture && prepared.checkpoint)
              capture.stage({ owner, state: prepared.checkpoint }, prepared.steps, prepared.contacts, prepared.adopted)
            return {
              frames: table.framesStored,
              bytes: table.bytesStored,
              ...(checkpoint ? { checkpoint } : {}),
              read(index: number): VehicleFrame {
                const frame = index + from
                const { pose, velocity, camera, spin, hud } = prepared.readVehicleFrame(frame)
                const q = new T.Quaternion().setFromEuler(new T.Euler(...pose.rotation, 'YXZ'))
                return {
                  root: {
                    objectId,
                    seconds: timeOf(frame, fps),
                    position: pose.position,
                    quaternion: q.toArray(),
                    worldVelocity: velocity
                  },
                  camera,
                  spin,
                  hud,
                  digest: table.digest,
                  bytes: table.bytesStored
                }
              }
            }
          }
        }
      },
      consume
    )
  }
}

export const motionOperations = {
  vehicle: {
    component: 'shot.game-race',
    field: 'game',
    acceptsScene: (scene: NormalizedScene) => scene.game !== null,
    result: 'RootSample, camera, HUD, wheel spin',
    constraints:
      'game.vehicle.entity must be dynamic, world m and m/s, integer frames only, maxTableFloats bounds all float channels',
    phase: 'mount → sample',
    resources: ['requiresThree'],
    level: 'L2',
    bind: bindVehicleMotion
  }
}
