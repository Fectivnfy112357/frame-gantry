import { createDomainClock, timeOf } from '@framegantry/det'
import type { RootSample } from '@framegantry/schema'
import type { BuiltScene, NormalizedScene } from '../scene-doc.ts'
import { bakeGame, estimateTable, type BakeEntityInput, type BakedCamera, type HudValues } from '../game-doc.ts'

interface VehicleFrame {
  root: RootSample
  camera: BakedCamera
  spin: number
  hud: HudValues
  digest: string
  bytes: number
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
    bind: (T: any) =>
      function (o: any, built: BuiltScene, consume: (frame: VehicleFrame) => void) {
        const spec = built.gameSpec
        if (!spec) throw new Error('E_DOMAIN_MOTION_GAME: scene requires game')
        const clock = createDomainClock(o.clock)
        const { fps, validFrames, instanceStartFrame } = clock
        const objectId = spec.vehicle.entity
        const entities: BakeEntityInput[] = built.entities.map((e) => ({
          id: e.id,
          position: e.object.position.toArray(),
          rotation: [e.object.rotation.x, e.object.rotation.y, e.object.rotation.z],
          motion: e.physics.motion,
          collider: e.physics.collider
        }))
        const window = { fromSeconds: instanceStartFrame / fps, toSeconds: (instanceStartFrame + validFrames) / fps }
        const layout = estimateTable(validFrames, entities.length, !!spec.camera)
        const limit = spec.budget.maxTableFloats
        const terrain = built.terrain
        o.domain.add(
          {
            identity: { instancePath: o.instancePath, objectId, resultName: 'vehicle' },
            inputVersion: JSON.stringify([spec, entities, validFrames]),
            cache: {
              seed: null,
              units: 'm',
              stepSeconds: timeOf(1, fps),
              // The bytes identify elevations; XZ extent and grid shape also
              // affect sampling those elevations at the same world point.
              assets: terrain
                ? [{ id: 'terrain', digest: JSON.stringify([terrain.digest, terrain.size, terrain.segments]) }]
                : [],
              solverVersion: 'vehicle-v1'
            },
            control: [{ objectId, channel: 'root', mode: 'hard', ...window }],
            dependencies: [],
            window,
            execution: {
              level: 'L2',
              fps,
              budgetMs: null,
              maxTableBytes: layout.bytes,
              maxBytesPerFrame: layout.bytes / validFrames,
              bake() {
                // 显式整帧表不允许关键帧降采样。限制以浮点数计，切镜字节另计入实际存储。
                if (limit !== undefined && layout.floats > limit)
                  throw new Error('E_DOMAIN_L2_CAPACITY: ' + o.instancePath + '/' + objectId + '/vehicle at prepare')
                const table = bakeGame({ clock, spec, entities, ...(terrain ? { heightAt: terrain.heightAt } : {}) })
                return {
                  frames: table.framesStored,
                  bytes: table.bytesStored,
                  read(frame: number): VehicleFrame {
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
}
