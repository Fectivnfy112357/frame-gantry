/**
 * `form.path`：路径数据模型（M/L/Q/C/Z 子集）→ 采样后的闭合多边形。
 *
 * K-1 的 G-1 合并（§7.2）：`form.bezier` 与 `form.path` 是**同一份路径数据 + 同一套细分数学**，
 * 所以二次/三次段的求值与自适应细分是本成员的一部分（入参走 `bezier` 分支），不另立一条实现。
 *
 * 采样口径：自适应细分，判据是「控制点到弦的距离和 ≤ tolerance」；上限 16 层保证病态输入也终止。
 */
import { fail } from '../errors.ts'
import { isFiniteNumber, type Poly, type Pt } from '../types.ts'
import { arr, num, obj, bool, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'
import { cubicAt, dedupe, flattenCubic, polylineLength } from './geom.ts'
import { snapPolygonToGrid } from './snap.ts'

export type PathCmd =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z']

export interface SnapOption {
  cell: number
  densify?: boolean
}

export interface PathInput {
  cmds?: PathCmd[]
  bezier?: { points: [Pt, Pt, Pt, Pt]; segments?: number }
  closed?: boolean
  tolerance?: number
  snap?: SnapOption | false
}

export interface PathResult {
  points: Poly
  closed: boolean
  sampled: number
  arcLength: number
}

export const DEFAULT_TOLERANCE = 0.25

function slots(cmd: readonly unknown[], count: number, index: number): number[] {
  if (cmd.length !== count + 1) {
    fail(
      'E_AUTHORING_PATH_CMD',
      '/cmds/' + index,
      'command "' + String(cmd[0]) + '" needs ' + count + ' numbers, got ' + (cmd.length - 1)
    )
  }
  const out: number[] = []
  for (let k = 1; k <= count; k++) {
    const v = cmd[k]
    if (!isFiniteNumber(v)) {
      fail(
        'E_AUTHORING_PATH_CMD',
        '/cmds/' + index,
        'command "' + String(cmd[0]) + '" slot ' + k + ' must be a finite number'
      )
    }
    out.push(v)
  }
  return out
}

export function formPath(input: PathInput): PathResult {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_PATH_INPUT', '/', 'expected an object')
  const hasCmds = Array.isArray(input.cmds)
  const hasBezier = input.bezier !== undefined
  if (hasCmds === hasBezier) fail('E_AUTHORING_PATH_INPUT', '/', 'give exactly one of cmds | bezier')
  const tolerance = input.tolerance ?? DEFAULT_TOLERANCE
  if (!isFiniteNumber(tolerance) || tolerance <= 0) {
    fail('E_AUTHORING_PATH_TOLERANCE', '/tolerance', 'tolerance must be a positive finite number')
  }

  const points: Poly = []
  let closed = input.closed === true
  if (input.bezier) {
    const pts = input.bezier.points
    if (!Array.isArray(pts) || pts.length !== 4)
      fail('E_AUTHORING_PATH_INPUT', '/bezier/points', 'expected 4 control points')
    const segments = input.bezier.segments ?? 16
    if (!Number.isInteger(segments) || segments < 1) {
      fail('E_AUTHORING_PATH_SEGMENTS', '/bezier/segments', 'segments must be a positive integer')
    }
    const p0 = pts[0] as Pt
    const p1 = pts[1] as Pt
    const p2 = pts[2] as Pt
    const p3 = pts[3] as Pt
    points.push({ x: p0.x, y: p0.y })
    for (let i = 1; i <= segments; i++) points.push(cubicAt(p0, p1, p2, p3, i / segments))
  } else {
    const cmds = input.cmds as PathCmd[]
    if (cmds.length === 0) fail('E_AUTHORING_PATH_EMPTY', '/cmds', 'path has no commands')
    let cursor: Pt | null = null
    cmds.forEach((cmd, i) => {
      if (!Array.isArray(cmd) || typeof cmd[0] !== 'string') {
        fail('E_AUTHORING_PATH_CMD', '/cmds/' + i, 'command must be an array starting with M/L/Q/C/Z')
      }
      const kind = cmd[0]
      if (kind === 'M' || kind === 'L') {
        const [x, y] = slots(cmd, 2, i) as [number, number]
        if (kind === 'M' && points.length > 0)
          fail('E_AUTHORING_PATH_SUBPATH', '/cmds/' + i, 'only one subpath is supported')
        if (kind === 'L' && !cursor) fail('E_AUTHORING_PATH_CMD', '/cmds/' + i, 'L needs a previous point')
        const p = { x, y }
        points.push(p)
        cursor = p
        return
      }
      if (!cursor) fail('E_AUTHORING_PATH_CMD', '/cmds/' + i, kind + ' needs a previous point')
      const p0 = cursor as Pt
      if (kind === 'Q') {
        const [cx, cy, x, y] = slots(cmd, 4, i) as [number, number, number, number]
        const p3 = { x, y }
        const c = { x: cx, y: cy }
        const p1 = { x: p0.x + (2 / 3) * (c.x - p0.x), y: p0.y + (2 / 3) * (c.y - p0.y) }
        const p2 = { x: p3.x + (2 / 3) * (c.x - p3.x), y: p3.y + (2 / 3) * (c.y - p3.y) }
        flattenCubic(p0, p1, p2, p3, tolerance, points)
        cursor = p3
        return
      }
      if (kind === 'C') {
        const [x1, y1, x2, y2, x, y] = slots(cmd, 6, i) as [number, number, number, number, number, number]
        const p1 = { x: x1, y: y1 }
        const p2 = { x: x2, y: y2 }
        const p3 = { x, y }
        flattenCubic(p0, p1, p2, p3, tolerance, points)
        cursor = p3
        return
      }
      if (kind === 'Z') {
        closed = true
        cursor = null
        return
      }
      fail('E_AUTHORING_PATH_CMD', '/cmds/' + i, 'unknown command "' + kind + '"')
    })
  }

  let out = dedupe(points)
  if (closed && out.length > 1) {
    const first = out[0] as Pt
    const last = out[out.length - 1] as Pt
    if (Math.abs(first.x - last.x) < 1e-12 && Math.abs(first.y - last.y) < 1e-12) out = out.slice(0, -1)
  }
  if (out.length < 2) fail('E_AUTHORING_PATH_EMPTY', '/', 'path sampled to fewer than 2 points')

  // 贴格吸附与路径数据模型同属一条实现（§3.13「贴格剪影」），由 snap 选项打开。
  if (input.snap) out = snapPolygonToGrid(out, input.snap.cell, input.snap.densify !== false)
  return { points: out, closed, sampled: out.length, arcLength: polylineLength(out, closed) }
}

export const PATH_SPEC: MemberSpec = spec({
  name: 'form.path',
  dir: 'geometry',
  summary: '路径（M/L/Q/C/Z）与三次段自适应细分 → 采样多边形；snap 打开时贴格吸附',
  level: 'L0',
  params: obj(
    {
      cmds: arr({ type: 'array', description: '[M|L|Q|C|Z, ...numbers]' }, { description: '与 bezier 二选一' }),
      bezier: obj(
        { points: arr(obj({ x: num(), y: num() }, ['x', 'y']), { minItems: 4 }), segments: num({ minimum: 1 }) },
        ['points']
      ),
      closed: bool(),
      tolerance: num({ minimum: 0 }),
      snap: obj({ cell: num({ minimum: 0 }), densify: bool() }, ['cell'])
    },
    [],
    {
      branchGroups: [
        { id: 'path-source', relation: 'exactly-one', members: ['cmds', 'bezier'] },
        {
          id: 'path-snap-default',
          relation: 'conditional-default',
          when: { member: 'cmds', anyOf: ['cmds', 'bezier'] },
          defaults: { snap: false }
        }
      ]
    }
  ),
  defaults: { tolerance: DEFAULT_TOLERANCE, closed: false },
  errors: [
    'E_AUTHORING_PATH_INPUT',
    'E_AUTHORING_PATH_CMD',
    'E_AUTHORING_PATH_EMPTY',
    'E_AUTHORING_PATH_TOLERANCE',
    'E_AUTHORING_PATH_SUBPATH',
    'E_AUTHORING_PATH_SEGMENTS'
  ],
  since: '0.1.0'
})
