/**
 * field.value / field.flow —— 程序化标量场与它的流方向（adapter 级，§4.3 C3）。
 *
 * 这两个函数是 **demo 未验证项**：验证分支只做了声明与最小实现方向的记录，
 * 没有在复刻任务里用过。本版按「纯函数 + 整数格点 + 平滑插值」落地并配单测，
 * 但不据此宣称它们能表达形体明暗（那要等 P4 的求解函数）。
 *
 * 约束：只吃坐标与参数，不读墙钟、不用 rng、不留跨调用状态；
 * 同 (spec, x, y) 任意时刻同值（乱序取点与顺序填充一致）。
 */

export interface FieldSpec {
  /** 整数种子；同一 seed 给出同一个场 */
  seed?: number
  /** 基础频率（每单位坐标的格点数），默认 1 */
  scale?: number
  /** 叠加层数（>=1），默认 1 */
  octaves?: number
  /** 每层频率倍率，默认 2 */
  lacunarity?: number
  /** 每层幅度衰减，默认 0.5 */
  gain?: number
}

export class FieldError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'FieldError'
    this.code = code
  }
}

function hash2(x: number, y: number, seed: number): number {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (seed | 0) * 1442695041
  h = (h ^ (h >>> 13)) * 1274126177
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967295
}

const smooth = (t: number): number => t * t * (3 - 2 * t)

function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = smooth(x - x0)
  const fy = smooth(y - y0)
  const a = hash2(x0, y0, seed)
  const b = hash2(x0 + 1, y0, seed)
  const c = hash2(x0, y0 + 1, seed)
  const d = hash2(x0 + 1, y0 + 1, seed)
  const top = a + (b - a) * fx
  const bottom = c + (d - c) * fx
  return top + (bottom - top) * fy
}

function checkSpec(spec: FieldSpec): Required<FieldSpec> {
  const out = {
    seed: spec.seed ?? 0,
    scale: spec.scale ?? 1,
    octaves: spec.octaves ?? 1,
    lacunarity: spec.lacunarity ?? 2,
    gain: spec.gain ?? 0.5
  }
  if (!Number.isFinite(out.scale) || out.scale <= 0) {
    throw new FieldError('E_FIELD_SCALE', 'scale must be a positive number, got ' + String(out.scale))
  }
  if (!Number.isInteger(out.octaves) || out.octaves < 1 || out.octaves > 8) {
    throw new FieldError('E_FIELD_OCTAVES', 'octaves must be an integer within [1,8], got ' + String(out.octaves))
  }
  if (!Number.isFinite(out.lacunarity) || out.lacunarity <= 1) {
    throw new FieldError('E_FIELD_LACUNARITY', 'lacunarity must be > 1, got ' + String(out.lacunarity))
  }
  if (!(out.gain > 0 && out.gain <= 1)) {
    throw new FieldError('E_FIELD_GAIN', 'gain must be within (0,1], got ' + String(out.gain))
  }
  return out
}

/** field.value：多倍频值噪声，归一化到 [0,1]。 */
export function fieldValue(spec: FieldSpec, x: number, y: number): number {
  const s = checkSpec(spec)
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new FieldError('E_FIELD_COORD', 'x/y must be finite, got (' + String(x) + ',' + String(y) + ')')
  }
  let sum = 0
  let amp = 1
  let norm = 0
  let freq = s.scale
  for (let o = 0; o < s.octaves; o++) {
    sum += valueNoise(x * freq, y * freq, s.seed + o * 101) * amp
    norm += amp
    amp *= s.gain
    freq *= s.lacunarity
  }
  return norm === 0 ? 0 : sum / norm
}

export interface FlowVector {
  /** 单位方向（场的梯度，指向上坡） */
  dx: number
  dy: number
  /** 梯度长度（0 = 平坦区） */
  length: number
  /** 方向角（弧度，atan2(dy,dx)） */
  angle: number
}

/**
 * field.flow：fieldValue 的梯度方向（中心差分）。
 * 平坦区返回 (0,0,0,0) 而不是 NaN——NaN 会让下游的归一化静默产出 undefined 像素。
 */
export function fieldFlow(spec: FieldSpec, x: number, y: number, eps = 0.5): FlowVector {
  if (!Number.isFinite(eps) || eps <= 0) {
    throw new FieldError('E_FIELD_EPS', 'eps must be a positive number, got ' + String(eps))
  }
  const dx = fieldValue(spec, x + eps, y) - fieldValue(spec, x - eps, y)
  const dy = fieldValue(spec, x, y + eps) - fieldValue(spec, x, y - eps)
  const length = Math.sqrt(dx * dx + dy * dy)
  if (length === 0) return { dx: 0, dy: 0, length: 0, angle: 0 }
  return { dx: dx / length, dy: dy / length, length, angle: Math.atan2(dy, dx) }
}
