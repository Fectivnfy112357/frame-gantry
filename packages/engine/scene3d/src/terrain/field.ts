import { hash2 } from '../noise-hash.ts'
import type { TerrainSpec } from '../scene-doc.ts'

export function terrainPreparationInput({ segments, seed, heightScale }: TerrainSpec) {
  return { segments, seed, heightScale }
}

// ---------------------------------------------------------------------------
// 确定性噪声：整数哈希 + 双线性平滑插值。纯 JS、无 Math.random、无墙钟。
// ---------------------------------------------------------------------------

function smooth(t: number): number {
  return t * t * (3 - 2 * t)
}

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

/**
 * 高度数组：**物理与渲染共用的那一份**。返回值归一化到 [0,1] 后乘 heightScale。
 * 采样口径：网格顶点 (ix,iy) ↔ heights[iy*(segments+1)+ix]，世界坐标
 * x = ix/segments*size[0] - size[0]/2、z = iy/segments*size[1] - size[1]/2。
 */
export function buildHeightField(t: ReturnType<typeof terrainPreparationInput>): Float32Array {
  const n = t.segments
  const out = new Float32Array((n + 1) * (n + 1))
  let min = Infinity
  let max = -Infinity
  for (let iy = 0; iy <= n; iy++) {
    for (let ix = 0; ix <= n; ix++) {
      // 三倍频：基频 2.5 个周期 + 2 个倍频，gain 0.5（归一化后仍在 [0,1]）
      let v = 0
      let amp = 1
      let freq = 2.5
      let norm = 0
      for (let o = 0; o < 3; o++) {
        v += valueNoise((ix / n) * freq, (iy / n) * freq, t.seed + o * 1013) * amp
        norm += amp
        amp *= 0.5
        freq *= 2
      }
      // Normalize the same stored field that the mesh and interpolator read.
      // Comparing unrounded extrema to rounded samples can produce negative heights.
      v = Math.fround(v / norm)
      const idx = iy * (n + 1) + ix
      out[idx] = v
      if (v < min) min = v
      if (v > max) max = v
    }
  }
  // 归一到 [0,1]：不同种子下高度尺度含义一致
  const span = max - min || 1
  for (let i = 0; i < out.length; i++) out[i] = (((out[i] as number) - min) / span) * t.heightScale
  return out
}

export interface HeightField {
  /** 网格用的那份数组（渲染与物理共用；不做第二份拷贝） */
  heights: Float32Array
  size: [number, number]
  segments: number
  /** 非接触标量：双线性插值、域外夹边；不能作为三角表面的支撑读数 */
  heightAt(x: number, z: number): number
  digest: string
}

export function heightFieldOf(t: TerrainSpec, heights = buildHeightField(t)): HeightField {
  return sampledHeightField(t, heights)
}

export function sampledHeightField(
  t: Pick<TerrainSpec, 'segments' | 'size'>,
  heights: Float32Array,
  origin: [number, number] = [-t.size[0] / 2, -t.size[1] / 2]
): HeightField {
  const n = t.segments
  const w = t.size[0]
  const h = t.size[1]
  const heightAt = (x: number, z: number): number => {
    const u = Math.min(Math.max((x - origin[0]) / w, 0), 1) * n
    const v = Math.min(Math.max((z - origin[1]) / h, 0), 1) * n
    const ix = Math.min(Math.floor(u), n - 1)
    const iy = Math.min(Math.floor(v), n - 1)
    const fx = u - ix
    const fy = v - iy
    const h00 = heights[iy * (n + 1) + ix] as number
    const h10 = heights[iy * (n + 1) + ix + 1] as number
    const h01 = heights[(iy + 1) * (n + 1) + ix] as number
    const h11 = heights[(iy + 1) * (n + 1) + ix + 1] as number
    const top = h00 + (h10 - h00) * fx
    const bottom = h01 + (h11 - h01) * fx
    return top + (bottom - top) * fy
  }
  // 摘要取数组字节（Float32 位模式）：同种子同参数必须同摘要
  const bytes = new Uint8Array(heights.buffer, heights.byteOffset, heights.byteLength)
  let a = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) {
    a ^= bytes[i] as number
    a = Math.imul(a, 0x01000193) >>> 0
  }
  return { heights, size: t.size, segments: n, heightAt, digest: (a >>> 0).toString(16).padStart(8, '0') }
}
