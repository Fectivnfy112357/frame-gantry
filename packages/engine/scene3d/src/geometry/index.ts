import { spaceLayout } from '../architecture/layout.ts'
import { structureGrid } from '../architecture/structure.ts'
import { beamPose } from './alignment.ts'
import { arrayOf } from './array.ts'
import { createSlideAssembly } from './assembly.ts'
import { attachWorldAt } from './attachments.ts'
import { staticGroup } from './batching.ts'
import { createOccluderQuery, snapshotBounds } from './bounds.ts'
import { createCurveQuery, createRouteQuery, sweepProfile, type SweepSpec } from './route.ts'
import { scatterOn, scatterArea } from './scatter.ts'
import { selectDetail } from './instance-batch.ts'
import { bindSurfaceQueries } from './surface-selection.ts'
import { mountedSurfaces } from './mounted-surface.ts'
import { mountedDeformation } from './deformed-surface.ts'
import { mountedSupport } from './support-slide.ts'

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
  route: {
    ...inSpace(createRouteQuery),
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.route',
      phase: 'mount',
      input: 'path, initialMetres, segments',
      units: 'instance-local metres, seconds, metres/second',
      constraints: 'nonempty forward plan of contiguous intervals within a nondegenerate local polyline',
      missing: 'Reject an invalid plan or distance beyond path length before sampling.',
      result: ['RouteSample', 'arrivalAt'],
      example: {
        path: [
          [0, 0, 0],
          [2, 0, 0]
        ],
        initialMetres: 0,
        segments: [{ fromSeconds: 0, toSeconds: 2, metresPerSecond: 1 }]
      }
    } as const
  },
  attachAt: {
    ...withThree(attachWorldAt),
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.attachAt',
      phase: 'draw',
      input: 'AttachPoint, transformAt(seconds), seconds',
      units: 'local to world metres, seconds',
      constraints: 'invertible affine transform, independent local normal and forward',
      missing: 'Reject invalid time, matrix or directions.',
      result: ['position', 'normal', 'forward'],
      example: { scope: 'transform one attachment to world space at the sample time' }
    } as const
  },
  array: withThree(arrayOf),
  batch: withThree(staticGroup),
  structureGrid: inSpace(structureGrid),
  layout: inSpace(spaceLayout),
  slideAssembly: withThree(createSlideAssembly),
  supportSlide: {
    resources: ['requiresThree'],
    bind: (T: any) => mountedSupport(T, {}),
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.supportSlide',
      phase: 'mount',
      input:
        'surface, reader, route, carriage, joint, axis, range, tip, rayHeight, maxDistance, tolerance, follow?, mode?',
      units: 'world metres, source seconds',
      constraints:
        'sole motion producer and explicitly ordered readers, one view per camera, adopted stationary surface',
      missing: 'Reject unsupported or ambiguous contact and stale view or state.',
      result: ['support', 'camera', 'hit'],
      example: { axis: [0, 1, 0], range: [0, 2], mode: 'solve' }
    } as const
  },
  deformation: {
    resources: ['requiresThree'],
    bind: (T: any) => mountedDeformation(T, {}),
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.deformation',
      phase: 'mount',
      input: 'targets[{surfaceId,mesh,placements?}], {record,units,archive?}',
      units: 'world metres, source seconds',
      constraints: 'CPU-visible morph, skin, instances or rigid meshes, current playback only',
      missing: 'Reject stale poses, ambiguous instances and unsupported GPU deformation.',
      result: ['ray', 'nearest', 'support', 'attach', 'triangles'],
      example: { record: 'probe', units: 'm', archive: true }
    } as const
  },
  surface: {
    resources: ['requiresThree'],
    bind: mountedSurfaces,
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.surface',
      phase: 'mount',
      input: 'surfaceId, units, source, material?, parent?, anchors?, expectedSignature?',
      units: 'local metres, world query metres',
      constraints: 'single stationary height grid, triangle data or mounted mesh in the current scene',
      missing: 'Reject stale inputs, collapsed faces or invalid units before support.',
      result: ['mesh', 'signature', 'anchor', 'support', 'ray', 'nearest'],
      example: {
        source: {
          kind: 'elevation',
          order: 'z-x',
          segments: 8,
          size: [8, 8],
          origin: [-4, -4],
          datum: 0,
          samples: Array(81).fill(0)
        }
      }
    } as const
  },
  query: {
    ...withThree(bindSurfaceQueries),
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.query',
      phase: 'mount',
      input: 'targets[{surfaceId,mesh}], optional {record,units}',
      units: 'world metres',
      constraints: 'recorded rays require stationary mounted Three meshes and one active world playback for the reader',
      missing: 'Reject invalid or expired targets. A completed ray with no hits returns an empty array.',
      result: ['ray', 'nearest', 'support', 'SurfaceHit'],
      example: { record: 'probe', units: 'm', ray: { origin: [0, 0, 1], direction: [0, 0, -1], maxDistance: 2 } }
    } as const
  },
  worldBounds: withThree(snapshotBounds),
  occluders: withThree(createOccluderQuery),
  scatterOn: {
    ...withThree(scatterOn),
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.scatterOn',
      phase: 'mount',
      input:
        'cells, surface, rayTop, rayBottom, spacing, density, seed, exclude?, densityField?, seconds?, slopeDegrees?, alignNormal?',
      units: 'world metres, degrees, source seconds',
      result: ['instances', 'rejected'],
      constraints: 'integer half-open grid, adopted support query, scalar density field at source seconds',
      missing: 'E_SCATTER_INPUT or E_SCATTER_EXCLUDE for invalid bounds, spacing or density',
      example:
        'ctx.scene3d.geom.scatterOn({cells:{x:[0,4],z:[0,4]},surface,rayTop:4,rayBottom:-1,spacing:0.5,density:0.75,seed:1})'
    } as const
  },
  scatterArea: {
    ...withThree(scatterArea),
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.scatterArea',
      phase: 'mount',
      input: 'surface, count, seed, revision, exclude?, densityField?, seconds?, slopeDegrees?, alignNormal?',
      units: 'world square metres, degrees, source seconds',
      result: ['at', 'rejected', 'anchor'],
      constraints:
        'positive reference area, sample once on a deformation snapshot, attach to current face at draw time',
      missing: 'E_SCATTER_INPUT or E_SCATTER_EXCLUDE for invalid revision, area or distribution',
      example: "ctx.scene3d.geom.scatterArea({surface:referenceSnapshot,count:20,seed:1,revision:'r1'})"
    } as const
  },
  selectDetail: {
    ...withThree(selectDetail),
    developer: {
      audience: 'component-developer',
      entry: 'ctx.scene3d.geom.selectDetail',
      phase: 'draw',
      input: 'levels, worldCenter, radius, maxPixels, views, allViewsKnown, exact?',
      units: 'world metres, viewport pixels',
      result: ['detailId'],
      constraints:
        'project geometric error bounds in every view, keep full detail for exact silhouettes or missing views',
      missing: 'E_DETAIL_INPUT for invalid geometry bounds or levels',
      example:
        "ctx.scene3d.geom.selectDetail({levels:[{id:'full',maxError:0},{id:'low',maxError:0.01}],worldCenter:[0,0,0],radius:1,maxPixels:1,views,allViewsKnown:true})"
    } as const
  }
}
