import type { BuiltScene, CameraSpec, NormalizedScene } from '../scene-doc.ts'
import { createDomainClock } from '@framegantry/det'

const supportsPath = (camera: NormalizedScene['camera']): camera is Extract<CameraSpec, { type: 'path' }> =>
  camera.type === 'path'

export const cameraOperations = {
  path: {
    component: 'shot.scene-gorge',
    field: 'camera',
    acceptsScene: (scene: NormalizedScene) => supportsPath(scene.camera),
    result: 'position, lookAt (world m)',
    constraints: 'camera.type=path, local frame including subframes, clamped to the instance timeline',
    phase: 'mount → sample',
    resources: ['requiresThree'],
    level: 'L1',
    bind: () =>
      function (
        o: any,
        built: Pick<BuiltScene, 'camera' | 'durationFrames' | 'terrain'>,
        consume: (pose: ReturnType<BuiltScene['camera']['poseAt']>) => void
      ) {
        const { fps, instanceStartFrame, validFrames } = createDomainClock(o.clock)
        const window = { fromSeconds: instanceStartFrame / fps, toSeconds: (instanceStartFrame + validFrames) / fps }
        if (!supportsPath(built.camera.spec)) throw new Error('E_DOMAIN_CAMERA_PATH: expected path camera')
        const sample = built.camera.poseAt
        const railTerrain = 'rail' in built.camera.spec ? built.terrain?.digest : undefined
        o.domain.add(
          {
            identity: { instancePath: o.instancePath, objectId: 'camera', resultName: 'path' },
            inputVersion: JSON.stringify([
              built.camera.spec,
              built.durationFrames,
              fps,
              window,
              ...(railTerrain ? [railTerrain] : [])
            ]),
            cache: {
              seed: null,
              units: 'm',
              stepSeconds: null,
              assets: [
                { id: 'assets/scene.json#camera', digest: JSON.stringify(built.camera.spec) },
                ...(railTerrain ? [{ id: 'assets/scene.json#terrain', digest: railTerrain }] : [])
              ],
              solverVersion: railTerrain ? 'terrain-rail-v1' : 'path-v1'
            },
            control: [],
            dependencies: [],
            window,
            execution: {
              level: 'L1',
              maxError: 0,
              error: {
                bound: 0,
                unit: 'm',
                reference: 'CameraRig.poseAt at the requested fractional frame',
                metric: 'position and target distance',
                ...window
              },
              query: (seconds: number) => sample(seconds * fps - instanceStartFrame)
            }
          },
          consume
        )
      }
  }
}
