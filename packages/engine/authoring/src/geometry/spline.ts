/** 按锚点预算拟合参考轮廓，复用路径的贴格与吸附。相机轨迹可复用弧长表，并增加注视方向约束。 */
import { fail } from '../errors.ts'
import { assertPoly, at, dist, type Poly, type Pt } from '../types.ts'
import { arr, num, obj, bool, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'
import { polylineLength } from './geom.ts'
import { buildArcLength, locateArcLength } from './arc-length.ts'
import { catmullRom, fitAnchors, snapPolygonToGrid } from './snap.ts'
import { motionPhase, type MotionPhaseSpec } from '@framegantry/det'

export interface SplineFit {
  contour: Poly
  maxAnchors?: number
  snap?: { cell: number; densify?: boolean } | false
}

export interface SplineInput {
  points?: Poly
  tension?: number
  closed?: boolean
  segments?: number
  fit?: SplineFit
}

export interface SplineResult {
  points: Poly
  anchors: Poly
  arcLength: number
  snapped: boolean
}

export const DEFAULT_MAX_ANCHORS = 32

export function pathSpline(input: SplineInput): SplineResult {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_SPLINE_INPUT', '/', 'expected an object')
  const hasPoints = Array.isArray(input.points)
  const hasFit = input.fit !== undefined
  if (hasPoints === hasFit) fail('E_AUTHORING_SPLINE_INPUT', '/', 'give exactly one of points | fit')
  const tension = input.tension ?? 0.5
  const closed = input.closed ?? hasFit
  const segments = input.segments ?? 12

  let anchors: Poly
  if (hasFit) {
    const fit = input.fit as SplineFit
    anchors = fitAnchors(fit.contour, fit.maxAnchors ?? DEFAULT_MAX_ANCHORS)
  } else {
    anchors = input.points as Poly
    if (anchors.length < 2) fail('E_AUTHORING_SPLINE_INPUT', '/points', 'spline needs at least 2 points')
  }

  const sampled = catmullRom(anchors, { tension, closed, segments })
  const snap = hasFit ? ((input.fit as SplineFit).snap ?? { cell: 1 }) : false
  const points = snap ? snapPolygonToGrid(sampled, snap.cell, snap.densify !== false) : sampled
  return { points, anchors, arcLength: polylineLength(points, closed), snapped: snap !== false }
}

export interface PathAtInput {
  points?: Poly
  spline?: { points: Poly; tension?: number; closed?: boolean; segments?: number }
  s: number
}

export interface PathAtResult {
  position: Pt
  tangent: Pt
  s: number
  arcLength: number
}

/** 在准备阶段固定点列及其索引，后续取样不再依赖调用方的可变数组。 */
export function preparePath(input: Omit<PathAtInput, 's'>) {
  const points = input?.points ?? input?.spline?.points
  if (!Array.isArray(points) || points.length < 2 || (input.points && input.spline)) {
    fail('E_AUTHORING_PATH_INPUT', '/points', 'provide either points or spline.points with at least two points')
  }
  const { closed = false, segments, tension } = input.spline ?? {}
  if (typeof closed !== 'boolean') fail('E_AUTHORING_PATH_INPUT', '/spline/closed', 'expected a boolean')
  if (tension !== undefined && !Number.isFinite(tension))
    fail('E_AUTHORING_SPLINE_TENSION', '/spline/tension', 'expected a finite tension')
  if (segments !== undefined && (!Number.isInteger(segments) || segments < 1 || segments > 0xfffffffe))
    fail('E_AUTHORING_SPLINE_SEGMENTS', '/spline/segments', 'expected a positive segment count')
  const copy = assertPoly(points, '/points', 'E_AUTHORING_PATH_INPUT', 2)
  // 未指定张力的旧输入是采样后的折线，包括隐式闭合段。
  const source = input.spline?.tension === undefined ? copy : catmullRom(copy, input.spline)
  const next = (i: number) => at(source, i + 1 < source.length ? i + 1 : 0)
  const table = buildArcLength(source.length - (closed ? 0 : 1), (i) => dist(at(source, i), next(i)))
  if (!table) fail('E_AUTHORING_PATH_DEGENERATE', '/points', 'path has no finite positive arc length')
  function sample(s: number, join: 'incoming' | 'outgoing' = 'incoming'): PathAtResult {
    if (!Number.isFinite(s) || s < 0 || s > 1 || !['incoming', 'outgoing'].includes(join))
      fail('E_AUTHORING_PATH_S', '/s', 'expected a fraction in [0,1] and a valid join')
    const { index, t } = locateArcLength(table!, join === 'outgoing' && closed && s === 1 ? 0 : s, join)
    const a = at(source, index),
      b = next(index)
    const dx = b.x - a.x,
      dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    const position = t === 0 ? { ...a } : t === 1 ? { ...b } : { x: a.x + dx * t, y: a.y + dy * t }
    return { position, tangent: { x: dx / length, y: dy / length }, s, arcLength: table!.total }
  }
  return { length: table.total, at: sample }
}

export function pathAt(input: PathAtInput): PathAtResult {
  if (typeof input !== 'object' || input === null || !Number.isFinite(input.s) || input.s < 0 || input.s > 1)
    fail('E_AUTHORING_PATH_S', '/', 'expected a path and a fraction in [0,1]')
  return preparePath(input).at(input.s)
}

/** 用唯一 motionPhase 输出作为归一化弧长 s，逐帧由路径弧长采样位置。 */
export function pathAtPhase(input: Omit<PathAtInput, 's'>, clock: MotionPhaseSpec, frame: number): PathAtResult {
  return pathAt({ ...input, s: motionPhase(clock, frame) })
}

export const SPLINE_SPEC: MemberSpec = spec({
  name: 'path.spline',
  dir: 'geometry',
  summary: '锚点/参考轮廓 → 样条采样；fit 分支在锚点预算内拟合并贴格吸附（N2）',
  level: 'L0',
  params: obj(
    {
      points: arr(obj({ x: num(), y: num() }, ['x', 'y']), { minItems: 2 }),
      tension: num({ minimum: 0, maximum: 1 }),
      closed: bool(),
      segments: num({ minimum: 1 }),
      fit: obj(
        {
          contour: arr(obj({ x: num(), y: num() }, ['x', 'y']), { minItems: 8 }),
          maxAnchors: num({ minimum: 3 }),
          snap: obj({ cell: num({ minimum: 0 }), densify: bool() }, ['cell'])
        },
        ['contour']
      )
    },
    [],
    {
      branchGroups: [
        { id: 'spline-source', relation: 'exactly-one', members: ['points', 'fit'] },
        {
          id: 'closed-fit-default',
          relation: 'conditional-default',
          when: { member: 'fit' },
          defaults: { closed: true }
        },
        {
          id: 'closed-points-default',
          relation: 'conditional-default',
          when: { member: 'fit', present: false },
          defaults: { closed: false }
        }
      ]
    }
  ),
  defaults: { tension: 0.5, segments: 12, 'fit.maxAnchors': DEFAULT_MAX_ANCHORS, 'fit.snap.cell': 1 },
  errors: [
    'E_AUTHORING_SPLINE_INPUT',
    'E_AUTHORING_SPLINE_CONTOUR',
    'E_AUTHORING_SPLINE_ANCHORS',
    'E_AUTHORING_SPLINE_TENSION',
    'E_AUTHORING_SPLINE_SEGMENTS',
    'E_AUTHORING_SNAP_CELL',
    'E_AUTHORING_SNAP_DEGENERATE'
  ],
  since: '0.1.0'
})

export const PATH_AT_SPEC: MemberSpec = spec({
  name: 'path.at',
  dir: 'geometry',
  summary: '弧长参数 s → 位置 + 切线（等速采样的唯一入口；相机侧复用同一张弧长表）',
  level: 'L1',
  params: obj(
    {
      points: arr(obj({ x: num(), y: num() }, ['x', 'y']), { minItems: 2 }),
      spline: obj(
        {
          points: arr(obj({ x: num(), y: num() }, ['x', 'y']), { minItems: 2 }),
          tension: num({ minimum: 0, maximum: 1 }),
          segments: num({
            minimum: 1,
            maximum: 0xfffffffe,
            multipleOf: 1,
            description: '显式张力曲线每段的细分数，默认 12'
          }),
          closed: bool()
        },
        ['points']
      ),
      s: num({ minimum: 0, maximum: 1 })
    },
    ['s'],
    { branchGroups: [{ id: 'path-source', relation: 'exactly-one', members: ['points', 'spline'] }] }
  ),
  defaults: {},
  errors: [
    'E_AUTHORING_PATH_S',
    'E_AUTHORING_PATH_INPUT',
    'E_AUTHORING_PATH_DEGENERATE',
    'E_AUTHORING_SPLINE_TENSION',
    'E_AUTHORING_SPLINE_SEGMENTS'
  ],
  since: '0.1.0'
})
