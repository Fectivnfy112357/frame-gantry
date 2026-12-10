/**
 * figure.rig —— 比例骨架：由比例参数生成关节位置。
 *
 * 这是「角色」这个词里唯一被引擎拥有的部分：比例与关节，不给一张脸（设计文档 §3.2.7）。
 * 竖直堆叠从脚底往上算，单位是「头高 u」，所以改头身比只改一个数，关节自动重排。
 *
 * 堆叠常数（u 的倍数，自下而上）：脚踝 0.22 / 小腿 1.60 / 大腿 1.78 / 腰 0.62 /
 * 胸 0.92 / 肩 0.44 / 颈 0.20 / 下颌 0.10 / 头 1.00 = 6.88u。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { v } from '../geometry/vec.ts'
import { FormError } from '../geometry/bezier.ts'

export interface RigProportions {
  /** 头高 / 总高（7 头身 = 1/7 ≈ 0.1429） */
  headRatio?: number
  /** 肩宽 / 头高 */
  shoulderWidth?: number
  /** 腰宽 / 头高 */
  waistWidth?: number
  /** 胯宽 / 头高 */
  hipWidth?: number
  /** 头宽 / 头高 */
  headWidth?: number
  /** 肩→腕长 / 头高 */
  armLength?: number
  /** 手臂外张角（度，正值向外） */
  armOut?: number
}

export const DEFAULT_PROPORTIONS: Required<RigProportions> = {
  headRatio: 1 / 7,
  shoulderWidth: 1.5,
  waistWidth: 0.88,
  hipWidth: 1.3,
  headWidth: 0.78,
  armLength: 2.0,
  armOut: 7
}

export interface Rig {
  units: { head: number; total: number }
  joints: Record<string, Vec2>
  parents: Record<string, string | null>
  widths: { head: number; shoulder: number; waist: number; hip: number }
}

const STACK = { ankle: 0.22, calf: 1.6, thigh: 1.78, waist: 0.62, chest: 0.92, shoulder: 0.44, neck: 0.2, chin: 0.1 }

export function rigFromProportions(
  input: RigProportions & { feet: Vec2; totalHeight: number }
): Rig {
  const p = { ...DEFAULT_PROPORTIONS, ...stripUndefined(input) }
  if (!(p.headRatio > 0 && p.headRatio < 0.5)) {
    throw new FormError('E_FIGURE_PROPORTION', 'headRatio must be in (0, 0.5), got ' + String(p.headRatio))
  }
  if (!(input.totalHeight > 0)) {
    throw new FormError('E_FIGURE_PROPORTION', 'totalHeight must be > 0')
  }
  const stackSum =
    STACK.ankle + STACK.calf + STACK.thigh + STACK.waist + STACK.chest + STACK.shoulder + STACK.neck + STACK.chin + 1
  // u 就是头高：headRatio = 1/stackSum(≈1/6.88) 时身高恰好等于 totalHeight，7 头身
  const u = input.totalHeight * p.headRatio
  const cx = input.feet.x
  const y = input.feet.y
  const at = (dy: number, dx = 0): Vec2 => v(cx + dx, y - dy * u)

  const head = u
  const hw = head * p.headWidth
  const sw = head * p.shoulderWidth
  const ww = head * p.waistWidth
  const hipw = head * p.hipWidth

  const joints: Record<string, Vec2> = {}
  const parents: Record<string, string | null> = {}
  const put = (id: string, parent: string | null, pos: Vec2): void => {
    joints[id] = pos
    parents[id] = parent
  }

  put('root', null, v(cx, y))
  put('hip', 'root', at(STACK.ankle + STACK.calf + STACK.thigh))
  put('hipL', 'hip', at(STACK.ankle + STACK.calf + STACK.thigh, -hipw / 2))
  put('hipR', 'hip', at(STACK.ankle + STACK.calf + STACK.thigh, hipw / 2))
  put('kneeL', 'hipL', at(STACK.ankle + STACK.calf, -hipw / 2))
  put('kneeR', 'hipR', at(STACK.ankle + STACK.calf, hipw / 2))
  put('ankleL', 'kneeL', at(STACK.ankle, -hipw / 2))
  put('ankleR', 'kneeR', at(STACK.ankle, hipw / 2))
  put('waist', 'hip', at(STACK.ankle + STACK.calf + STACK.thigh + STACK.waist))
  put('chest', 'waist', at(STACK.ankle + STACK.calf + STACK.thigh + STACK.waist + STACK.chest))
  const shoulderY = STACK.ankle + STACK.calf + STACK.thigh + STACK.waist + STACK.chest + STACK.shoulder
  put('shoulderL', 'chest', at(shoulderY, -sw / 2))
  put('shoulderR', 'chest', at(shoulderY, sw / 2))
  const armOut = (p.armOut * Math.PI) / 180
  const armLen = head * p.armLength
  const shoulderYAbs = y - shoulderY * u
  const along = (k: number, sign: number): Vec2 =>
    v(cx + sign * (sw / 2 + Math.sin(armOut) * armLen * k), shoulderYAbs + Math.cos(armOut) * armLen * k)
  put('elbowL', 'shoulderL', along(0.5, -1))
  put('elbowR', 'shoulderR', along(0.5, 1))
  put('wristL', 'shoulderL', along(1, -1))
  put('wristR', 'shoulderR', along(1, 1))
  put('neck', 'chest', at(shoulderY + STACK.neck))
  put('chin', 'neck', at(shoulderY + STACK.neck + STACK.chin))
  put('head', 'chin', at(shoulderY + STACK.neck + STACK.chin + head / u / 2))

  return { units: { head, total: u * stackSum }, joints, parents, widths: { head: hw, shoulder: sw, waist: ww, hip: hipw } }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {}
  for (const [k, val] of Object.entries(o)) {
    if (val !== undefined) (out as Record<string, unknown>)[k] = val
  }
  return out
}
