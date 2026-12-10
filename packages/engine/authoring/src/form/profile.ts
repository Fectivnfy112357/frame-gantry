/**
 * form.profile —— 剖面轮廓：「高度 → 半宽」的一串采样 → 闭合光滑外形。
 *
 * 这是把「轮廓」从坐标里解放出来的主入口：作者给的是形状的**走势**（额宽、颧宽、下颌收），
 * 引擎负责左右对称展开、按 frame 归一化落位、把走势插值成一条闭合曲线。
 *
 * 为什么用**单调**三次 Hermite（Fritsch–Carlson）而不是 Catmull-Rom：
 * 「半宽是高度的函数」是这条契约的全部；Catmull-Rom 在急剧收窄处（下颌→下巴）会过冲，
 * 实测下巴点之后轮廓又鼓出 49px、颧骨比剖面宽 28px —— 于是「作者写的形状」和
 * 「渲染出来的形状」不是同一个东西，连裁剪、邻接、尺度判据都跟着错。
 * 单调插值保证：给出的一串半宽之间的极值不会被插值越过去。
 *
 * 两端默认收成尖（半宽 → 0），所以脸的下巴、肩的侧缘自然是收口，不需要额外画封口边。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { at, type Frame } from '../layout/frame.ts'
import { polygonPath } from './shapes.ts'

/** [v, half]：v ∈ [0,1] 沿 frame 高度（0 = 顶），half = frame 宽度的比例。 */
export type RidgePoint = [number, number]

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
  /** 每侧采样数，默认 40（网点 10px 时每条网点行有 6+ 个采样，足够光滑） */
  samples?: number
  /** 两端是否收成尖，默认 true */
  tips?: boolean
}

export interface ProfileResolved {
  path: string
  vSpan: [number, number]
  maxHalf: number
}

export function profilePath(spec: ProfileSpec, frame: Frame): ProfileResolved {
  const ridge = [...spec.ridge].sort((a, b) => a[0] - b[0])
  if (ridge.length < 2) throw new Error('E_FORM_PROFILE: profile needs >= 2 ridge points, got ' + String(ridge.length))
  for (const [v, half] of ridge) {
    if (!Number.isFinite(v) || !Number.isFinite(half)) {
      throw new Error('E_FORM_PROFILE: ridge point (' + String(v) + ',' + String(half) + ') is not finite')
    }
    if (half < 0) throw new Error('E_FORM_PROFILE: half-width must be >= 0, got ' + String(half) + ' at v=' + String(v))
  }
  const center = spec.center ?? 0.5
  const bias = spec.bias ?? 0
  const span = (ridge[ridge.length - 1] as RidgePoint)[0] - (ridge[0] as RidgePoint)[0]
  if (!(span > 0)) throw new Error('E_FORM_PROFILE: ridge spans zero height (all v equal)')

  // 两端收尖：在剖面之外补一个半宽为 0 的点，收口才不是一条平边
  const knots: RidgePoint[] = [...ridge]
  if (spec.tips !== false) {
    const first = knots[0] as RidgePoint
    const last = knots[knots.length - 1] as RidgePoint
    if (first[1] > 0) knots.unshift([first[0] - span * 0.08, 0])
    if (last[1] > 0) knots.push([last[0] + span * 0.08, 0])
  }

  const n = Math.max(8, Math.min(200, spec.samples ?? 40))
  const right: Vec2[] = []
  const left: Vec2[] = []
  for (let i = 0; i <= n; i++) {
    const v = (knots[0] as RidgePoint)[0] + ((knots[knots.length - 1] as RidgePoint)[0] - (knots[0] as RidgePoint)[0]) * (i / n)
    const half = Math.max(0, monotoneAt(knots, v))
    right.push(at(frame, center + bias + half, v))
    left.push(at(frame, center + bias - half, v))
  }
  const loop: Vec2[] = [...right, ...left.reverse()]
  let maxHalf = 0
  for (const [, half] of ridge) maxHalf = Math.max(maxHalf, half)
  return {
    path: polygonPath(loop),
    vSpan: [(ridge[0] as RidgePoint)[0], (ridge[ridge.length - 1] as RidgePoint)[0]],
    maxHalf
  }
}

/**
 * 单调三次 Hermite 求值（Fritsch–Carlson 限幅）。
 * 判据：区间内不越过两端给定的值 —— 这就是「剖面就是轮廓」的全部要求。
 */
export function monotoneAt(knots: readonly RidgePoint[], x: number): number {
  const n = knots.length
  if (n === 0) return 0
  if (n === 1) return (knots[0] as RidgePoint)[1]
  if (x <= (knots[0] as RidgePoint)[0]) return (knots[0] as RidgePoint)[1]
  if (x >= (knots[n - 1] as RidgePoint)[0]) return (knots[n - 1] as RidgePoint)[1]
  let k = 0
  while (k < n - 2 && x > (knots[k + 1] as RidgePoint)[0]) k++
  const p0 = knots[k] as RidgePoint
  const p1 = knots[k + 1] as RidgePoint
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

function slopeAt(knots: readonly RidgePoint[], i: number, _delta: number): number {
  const n = knots.length
  const sec = (a: number): number => {
    const p = knots[a] as RidgePoint
    const q = knots[a + 1] as RidgePoint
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
  // Fritsch–Carlson 限幅：相邻两段的斜率不许把区间推出单调
  const dPrev = i > 0 ? sec(i - 1) : null
  const dNext = i < n - 1 ? sec(i) : null
  if (dPrev !== null && dPrev !== 0) {
    const a = m / dPrev
    if (Math.abs(a) > 3) m = 3 * dPrev
  }
  if (dNext !== null && dNext !== 0) {
    const b = m / dNext
    if (Math.abs(b) > 3) m = 3 * dNext
  }
  return m
}
