/**
 * `path.spline`：样条构造（弧长参数化的输入）。N2「让作者不靠算坐标就能把轮廓描准」的落点：
 * 给一条参考轮廓（诊断期读到的点集），在**锚点预算内**拟合，再贴格吸附，输出可直接当轮廓用的多边形。
 *
 * 与 `form.path` 的分工：`form.path` 吃作者写下的命令；`path.spline` 吃作者**点出来的锚点**或
 * 一份参考轮廓。两者共用同一套细分与吸附，不各自实现一份。
 *
 * `path.at` 与 `camera.path` 的 G-3 合并（§7.2）：同一份弧长参数化与同一套 spline 数据，
 * 相机侧只多一个 look-at 约束，因此 `path.at` 是本文件里独立的成员，camera 侧复用它的弧长表。
 */
import { fail } from '../errors.ts'
import { at, dist, type Poly, type Pt } from '../types.ts'
import { arr, num, obj, bool, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'
import { polylineLength } from './geom.ts'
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

export function pathAt(input: PathAtInput): PathAtResult {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_PATH_S', '/', 'expected an object')
  const s = input.s
  if (!Number.isFinite(s) || s < 0 || s > 1)
    fail('E_AUTHORING_PATH_S', '/s', 's must be within [0,1], got ' + String(s))
  const source = input.points ?? input.spline?.points
  if (!Array.isArray(source) || source.length < 2) {
    fail('E_AUTHORING_PATH_INPUT', '/points', 'path.at needs points[] (or spline.points) with at least 2 points')
  }
  const closed = input.spline?.closed === true
  const pts = closed ? [...source, at(source, 0)] : source
  const total = polylineLength(source, closed)
  if (total <= 0) fail('E_AUTHORING_PATH_DEGENERATE', '/points', 'path has zero arc length')
  const target = s * total
  let walked = 0
  for (let i = 1; i < pts.length; i++) {
    const a = at(pts, i - 1)
    const b = at(pts, i)
    const segLen = dist(a, b)
    if (walked + segLen >= target - 1e-12) {
      const k = segLen <= 1e-12 ? 0 : (target - walked) / segLen
      const position = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
      const tangent = segLen <= 1e-12 ? { x: 1, y: 0 } : { x: (b.x - a.x) / segLen, y: (b.y - a.y) / segLen }
      return { position, tangent, s, arcLength: total }
    }
    walked += segLen
  }
  const last = at(pts, pts.length - 1)
  const prev = at(pts, pts.length - 2)
  const L = dist(prev, last) || 1
  return { position: last, tangent: { x: (last.x - prev.x) / L, y: (last.y - prev.y) / L }, s, arcLength: total }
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
      spline: obj({ points: arr(obj({ x: num(), y: num() }, ['x', 'y'])), tension: num(), closed: bool() }),
      s: num({ minimum: 0, maximum: 1 })
    },
    ['s'],
    { branchGroups: [{ id: 'path-source', relation: 'exactly-one', members: ['points', 'spline'] }] }
  ),
  defaults: {},
  errors: ['E_AUTHORING_PATH_S', 'E_AUTHORING_PATH_INPUT', 'E_AUTHORING_PATH_DEGENERATE'],
  since: '0.1.0'
})
