/**
 * form.path —— 路径数据模型（M/L/C/Q/Z 子集）→ 采样后的（通常闭合的）多边形。
 *
 * 封闭集合：只接受绝对命令 M/L/C/Q/Z 与 H/V。相对命令一律报 E_FORM_PATH_CMD，
 * 因为「小写 m 之后全是相对」是解码顺序依赖的来源，与「一条路径求值结果与调用顺序无关」相冲突。
 *
 * 坐标按 design-space 单位；不提供 px/pt 混用入口（设计文档 §3.2.2 的 units: 'design'）。
 */
import type { Vec2 } from './vec.ts'
import { v } from './vec.ts'
import { FormError, flattenCubic, flattenQuad } from './bezier.ts'

export type PathCommand = 'M' | 'L' | 'H' | 'V' | 'C' | 'Q' | 'Z'

const ARG_COUNT: Record<PathCommand, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, Z: 0 }

export interface PathSeg {
  cmd: PathCommand
  args: number[]
}

const IS_NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/

/** 解析路径串为命令列表。命令字母与数字之间允许无分隔符（SVG 风格）。 */
export function parsePath(d: string): PathSeg[] {
  if (typeof d !== 'string' || d.trim().length === 0) {
    throw new FormError('E_FORM_PATH_EMPTY', 'path data must be a non-empty string')
  }
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)
  if (!tokens) throw new FormError('E_FORM_PATH_EMPTY', 'path data has no tokens')
  const segs: PathSeg[] = []
  let i = 0
  while (i < tokens.length) {
    const head = tokens[i] as string
    if (!/^[A-Za-z]$/.test(head)) {
      throw new FormError('E_FORM_PATH_SYNTAX', 'expected a command letter at token ' + String(i) + ', got "' + head + '"')
    }
    if (head !== head.toUpperCase()) {
      throw new FormError('E_FORM_PATH_CMD', 'relative command "' + head + '" is not in the closed set (M/L/H/V/C/Q/Z)')
    }
    const cmd = head as PathCommand
    if (!(cmd in ARG_COUNT)) {
      throw new FormError('E_FORM_PATH_CMD', 'command "' + cmd + '" is not in the closed set (M/L/H/V/C/Q/Z)')
    }
    i++
    const need = ARG_COUNT[cmd]
    if (need === 0) {
      segs.push({ cmd, args: [] })
      continue
    }
    const args: number[] = []
    while (args.length < need) {
      const tok = tokens[i]
      if (tok === undefined || !IS_NUMBER.test(tok)) {
        throw new FormError('E_FORM_PATH_ARGS', 'command ' + cmd + ' needs ' + String(need) + ' numbers')
      }
      args.push(Number(tok))
      i++
    }
    segs.push({ cmd, args })
  }
  return segs
}

/**
 * 路径级仿射重映射：点 → 点。H/V 会被展开成 L（水平/垂直线在一般映射下不再水平/垂直），
 * C/Q 的控制点一起映射，所以镜像与阵列不会把曲线压成折线。
 *
 * 与 transformPolygon 的分工：那个吃**已经采样过的多边形**（骨架变换用），
 * 这个吃**路径串**（镜像、阵列这些作者级展开用），曲线保持原样。
 */
export function remapPath(d: string, fn: (p: Vec2) => Vec2, digits = 3): string {
  const segs = parsePath(d)
  const out: string[] = []
  const fmt = (n: number): string => String(Math.round(n * Math.pow(10, digits)) / Math.pow(10, digits))
  let cur = v(0, 0)
  for (const s of segs) {
    const a = s.args
    switch (s.cmd) {
      case 'M': {
        cur = v(a[0] as number, a[1] as number)
        const p = fn(cur)
        out.push('M ' + fmt(p.x) + ' ' + fmt(p.y))
        break
      }
      case 'L': {
        cur = v(a[0] as number, a[1] as number)
        const p = fn(cur)
        out.push('L ' + fmt(p.x) + ' ' + fmt(p.y))
        break
      }
      case 'H': {
        cur = v(a[0] as number, cur.y)
        const p = fn(cur)
        out.push('L ' + fmt(p.x) + ' ' + fmt(p.y))
        break
      }
      case 'V': {
        cur = v(cur.x, a[0] as number)
        const p = fn(cur)
        out.push('L ' + fmt(p.x) + ' ' + fmt(p.y))
        break
      }
      case 'C': {
        cur = v(a[4] as number, a[5] as number)
        const p1 = fn(v(a[0] as number, a[1] as number))
        const p2 = fn(v(a[2] as number, a[3] as number))
        const p3 = fn(cur)
        out.push('C ' + [p1.x, p1.y, p2.x, p2.y, p3.x, p3.y].map(fmt).join(' '))
        break
      }
      case 'Q': {
        cur = v(a[2] as number, a[3] as number)
        const p1 = fn(v(a[0] as number, a[1] as number))
        const p2 = fn(cur)
        out.push('Q ' + [p1.x, p1.y, p2.x, p2.y].map(fmt).join(' '))
        break
      }
      case 'Z':
        out.push('Z')
        break
    }
  }
  return out.join(' ')
}

/** 镜像到一条竖轴：2·axisX − x。mirror 的唯一实现。 */
export function mirrorPathX(d: string, axisX: number): string {
  return remapPath(d, (p) => ({ x: 2 * axisX - p.x, y: p.y }))
}

/** 平移（阵列展开用）。 */
export function translatePath(d: string, dx: number, dy: number): string {
  return remapPath(d, (p) => ({ x: p.x + dx, y: p.y + dy }))
}

export interface Polygon {
  points: Vec2[]
  closed: boolean
}

/**
 * 路径 → 多边形点列。
 * 闭合判定：末段是 Z，或首尾点距离 <= tolerance。
 */
export function pathToPolygon(d: string, opts: { tolerance?: number } = {}): Polygon {
  const tolerance = opts.tolerance ?? 0.6
  const segs = parsePath(d)
  const points: Vec2[] = []
  let cur = v(0, 0)
  let start = v(0, 0)
  let closed = false
  for (const seg of segs) {
    switch (seg.cmd) {
      case 'M':
        cur = v(seg.args[0] as number, seg.args[1] as number)
        start = cur
        points.push(cur)
        break
      case 'L':
        cur = v(seg.args[0] as number, seg.args[1] as number)
        points.push(cur)
        break
      case 'H':
        cur = v(seg.args[0] as number, cur.y)
        points.push(cur)
        break
      case 'V':
        cur = v(cur.x, seg.args[0] as number)
        points.push(cur)
        break
      case 'C': {
        const p1 = v(seg.args[0] as number, seg.args[1] as number)
        const p2 = v(seg.args[2] as number, seg.args[3] as number)
        const p3 = v(seg.args[4] as number, seg.args[5] as number)
        for (const p of flattenCubic(cur, p1, p2, p3, tolerance)) points.push(p)
        cur = p3
        points.push(cur)
        break
      }
      case 'Q': {
        const p1 = v(seg.args[0] as number, seg.args[1] as number)
        const p2 = v(seg.args[2] as number, seg.args[3] as number)
        for (const p of flattenQuad(cur, p1, p2, tolerance)) points.push(p)
        cur = p2
        points.push(cur)
        break
      }
      case 'Z':
        closed = true
        cur = start
        break
    }
  }
  if (!closed && points.length > 1) {
    const first = points[0] as Vec2
    const last = points[points.length - 1] as Vec2
    if (Math.hypot(first.x - last.x, first.y - last.y) <= tolerance) {
      closed = true
      points.pop()
    }
  }
  return { points: dedupe(points), closed }
}

function dedupe(points: Vec2[]): Vec2[] {
  const out: Vec2[] = []
  for (const p of points) {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(prev.x - p.x, prev.y - p.y) > 1e-9) out.push(p)
  }
  return out
}

/** 路径串的闭合预检（checkDoc 的「轮廓闭合」项）。 */
export function checkClosed(d: string, tolerance = 0.6): { closed: boolean; detail: string } {
  const poly = pathToPolygon(d, { tolerance })
  if (!poly.closed) return { closed: false, detail: 'path is not closed: last command must be Z or endpoint must equal start' }
  if (poly.points.length < 3) return { closed: false, detail: 'closed path needs at least 3 distinct points, got ' + String(poly.points.length) }
  return { closed: true, detail: 'ok' }
}

/** 变换：先行缩放/旋转、再平移（rigid + uniform scale）。 */
export function transformPolygon(
  poly: Polygon,
  t: { tx: number; ty: number; rot: number; scale?: number; mirrorX?: boolean }
): Polygon {
  const k = t.scale ?? 1
  const c = Math.cos(t.rot)
  const s = Math.sin(t.rot)
  const mx = t.mirrorX ? -1 : 1
  return {
    closed: poly.closed,
    points: poly.points.map((p) => ({
      x: t.tx + (p.x * mx * c - p.y * s) * k,
      y: t.ty + (p.x * mx * s + p.y * c) * k
    }))
  }
}

/** 反向变换（把世界点拉回部件本地坐标系，附件偏移用）。 */
export function inverseTransformPoint(
  p: Vec2,
  t: { tx: number; ty: number; rot: number; scale?: number }
): Vec2 {
  const k = t.scale ?? 1
  const c = Math.cos(-t.rot)
  const s = Math.sin(-t.rot)
  const dx = p.x - t.tx
  const dy = p.y - t.ty
  return { x: (dx * c - dy * s) / k, y: (dx * s + dy * c) / k }
}

/**
 * 轮廓按格吸附：把多边形的每个顶点并到最近的格线，并按 L 形补角。
 *
 * 为什么要有它：作者的路径是 design 坐标手写的，画面只存在于格子上——顶点落在格线之间时，
 * 相邻两格谁属谁全看相位。吸附之后边界只有「整格」，格归属不再随相位抖动。
 * 这是形状表达的能力，不是后处理：吸附后的多边形可以直接当 geometry 用。
 */
export function snapPolygonToGrid(poly: Polygon, cell: number, anchor: [number, number] = [0, 0]): Polygon {
  if (!(cell > 0)) throw new FormError('E_PATH_SNAP', 'cell must be > 0, got ' + String(cell))
  const snap = (v: number, o: number): number => o + Math.round((v - o) / cell) * cell
  // 先按 <=cell/2 加密：长边只挪两个端点会把形状削掉一大块（实测 IoU 0.32），
  // 加密后吸附只影响边界附近半格
  const dense: Array<{ x: number; y: number }> = []
  const raw = poly.points
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i] as { x: number; y: number }
    const b = raw[(i + 1) % raw.length] as { x: number; y: number }
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (cell / 2)))
    for (let k = 0; k < n; k++) dense.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  const pts = dense.map((pt) => ({ x: snap(pt.x, anchor[0]), y: snap(pt.y, anchor[1]) }))
  const out: Array<{ x: number; y: number }> = []
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i] as { x: number; y: number }
    const b = pts[(i + 1) % pts.length] as { x: number; y: number }
    out.push(a)
    // 两个坐标都变了就补一个 L 角，保证每条边都是轴向的
    if (a.x !== b.x && a.y !== b.y) out.push({ x: b.x, y: a.y })
  }
  return { ...poly, points: out }
}
