import type { BuiltScene } from '../scene-doc.ts'
import { createDomainClock } from '@framegantry/det'

export const cameraOperations = {
  path: {
    component: 'shot.scene-gorge',
    field: 'camera',
    result: 'position, lookAt (world m)',
    constraints: 'camera.type=path, local frame including subframes, clamped to the instance timeline',
    phase: 'mount → sample',
    resources: ['requiresThree'],
    level: 'L1',
    bind: () =>
      function (o: any, built: BuiltScene, consume: (pose: ReturnType<BuiltScene['camera']['poseAt']>) => void) {
        const { fps, instanceStartFrame, validFrames } = createDomainClock(o.clock)
        const window = { fromSeconds: instanceStartFrame / fps, toSeconds: (instanceStartFrame + validFrames) / fps }
        if (built.camera.spec.type !== 'path') throw new Error('E_DOMAIN_CAMERA_PATH: expected path camera')
        o.domain.add(
          {
            identity: { instancePath: o.instancePath, objectId: 'camera', resultName: 'path' },
            inputVersion: JSON.stringify([built.camera.spec, built.durationFrames, fps, window]),
            cache: { seed: null, units: 'm', stepSeconds: null, assets: [], solverVersion: 'path-v1' },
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
              query: (seconds: number) => built.camera.poseAt(seconds * fps - instanceStartFrame)
            }
          },
          consume
        )
      }
  }
}
