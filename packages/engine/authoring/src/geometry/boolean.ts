import clipping, { type Polygon } from 'polygon-clipping'
import { AuthoringError, fail } from '../errors.ts'
import { assertPoly, signedArea, type Poly, type Pt } from '../types.ts'
import { arr, num, obj, poly, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'

export type BooleanOp = 'union' | 'subtract' | 'intersect'

function polygon(input: Poly, path: string): Polygon {
  const points = assertPoly(input, path, 'E_AUTHORING_BOOL_INPUT')
  // 先平移再验面积，避免远离原点的小轮廓在叉积相减时丢掉低位。
  const origin = points[0]!
  const area = signedArea(points.map(({ x, y }) => ({ x: x - origin.x, y: y - origin.y })))
  if (!Number.isFinite(area) || Math.abs(area) < 1e-9)
    fail('E_AUTHORING_BOOL_DEGENERATE', path, 'ring has zero or unrepresentable area')
  return [points.map(({ x, y }) => [x, y])]
}

export function formBoolean(input: { op: BooleanOp; a: Poly; b: Poly }): { polygons: Poly[] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_BOOL_INPUT', '/', 'expected an object')
  const { op, a, b } = input
  if (op !== 'union' && op !== 'subtract' && op !== 'intersect') {
    fail('E_AUTHORING_BOOL_OP', '/op', 'op must be union | subtract | intersect')
  }
  const left = polygon(a, '/a')
  const right = polygon(b, '/b')
  // 凹多边形不能根据顶点全在内部直接判包含，必须让同一布尔运算处理边的穿越。
  const operation =
    op === 'subtract' ? clipping.difference : op === 'intersect' ? clipping.intersection : clipping.union
  try {
    const result = operation(left, right)
    // 库返回显式闭环，外环逆时针、孔顺时针。引擎以绕向表达孔，隐式闭合。
    const polygons = result.flatMap((part) => part.map((ring) => ring.slice(0, -1).map(([x, y]) => ({ x, y }))))
    if (polygons.some((ring) => ring.length < 3 || ring.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))))
      throw new Error('invalid output ring')
    return { polygons }
  } catch (cause) {
    throw Object.assign(new AuthoringError('E_AUTHORING_BOOL_UNRESOLVED', '/', op + ' failed: ' + String(cause)), {
      cause
    })
  }
}

export type MirrorAxis = 'x' | 'y' | { point: Pt; dirDeg: number }

export interface MirrorInput {
  path: Poly
  axis: MirrorAxis
  count?: number
  step?: [number, number]
  at?: number
}

export function formMirror(input: MirrorInput): { polygons: Poly[] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_MIRROR_INPUT', '/', 'expected an object')
  const path = input.path
  if (!Array.isArray(path) || path.length < 2) fail('E_AUTHORING_MIRROR_INPUT', '/path', 'expected at least 2 points')
  const count = input.count ?? 1
  if (!Number.isInteger(count) || count < 1)
    fail('E_AUTHORING_MIRROR_COUNT', '/count', 'count must be a positive integer')
  const step = input.step ?? [0, 0]
  if (!Array.isArray(step) || step.length !== 2) fail('E_AUTHORING_MIRROR_STEP', '/step', 'step must be [dx, dy]')

  let origin: Pt
  let dir: Pt
  const axis = input.axis
  if (axis === 'x') {
    origin = { x: 0, y: input.at ?? 0 }
    dir = { x: 1, y: 0 }
  } else if (axis === 'y') {
    origin = { x: input.at ?? 0, y: 0 }
    dir = { x: 0, y: 1 }
  } else if (axis && typeof axis === 'object' && 'point' in axis && Number.isFinite(axis.dirDeg)) {
    const theta = (axis.dirDeg * Math.PI) / 180
    origin = axis.point
    dir = { x: Math.cos(theta), y: Math.sin(theta) }
  } else {
    fail('E_AUTHORING_MIRROR_AXIS', '/axis', 'axis must be x | y | {point,dirDeg}')
  }
  const o = origin as Pt
  const d = dir as Pt
  const polygons: Poly[] = []
  for (let i = 0; i < count; i++) {
    const shifted = path.map((p) => ({ x: p.x + (step[0] as number) * i, y: p.y + (step[1] as number) * i }))
    if (i === 0) {
      polygons.push(shifted)
      continue
    }
    polygons.push(
      shifted.map((p) => {
        const vx = p.x - o.x
        const vy = p.y - o.y
        const proj = vx * d.x + vy * d.y
        const px = proj * d.x
        const py = proj * d.y
        return { x: o.x + px - (vx - px), y: o.y + py - (vy - py) }
      })
    )
  }
  return { polygons }
}

export const BOOLEAN_SPEC: MemberSpec = spec({
  name: 'form.boolean',
  dir: 'geometry',
  summary: '闭合轮廓的并、差、交；按外环和孔的绕向输出隐式闭环，求解失败具名',
  level: 'L0',
  params: obj({ op: str(['union', 'subtract', 'intersect']), a: poly(3), b: poly(3) }, ['op', 'a', 'b']),
  defaults: {},
  errors: [
    'E_AUTHORING_BOOL_INPUT',
    'E_AUTHORING_BOOL_OP',
    'E_AUTHORING_BOOL_DEGENERATE',
    'E_AUTHORING_BOOL_UNRESOLVED'
  ],
  since: '0.1.0'
})

export const MIRROR_SPEC: MemberSpec = spec({
  name: 'form.mirror',
  dir: 'geometry',
  summary: '镜像与阵列复制（对称造型的唯一通道）：沿 x/y/任意方向线镜像，按 step 平移复制 count 份',
  level: 'L0',
  params: obj(
    {
      path: poly(2),
      axis: obj({ point: obj({ x: num(), y: num() }, ['x', 'y']), dirDeg: num() }, ['point', 'dirDeg']),
      count: num({ minimum: 1 }),
      step: arr(num(), { minItems: 2, maxItems: 2 }),
      at: num()
    },
    ['path', 'axis']
  ),
  defaults: { count: 1, step: [0, 0], at: 0 },
  errors: [
    'E_AUTHORING_MIRROR_INPUT',
    'E_AUTHORING_MIRROR_AXIS',
    'E_AUTHORING_MIRROR_COUNT',
    'E_AUTHORING_MIRROR_STEP'
  ],
  since: '0.1.0'
})
