/**
 * form.profile —— 剖面轮廓：「高度 → 半宽」的一串采样 → 闭合光滑外形。
 *
 * 这是把「轮廓」从坐标里解放出来的主入口：作者给的是形状的**走势**（额宽、颧宽、下颌收），
 * 引擎负责展开成左右两条边、按 frame 归一化落位、把走势插值成一条闭合曲线。
 *
 * 三条判据：
 *   · 左右可以给**不同**的半宽（ridge 第三项）：侧脸、歪头、下颌不对称都靠它；
 *     不给就左右相同——这是最常见的用法，也是默认。
 *   · 用**单调**三次 Hermite（Fritsch–Carlson）而不是 Catmull-Rom：Catmull-Rom 在急剧
 *     收窄处（下颌→下巴）会过冲，实测下巴点之后轮廓又鼓出 49px、颧骨比剖面宽 28px，
 *     于是「作者写的形状」和「渲染出来的形状」不是同一个东西。
 *   · 两端默认收成尖（半宽 → 0），所以下巴、肩的侧缘自然收口，不需要额外画封口边。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { at, type Frame } from '../layout/frame.ts'
import { polygonPath } from './shapes.ts'

/**
 * [v, halfRight, halfLeft?]：
 *   v ∈ [0,1] 沿 frame 高度（0 = 顶），half 是 frame 宽度的比例；
 *   只给两个数时左右相同。
 */
export type RidgePoint = [number, number] | [number, number, number]

/** 单侧插值用的节点（[高度, 半宽]）。 */
type Knot = [number, number]

export interface ProfileSpec {
  kind: 'profile'
  /** 坐标系：某个已声明部件的包围盒 */
  frame: string
  /** 中轴位置（u），默认 0.5 */
  center?: number
  /** 剖面采样点，按 v 升序；至少 2 个 */
  ridge: readonly RidgePoint[]
  /** 中轴整体平移（frame 宽的比例）：侧脸、歪头都用它，不需要改剖面 */
  bias?: number
  /** 每侧采样数，默认 40 */
  samples?: number
  /** 两端是否收成尖，默认 true */
  tips?: boolean
}

export interface ProfileResolved {
  path: string
  vSpan: [number, number]
  maxHalf: number
  /** 左右是否不同（诊断用：侧脸要显式给，别指望它自己歪） */
  asymmetric: boolean
}

export function profilePath(spec: ProfileSpec, frame: Frame): ProfileResolved {
  const ridge = [...spec.ridge].sort((a, b) => (a[0] as number) - (b[0] as number))
  if (ridge.length < 2) throw new Error('E_FORM_PROFILE: profile needs >= 2 ridge points, got ' + String(ridge.length))
  let asymmetric = false
  const rightKnots: Knot[] = []
  const leftKnots: Knot[] = []
  for (const r of ridge) {
    const v = r[0]
    const hr = r[1]
    const hl = r.length > 2 ? (r[2] as number) : hr
    if (!Number.isFinite(v) || !Number.isFinite(hr) || !Number.isFinite(hl)) {
      throw new Error('E_FORM_PROFILE: ridge point (' + String(v) + ',' + String(hr) + ',' + String(hl) + ') is not finite')
    }
    if (hr < 0 || hl < 0) throw new Error('E_FORM_PROFILE: half-width must be >= 0, got (' + String(hr) + ',' + String(hl) + ') at v=' + String(v))
    if (Math.abs(hr - hl) > 1e-9) asymmetric = true
    rightKnots.push([v, hr])
    leftKnots.push([v, hl])
  }
  const center = spec.center ?? 0.5
  const bias = spec.bias ?? 0
  const span = (ridge[ridge.length - 1] as RidgePoint)[0] - (ridge[0] as RidgePoint)[0]
  if (!(span > 0)) throw new Error('E_FORM_PROFILE: ridge spans zero height (all v equal)')

  if (spec.tips !== false) {
    const d = span * 0.08
    if ((rightKnots[0] as Knot)[1] > 0) rightKnots.unshift([(rightKnots[0] as Knot)[0] - d, 0])
    if ((rightKnots[rightKnots.length - 1] as Knot)[1] > 0) rightKnots.push([(rightKnots[rightKnots.length - 1] as Knot)[0] + d, 0])
    if ((leftKnots[0] as Knot)[1] > 0) leftKnots.unshift([(leftKnots[0] as Knot)[0] - d, 0])
    if ((leftKnots[leftKnots.length - 1] as Knot)[1] > 0) leftKnots.push([(leftKnots[leftKnots.length - 1] as Knot)[0] + d, 0])
  }

  const n = Math.max(8, Math.min(200, spec.samples ?? 40))
  const v0 = (rightKnots[0] as Knot)[0]
  const v1 = (rightKnots[rightKnots.length - 1] as Knot)[0]
  const right: Vec2[] = []
  const left: Vec2[] = []
  for (let i = 0; i <= n; i++) {
    const v = v0 + (v1 - v0) * (i / n)
    const hr = Math.max(0, monotoneAt(rightKnots, v))
    const hl = Math.max(0, monotoneAt(leftKnots, v))
    right.push(at(frame, center + bias + hr, v))
    left.push(at(frame, center + bias - hl, v))
  }
  let maxHalf = 0
  for (const r of ridge) maxHalf = Math.max(maxHalf, r[1] as number)
  return {
    path: polygonPath([...right, ...left.reverse()]),
    vSpan: [(ridge[0] as RidgePoint)[0], (ridge[ridge.length - 1] as RidgePoint)[0]],
    maxHalf,
    asymmetric
  }
}

/** 单调三次 Hermite 求值（Fritsch–Carlson 限幅）：区间内不越过两端给定的值。 */
export function monotoneAt(knots: readonly Knot[], x: number): number {
  const n = knots.length
  if (n === 0) return 0
  if (n === 1) return (knots[0] as Knot)[1]
  if (x <= (knots[0] as Knot)[0]) return (knots[0] as Knot)[1]
  if (x >= (knots[n - 1] as Knot)[0]) return (knots[n - 1] as Knot)[1]
  let k = 0
  while (k < n - 2 && x > (knots[k + 1] as Knot)[0]) k++
  const p0 = knots[k] as Knot
  const p1 = knots[k + 1] as Knot
  const h = p1[0] - p0[0]
  if (!(h > 0)) return p0[1]
  const delta = (p1[1] - p0[1]) / h
  const m0 = slopeAt(knots, k, delta)
  const m1 = slopeAt(knots, k + 1, delta)
  const t = (x - p0[0]) / h
  const t2 = t * t
  const t3 = t2 * t
  const h00 = 2 * t3 - 3 * t2 + 1
  const h10 = t3 - 2 * t2 + t
  const h01 = -2 * t3 + 3 * t2
  const h11 = t3 - t2
  return h00 * p0[1] + h10 * h * m0 + h01 * p1[1] + h11 * h * m1
}

function slopeAt(knots: readonly Knot[], i: number, _delta: number): number {
  const n = knots.length
  const sec = (a: number): number => {
    const p = knots[a] as Knot
    const q = knots[a + 1] as Knot
    return (q[1] - p[1]) / (q[0] - p[0])
  }
  let m: number
  if (i === 0) m = sec(0)
  else if (i === n - 1) m = sec(n - 2)
  else {
    const d0 = sec(i - 1)
    const d1 = sec(i)
    if (d0 * d1 <= 0) m = 0
    else m = (d0 + d1) / 2
  }
  const dPrev = i > 0 ? sec(i - 1) : null
  const dNext = i < n - 1 ? sec(i) : null
  if (dPrev !== null && dPrev !== 0 && Math.abs(m / dPrev) > 3) m = 3 * dPrev
  if (dNext !== null && dNext !== 0 && Math.abs(m / dNext) > 3) m = 3 * dNext
  return m
}
