/**
 * `form.boolean`（并/差/交）与 `form.mirror`（镜像与阵列复制）。
 *
 * 布尔的口径（设计 §3.2.1）：**输入必须闭合，失败具名不降级**。这里不猜、不用栅格化兜底：
 * 两端相交的通用情形靠「切边 → 分类 → 缝合」；缝合不闭合就抛 `E_AUTHORING_BOOL_UNRESOLVED`，
 * 让作者去修输入，而不是拿到一个看起来像的多边形。包含/相离两种情形走直接分支（挖洞就是其中的差集）。
 *
 * 已知边界（写进开发文档 §3.14）：退化输入（共线重叠边、自交环、互切于一点）不支持；
 * 这是能力边界，不是静默降级——判据侧由「必失败」用例守住。
 */
import { fail } from '../errors.ts'
import { at, ensureCCW, signedArea, type Poly, type Pt } from '../types.ts'
import { arr, num, obj, poly, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'
import { pointInPoly } from './geom.ts'

export type BooleanOp = 'union' | 'subtract' | 'intersect'

const KEY_DIGITS = 1e7

function key(p: Pt): string {
  return Math.round(p.x * KEY_DIGITS) + ':' + Math.round(p.y * KEY_DIGITS)
}

/** 线段 p1p2 与 p3p4 的相交参数 t（沿第一条）；不构成「内部相交」返回 null。 */
function intersectT(p1: Pt, p2: Pt, p3: Pt, p4: Pt): number | null {
  const d1x = p2.x - p1.x
  const d1y = p2.y - p1.y
  const d2x = p4.x - p3.x
  const d2y = p4.y - p3.y
  const den = d1x * d2y - d1y * d2x
  if (Math.abs(den) < 1e-12) return null
  const t = ((p3.x - p1.x) * d2y - (p3.y - p1.y) * d2x) / den
  const u = ((p3.x - p1.x) * d1y - (p3.y - p1.y) * d1x) / den
  if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) return null
  return t
}

function properIntersections(a: Poly, b: Poly): number {
  let n = 0
  for (let i = 0; i < a.length; i++) {
    const a1 = at(a, i)
    const a2 = at(a, (i + 1) % a.length)
    for (let j = 0; j < b.length; j++) {
      if (intersectT(a1, a2, at(b, j), at(b, (j + 1) % b.length)) !== null) n += 1
    }
  }
  return n
}

function allInside(inner: Poly, outer: Poly): boolean {
  return inner.every((p) => pointInPoly(p, outer))
}

interface Seg {
  a: Pt
  b: Pt
}

function splitRing(ring: Poly, other: Poly): Seg[] {
  const out: Seg[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = at(ring, i)
    const b = at(ring, (i + 1) % ring.length)
    const ts = [0, 1]
    for (let j = 0; j < other.length; j++) {
      const t = intersectT(a, b, at(other, j), at(other, (j + 1) % other.length))
      if (t !== null) ts.push(t)
    }
    ts.sort((x, y) => x - y)
    for (let k = 1; k < ts.length; k++) {
      const t0 = at(ts, k - 1)
      const t1 = at(ts, k)
      out.push({
        a: { x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 },
        b: { x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 }
      })
    }
  }
  return out
}

function midOf(seg: Seg): Pt {
  return { x: (seg.a.x + seg.b.x) / 2, y: (seg.a.y + seg.b.y) / 2 }
}

function stitch(segs: Seg[], path: string): Poly[] {
  const byStart = new Map<string, number[]>()
  segs.forEach((s, i) => {
    const k = key(s.a)
    const list = byStart.get(k)
    if (list) list.push(i)
    else byStart.set(k, [i])
  })
  const used = new Array<boolean>(segs.length).fill(false)
  const rings: Poly[] = []
  for (let seed = 0; seed < segs.length; seed++) {
    if (used[seed]) continue
    const startKey = key((segs[seed] as Seg).a)
    const ring: Poly = []
    let cursor = seed
    let guard = 0
    while (guard++ <= segs.length + 2) {
      const seg = segs[cursor] as Seg
      used[cursor] = true
      ring.push(seg.a)
      const endKey = key(seg.b)
      if (endKey === startKey) break
      const candidates = (byStart.get(endKey) ?? []).filter((i) => !used[i])
      if (candidates.length === 0) {
        fail('E_AUTHORING_BOOL_UNRESOLVED', path, 'edge chain does not close (degenerate or touching input)')
      }
      if (candidates.length > 1)
        fail('E_AUTHORING_BOOL_UNRESOLVED', path, 'node has ' + candidates.length + ' outgoing edges (touching input)')
      cursor = candidates[0] as number
    }
    if (ring.length >= 3 && Math.abs(signedArea(ring)) > 1e-9) rings.push(ring)
  }
  return rings
}

export function formBoolean(input: { op: BooleanOp; a: Poly; b: Poly }): { polygons: Poly[] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_BOOL_INPUT', '/', 'expected an object')
  const { op, a, b } = input
  if (op !== 'union' && op !== 'subtract' && op !== 'intersect') {
    fail('E_AUTHORING_BOOL_OP', '/op', 'op must be union | subtract | intersect')
  }
  for (const [ring, path] of [
    [a, '/a'],
    [b, '/b']
  ] as Array<[Poly, string]>) {
    if (!Array.isArray(ring) || ring.length < 3)
      fail('E_AUTHORING_BOOL_INPUT', path, 'expected a closed ring with at least 3 points')
    if (Math.abs(signedArea(ring)) < 1e-9) fail('E_AUTHORING_BOOL_DEGENERATE', path, 'ring has zero area')
  }
  const aInB = allInside(a, b)
  const bInA = allInside(b, a)
  const crossings = properIntersections(a, b)

  if (op === 'union') {
    if (aInB) return { polygons: [b] }
    if (bInA) return { polygons: [a] }
    if (crossings === 0) return { polygons: [a, b] }
    const segs = [
      ...splitRing(a, b).filter((s) => !pointInPoly(midOf(s), b)),
      ...splitRing(b, a).filter((s) => !pointInPoly(midOf(s), a))
    ]
    const polygons = stitch(segs, '/')
    if (polygons.length === 0) fail('E_AUTHORING_BOOL_UNRESOLVED', '/', 'union produced no ring')
    return { polygons }
  }

  if (op === 'intersect') {
    if (aInB) return { polygons: [a] }
    if (bInA) return { polygons: [b] }
    if (crossings === 0) return { polygons: [] }
    const segs = [
      ...splitRing(a, b).filter((s) => pointInPoly(midOf(s), b)),
      ...splitRing(b, a).filter((s) => pointInPoly(midOf(s), a))
    ]
    return { polygons: stitch(segs, '/') }
  }

  // subtract: a − b
  if (aInB) return { polygons: [] }
  if (bInA) return { polygons: [ensureCCW(a), ensureCCW(b).slice().reverse()] }
  if (crossings === 0) return { polygons: [a] }
  const segs = [
    ...splitRing(a, b).filter((s) => !pointInPoly(midOf(s), b)),
    ...splitRing(b, a)
      .filter((s) => pointInPoly(midOf(s), a))
      .map((s) => ({ a: s.b, b: s.a }))
  ]
  const polygons = stitch(segs, '/')
  if (polygons.length === 0) fail('E_AUTHORING_BOOL_UNRESOLVED', '/', 'subtract produced no ring')
  return { polygons }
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
  summary: '并/差/交；包含与相离走直接分支（挖洞是差集的包含情形），通用相交走切边缝合，失败具名',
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
