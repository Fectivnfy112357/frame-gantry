/**
 * field.value —— 程序化音调场（可组合）。
 *
 * 设计文档 §3.1.1 声明过 field.value（octaves / lacunarity，纯函数），这里实现最小可用集：
 * constant / linear / radial / noise(value noise) / combine(add,mul,min,max,over)。
 *
 * 纯函数：evalField(spec, x, y) 只吃坐标与参数，不读墙钟、不攒状态。
 * 输出一律 0..1，便于与 ramp 档位、网点墨量直接相乘。
 */

import type { FieldSpec } from '../../schema/src/authoring-docs.ts'

export type { FieldSpec }

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export function evalField(spec: FieldSpec, x: number, y: number): number {
  switch (spec.kind) {
    case 'constant':
      return clamp01(spec.value)
    case 'linear': {
      const [x0, y0] = spec.from
      const [x1, y1] = spec.to
      const dx = x1 - x0
      const dy = y1 - y0
      const len2 = dx * dx + dy * dy
      const t = len2 === 0 ? 0 : clamp01(((x - x0) * dx + (y - y0) * dy) / len2)
      return clamp01(spec.a + (spec.b - spec.a) * t)
    }
    case 'radial': {
      const d = Math.hypot(x - spec.center[0], y - spec.center[1]) / Math.max(1e-6, spec.radius)
      let t: number
      switch (spec.falloff ?? 'smooth') {
        case 'linear':
          t = clamp01(1 - d)
          break
        case 'inverse':
          t = clamp01(1 / (1 + d * d * 4))
          break
        default:
          t = clamp01(1 - d * d) // 平滑衰减（不是高斯，但足够软且便宜）
      }
      return clamp01(spec.a + (spec.b - spec.a) * t)
    }
    case 'noise': {
      const octaves = Math.max(1, Math.floor(spec.octaves ?? 3))
      let freq = 1 / Math.max(1e-6, spec.scale)
      let amp = 1
      let sum = 0
      let norm = 0
      for (let o = 0; o < octaves; o++) {
        let v = valueNoise(x * freq, y * freq, spec.seed + o * 101)
        if (spec.ridged) v = 1 - Math.abs(v * 2 - 1)
        sum += v * amp
        norm += amp
        amp *= 0.5
        freq *= spec.lacunarity ?? 2
      }
      const n = norm > 0 ? sum / norm : 0
      return clamp01((spec.a ?? 0) + ((spec.b ?? 1) - (spec.a ?? 0)) * n)
    }
    case 'combine': {
      if (spec.items.length === 0) return 0
      let acc = evalField(spec.items[0] as FieldSpec, x, y)
      for (let i = 1; i < spec.items.length; i++) {
        const v = evalField(spec.items[i] as FieldSpec, x, y)
        switch (spec.op) {
          case 'add':
            acc = acc + v
            break
          case 'mul':
            acc = acc * v
            break
          case 'min':
            acc = Math.min(acc, v)
            break
          case 'max':
            acc = Math.max(acc, v)
            break
          case 'over':
            acc = acc + (1 - acc) * v
            break
        }
      }
      return clamp01(acc)
    }
  }
}

/** 确定性 value noise：整数格点哈希 + 平滑插值。同一坐标在任何时刻取到同一值。 */
function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash01(xi, yi, seed)
  const b = hash01(xi + 1, yi, seed)
  const c = hash01(xi, yi + 1, seed)
  const d = hash01(xi + 1, yi + 1, seed)
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v
}

function hash01(ix: number, iy: number, seed: number): number {
  let h = (ix | 0) * 374761393 + (iy | 0) * 668265263 + (seed | 0) * 2246822519
  h = (h ^ (h >>> 13)) >>> 0
  h = Math.imul(h, 1274126177) >>> 0
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** 把场烘成一张宽度 x 高度的灰度表（判据与调试用；不是渲染路径）。 */
export function sampleField(spec: FieldSpec, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) out[y * width + x] = evalField(spec, x + 0.5, y + 0.5)
  }
  return out
}
