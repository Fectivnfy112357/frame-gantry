/**
 * 造型求解包内部共享的类型与取值工具。
 *
 * 单位约定：全部是 design-space 的无量纲数（1 = 设计稿 1 px 或 1 格，由调用方在文档里声明）；
 * 角度在**入参**用度、**内部**用弧度；颜色是 #rrggbb 小写。
 */
import { fail } from './errors.ts'

export interface Pt {
  x: number
  y: number
}

/** 闭合多边形：首尾不重复（隐式闭合）。 */
export type Poly = Pt[]

export interface Box {
  min: [number, number, number]
  max: [number, number, number]
}

export const EPS = 1e-9

/** 带越界检查的取下标：noUncheckedIndexedAccess 下不写这个会到处是 undefined。 */
export function at<T>(items: readonly T[], i: number): T {
  const v = items[i]
  if (v === undefined) fail('E_AUTHORING_INDEX', '/' + i, 'index out of range (length ' + items.length + ')')
  return v
}

export function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

export function requireNumber(v: unknown, path: string, code: string): number {
  if (!isFiniteNumber(v)) fail(code, path, 'expected a finite number, got ' + describe(v))
  return v
}

export function describe(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array(' + v.length + ')'
  return typeof v
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function round(v: number, digits = 6): number {
  const k = Math.pow(10, digits)
  return Math.round(v * k) / k
}

export function deg(radians: number): number {
  return (radians * 180) / Math.PI
}

export function rad(degrees: number): number {
  return (degrees * Math.PI) / 180
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

export function assertPoly(input: unknown, path: string, code: string, min = 3): Poly {
  if (!Array.isArray(input) || input.length < min) {
    fail(code, path, 'expected a polygon with at least ' + min + ' points, got ' + describe(input))
  }
  return input.map((p, i) => {
    if (typeof p !== 'object' || p === null || !isFiniteNumber((p as Pt).x) || !isFiniteNumber((p as Pt).y)) {
      fail(code, path + '/' + i, 'expected {x,y} with finite numbers')
    }
    return { x: (p as Pt).x, y: (p as Pt).y }
  })
}

/** 有向面积（正 = 逆时针）。 */
export function signedArea(poly: Poly): number {
  let s = 0
  for (let i = 0; i < poly.length; i++) {
    const a = at(poly, i)
    const b = at(poly, (i + 1) % poly.length)
    s += a.x * b.y - b.x * a.y
  }
  return s / 2
}

export function ensureCCW(poly: Poly): Poly {
  return signedArea(poly) < 0 ? [...poly].reverse() : poly
}

export function dot(ax: number, ay: number, bx: number, by: number): number {
  return ax * bx + ay * by
}

export function len(x: number, y: number): number {
  return Math.hypot(x, y)
}
