import { spaceLayout } from '../architecture/layout.ts'
import { platform } from '../architecture/platform.ts'
import { structureGrid } from '../architecture/structure.ts'
import { beamPose } from './alignment.ts'
import { arrayOf } from './array.ts'
import { createSlideAssembly } from './assembly.ts'
import { attachWorldAt } from './attachments.ts'
import { staticGroup } from './batching.ts'
import { createOccluderQuery, snapshotBounds } from './bounds.ts'
import { createCurveQuery, createRouteQuery, sweepProfile, type SweepSpec } from './route.ts'
import { scatterOn } from './scatter.ts'
import { bindSurfaceQueries } from './surface-selection.ts'

function withThree<R, A extends unknown[]>(fn: (three: any, ...args: A) => R) {
  return {
    resources: ['requiresThree'] as string[],
    bind:
      (three: any) =>
      (...args: A) =>
        fn(three, ...args)
  }
}

function inSpace<R, A extends unknown[]>(fn: (...args: A) => R) {
  return { resources: ['requiresThree'] as string[], bind: () => fn }
}

const sweepExample = {
  path: [
    [-1, 0, 0],
    [0, 0, 0],
    [0, 2, 0],
    [1, 2, 0]
  ],
  profile: [
    [-0.16, -0.18],
    [0.16, -0.18],
    [0.16, 0.18],
    [-0.16, 0.18]
  ],
  steps: 8
} satisfies SweepSpec

// Metadata describes this injected component operation, not an assembly JSON tool.
const sweepDeveloper = {
  audience: 'component-developer',
  entry: 'ctx.scene3d.geom.sweep',
  phase: 'mount',
  input: 'SweepSpec',
  units: 'instance-local metres',
  constraints:
    'path and section must be finite, consecutive path points distinct, section area nonzero, steps a positive integer',
  missing: 'A Three-enabled component is required; otherwise refuse before the first drawable frame.',
  result: ['geometry', 'length', 'frames'],
  example: { spec: sweepExample, length: 4 }
} as const

export const geometryOperations = {
  align: withThree(beamPose),
  sweep: { ...withThree(sweepProfile), developer: sweepDeveloper },
  curve: withThree(createCurveQuery),
  route: inSpace(createRouteQuery),
  attachAt: withThree(attachWorldAt),
  array: withThree(arrayOf),
  batch: withThree(staticGroup),
  structureGrid: inSpace(structureGrid),
  layout: inSpace(spaceLayout),
  platform: withThree(platform),
  slideAssembly: withThree(createSlideAssembly),
  query: withThree(bindSurfaceQueries),
  worldBounds: withThree(snapshotBounds),
  occluders: withThree(createOccluderQuery),
  scatterOn: withThree(scatterOn)
}
