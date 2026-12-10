/**
 * form.bezier —— 二次/三次段求值与自适应细分。
 *
 * 细分步数由「控制多边形的长度 / 容差」决定，且结果与调用顺序无关：同一段每次都得到同一串点。
 */
import type { Vec2 } from './vec.ts'
import { dist, lerp2 } from './vec.ts'

export class FormError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'FormError'
    this.code = code
  }
}

/** 三次贝塞尔在 t∈[0,1] 处的点。 */
export function cubicAt(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y }
}

/** 二次贝塞尔在 t∈[0,1] 处的点。 */
export function quadAt(p0: Vec2, p1: Vec2, p2: Vec2, t: number): Vec2 {
  const u = 1 - t
  return { x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y }
}

function segmentsFor(controlLength: number, tolerance: number): number {
  if (!(tolerance > 0)) throw new FormError('E_FORM_TOLERANCE', 'tolerance must be > 0, got ' + String(tolerance))
  const n = Math.ceil(Math.sqrt(controlLength / tolerance) * 2)
  return Math.min(96, Math.max(2, n))
}

/** 三次段自适应细分（含起点，不含终点）。 */
export function flattenCubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, tolerance = 0.6): Vec2[] {
  const control = dist(p0, p1) + dist(p1, p2) + dist(p2, p3)
  const n = segmentsFor(control, tolerance)
  const out: Vec2[] = []
  for (let i = 0; i < n; i++) out.push(cubicAt(p0, p1, p2, p3, i / n))
  return out
}

export function flattenQuad(p0: Vec2, p1: Vec2, p2: Vec2, tolerance = 0.6): Vec2[] {
  const control = dist(p0, p1) + dist(p1, p2)
  const n = segmentsFor(control, tolerance)
  const out: Vec2[] = []
  for (let i = 0; i < n; i++) out.push(quadAt(p0, p1, p2, i / n))
  return out
}
