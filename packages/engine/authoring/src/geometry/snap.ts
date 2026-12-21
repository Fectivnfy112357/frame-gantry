/**
 * fitAnchors 按锚点预算拟合轮廓。snapPolygonToGrid 先把长边加密到半格以内，
 * 再吸附到格线并补直角，避免只挪动顶点时切掉大块剪影。
 * 反例（不做加密）由 `densifyFirst=false` 打开，专供「不做贴格吸附必红」的判据。
 */
import { fail } from '../errors.ts'
import { at, dist, type Poly, type Pt } from '../types.ts'
import { dedupe, pointInPoly, polylineLength } from './geom.ts'

function roundTo(v: number, cell: number): number {
  return Math.round(v / cell) * cell
}

/** 沿每条边按 maxStep 插入点；隐式闭合。 */
export function densify(points: Poly, maxStep: number): Poly {
  const out: Poly = []
  const n = points.length
  for (let i = 0; i < n; i++) {
    const a = at(points, i)
    const b = at(points, (i + 1) % n)
    out.push(a)
    const L = dist(a, b)
    const steps = Math.max(1, Math.ceil(L / maxStep))
    if (!Number.isSafeInteger(steps) || out.length + steps - 1 > 0xffffffff)
      fail('E_AUTHORING_SNAP_CELL', '/snap/cell', 'grid resolution exceeds the representable point count')
    for (let k = 1; k < steps; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps })
    }
  }
  return out
}

/** 补 L 角：相邻两点在两个轴上都不相等时，插一个拐点；拐点选「与原轮廓同侧」的那一个。 */
function insertCorners(points: Poly, reference: readonly Pt[]): Poly {
  const out: Poly = []
  const n = points.length
  for (let i = 0; i < n; i++) {
    const a = at(points, i)
    const b = at(points, (i + 1) % n)
    out.push(a)
    if (a.x !== b.x && a.y !== b.y) {
      const c1 = { x: b.x, y: a.y }
      const c2 = { x: a.x, y: b.y }
      const m1 = { x: (a.x + c1.x) / 2, y: (a.y + c1.y) / 2 }
      const m2 = { x: (a.x + c2.x) / 2, y: (a.y + c2.y) / 2 }
      const in1 = pointInPoly(m1, reference)
      const in2 = pointInPoly(m2, reference)
      if (in1 === in2) {
        // 两侧都在（或都不在）原轮廓里：取更靠近原轮廓的点，平手时偏好 c1
        // 单次贴格的候选通常很少，直接比较原顶点，避免构造索引或展开长数组。
        let d1 = Infinity,
          d2 = Infinity
        for (const p of reference) {
          d1 = Math.min(d1, dist(p, c1))
          d2 = Math.min(d2, dist(p, c2))
        }
        out.push(d2 + 1e-9 < d1 ? c2 : c1)
      } else {
        out.push(in1 ? c1 : c2)
      }
    }
  }
  return out
}

export function snapPolygonToGrid(poly: Poly, cell: number, densifyFirst = true): Poly {
  if (!Number.isFinite(cell) || cell <= 0)
    fail('E_AUTHORING_SNAP_CELL', '/snap/cell', 'cell must be a positive finite number')
  const reference = poly
  const ring = densifyFirst ? densify(poly, cell / 2) : poly
  const snapped: Poly = ring.map((p) => ({ x: roundTo(p.x, cell), y: roundTo(p.y, cell) }))
  const deduped = dedupe(snapped)
  if (deduped.length > 1) {
    const first = at(deduped, 0)
    const last = at(deduped, deduped.length - 1)
    if (first.x === last.x && first.y === last.y) deduped.pop()
  }
  const withCorners = dedupe(insertCorners(deduped, reference))
  if (withCorners.length < 3) {
    fail('E_AUTHORING_SNAP_DEGENERATE', '/snap', 'polygon collapsed to fewer than 3 grid points (cell ' + cell + ')')
  }
  return withCorners
}

/** Douglas–Peucker（闭合环：先转到离质心最远的点，避免接缝切在最复杂的地方）。 */
function runDP(open: readonly Pt[], epsilon: number): Poly {
  const keep = new Array<boolean>(open.length).fill(false)
  keep[0] = true
  keep[open.length - 1] = true
  const stack: Array<[number, number]> = [[0, open.length - 1]]
  while (stack.length > 0) {
    const [lo, hi] = stack.pop() as [number, number]
    const a = at(open, lo)
    const b = at(open, hi)
    let best = -1
    let bestDist = -1
    for (let i = lo + 1; i < hi; i++) {
      const p = at(open, i)
      const dx = b.x - a.x
      const dy = b.y - a.y
      const L = Math.hypot(dx, dy)
      const d = L < 1e-12 ? dist(p, a) : Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / L
      if (d > bestDist) {
        bestDist = d
        best = i
      }
    }
    if (best > 0 && bestDist > epsilon) {
      keep[best] = true
      stack.push([lo, best], [best, hi])
    }
  }
  const out: Poly = []
  open.forEach((p, i) => {
    if (keep[i]) out.push(p)
  })
  return out
}

/** 把参考轮廓压到锚点预算内：二分 epsilon，取「不超过预算」的最小 epsilon。 */
export function fitAnchors(contour: Poly, maxAnchors: number): Poly {
  if (!Array.isArray(contour) || contour.length < 8) {
    fail(
      'E_AUTHORING_SPLINE_CONTOUR',
      '/fit/contour',
      'fit needs a contour with at least 8 points, got ' + (Array.isArray(contour) ? contour.length : typeof contour)
    )
  }
  if (!Number.isInteger(maxAnchors) || maxAnchors < 3) {
    fail('E_AUTHORING_SPLINE_ANCHORS', '/fit/maxAnchors', 'maxAnchors must be an integer >= 3')
  }
  let cx = 0
  let cy = 0
  for (const p of contour) {
    cx += p.x
    cy += p.y
  }
  cx /= contour.length
  cy /= contour.length
  let start = 0
  let best = -1
  contour.forEach((p, i) => {
    const d = Math.hypot(p.x - cx, p.y - cy)
    if (d > best) {
      best = d
      start = i
    }
  })
  const ring: Poly = []
  for (let i = 0; i < contour.length; i++) ring.push(at(contour, (start + i) % contour.length))
  const open: Poly = [...ring, at(ring, 0)]
  const span = open.reduce((v, p) => Math.max(v, Math.hypot(p.x - cx, p.y - cy)), 0) * 2

  let lo = 0
  let hi = span > 0 ? span : 1
  let current = runDP(open, 0)
  if (current.length - 1 <= maxAnchors) return current.slice(0, -1)
  for (let it = 0; it < 48; it++) {
    const eps = (lo + hi) / 2
    const anchors = runDP(open, eps)
    if (anchors.length - 1 <= maxAnchors) {
      hi = eps
      current = anchors
    } else {
      lo = eps
    }
    if (hi - lo < 1e-9) break
  }
  const result = current.slice(0, -1)
  if (result.length > maxAnchors) {
    fail(
      'E_AUTHORING_SPLINE_ANCHORS',
      '/fit/maxAnchors',
      'contour needs ' + result.length + ' anchors, budget is ' + maxAnchors
    )
  }
  return result
}

/** Cardinal 样条的切线系数为 (1−tension)/2，张力 1 时每段退为直线。 */
export function catmullRom(points: Poly, opts: { tension?: number; closed?: boolean; segments?: number } = {}): Poly {
  const tension = opts.tension ?? 0.5
  const closed = opts.closed === true
  const segments = opts.segments ?? 12
  if (!Number.isFinite(tension) || tension < 0 || tension > 1) {
    fail('E_AUTHORING_SPLINE_TENSION', '/tension', 'tension must be within [0,1]')
  }
  if (
    !Number.isInteger(segments) ||
    segments < 1 ||
    segments * (points.length - (closed ? 0 : 1)) + (closed ? 0 : 1) > 0xffffffff
  )
    fail('E_AUTHORING_SPLINE_SEGMENTS', '/segments', 'segments must be a positive integer')
  const n = points.length
  if (n < 2) fail('E_AUTHORING_SPLINE_INPUT', '/points', 'spline needs at least 2 points')
  const pick = (i: number): Pt => at(points, closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)))
  const out: Poly = []
  const spans = closed ? n : n - 1
  const s = 1 - tension
  for (let i = 0; i < spans; i++) {
    const p0 = pick(i - 1)
    const p1 = pick(i)
    const p2 = pick(i + 1)
    const p3 = pick(i + 2)
    const m1 = { x: (s * (p2.x - p0.x)) / 2, y: (s * (p2.y - p0.y)) / 2 }
    const m2 = { x: (s * (p3.x - p1.x)) / 2, y: (s * (p3.y - p1.y)) / 2 }
    for (let k = 0; k < segments; k++) {
      const t = k / segments
      const t2 = t * t
      const t3 = t2 * t
      const h00 = 2 * t3 - 3 * t2 + 1
      const h10 = t3 - 2 * t2 + t
      const h01 = -2 * t3 + 3 * t2
      const h11 = t3 - t2
      out.push({
        x: h00 * p1.x + h10 * m1.x + h01 * p2.x + h11 * m2.x,
        y: h00 * p1.y + h10 * m1.y + h01 * p2.y + h11 * m2.y
      })
    }
  }
  if (!closed) out.push(pick(n - 1))
  return dedupe(out)
}

/** 供 诊断读数：两个多边形面积的交并比不在这里算（测试用格心覆盖；见 tests/unit/authoring）。 */
export function contourLength(contour: readonly Pt[], closed = true): number {
  return polylineLength(contour, closed)
}
