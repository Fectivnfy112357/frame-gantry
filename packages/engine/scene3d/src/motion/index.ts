import { createDomainClock, timeOf, type DomainClock } from '@framegantry/det'
import { VEHICLE_SOLVER_VERSION } from './vehicle-step.ts'
import type { VehicleSourceClock } from './vehicle-clock.ts'
import type { RootSample } from '@framegantry/schema'
import type { PerformanceSeedScope } from '../performers.ts'
import type { BuiltScene, NormalizedScene } from '../scene-doc.ts'
import { bindSceneObjectLifetime } from '../bindings.ts'
import { createVehicleSession } from './vehicle-session.ts'
import {
  bakeGame,
  bakeGameWindow,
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

function mountedVehicleWorld(built: BuiltScene) {
  const entities = built.entities
    .map((e): BakeEntityInput => ({
      id: e.id,
      position: e.object.position.toArray(),
      rotation: [e.object.rotation.x, e.object.rotation.y, e.object.rotation.z],
      motion: e.physics.motion,
      collider: e.physics.collider
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))
  const handles = new Map<string, () => boolean>()
  for (const entry of built.entities) {
    if (entry.id === built.gameSpec?.vehicle.entity || entry.physics.motion === 'dynamic' || !entry.physics.collider)
      continue
    const read = bindSceneObjectLifetime(entry.object, built.root, 'vehicle/constraint/' + entry.id)
    const { x, z } = entry.object.position
    const shape = JSON.stringify(entry.physics.collider)
    handles.set(entry.id, () => {
      const { position } = read()
      return position.x === x && position.z === z && JSON.stringify(entry.physics.collider) === shape
    })
  }
  function constraintRevision(id: string) {
    const live = handles.get(id)
    if (!live) return false
    try {
      return live()
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('E_SCENE_BINDING_STALE:')) throw error
      return false
    }
  }
  constraintRevision.validateDirectory = () => {
    for (const id of handles.keys()) {
      if (!constraintRevision(id)) throw Error('E_GAME_CONSTRAINT_MISSING: ' + id)
    }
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
              speedMs: speed,
              speedKmh: speed * 3.6,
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
    const { entities, constraintRevision } = mountedVehicleWorld(built)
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
      throw new Error('E_DOMAIN_MOTION_WINDOW: invalid vehicle capture range')
    const window = {
      fromSeconds: (instanceStartFrame + from) / fps,
      toSeconds: (instanceStartFrame + to) / fps
    }
    const layout = estimateTable(to - from, entities.length, !!spec.camera)
    const limit = spec.budget.maxTableFloats
    const terrain = built.terrain
    // The bytes identify elevations; XZ extent and grid shape affect sampling those elevations.
    const terrainVersion = terrain ? JSON.stringify([terrain.digest, terrain.size, terrain.segments]) : undefined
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
              throw new Error('E_DOMAIN_L2_CAPACITY: ' + o.instancePath + '/' + objectId + '/vehicle at prepare')
            const opts = {
              clock,
              spec,
              entities,
              constraintRevision,
              ...(terrain ? { heightAt: terrain.heightAt } : {}),
              ...(capture?.sourceClock ? { sourceClock: capture.sourceClock } : {})
            }
            const prepared = capture
              ? bakeGameWindow(opts, {
                  from,
                  to,
                  recoverPrefix: true,
                  ...(worldSourceKey ? { worldSourceKey } : {}),
                  ...(terrainVersion ? { terrainVersion } : {}),
                  ...(capture.checkpoints ? { checkpoints: capture.checkpoints.map(({ state }) => state) } : {})
                })
              : undefined
            const table = prepared?.table ?? bakeGame(opts)
            if (prepared && capture)
              capture.stage({ owner, state: prepared.checkpoint }, prepared.steps, prepared.contacts, prepared.adopted)
            return {
              frames: table.framesStored,
              bytes: table.bytesStored,
              read(index: number): VehicleFrame {
                const frame = index + from
                const pose = table.poseAt(frame).find((p) => p.id === objectId)!
                const q = new T.Quaternion().setFromEuler(new T.Euler(...pose.rotation, 'YXZ'))
                return {
                  root: {
                    objectId,
                    seconds: timeOf(frame, fps),
                    position: pose.position,
                    quaternion: q.toArray(),
                    worldVelocity: table.worldVelocityAt(frame)
                  },
                  camera: table.cameraAt(frame),
                  spin: table.wheelSpinAt(frame),
                  hud: table.hudAt(frame),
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
