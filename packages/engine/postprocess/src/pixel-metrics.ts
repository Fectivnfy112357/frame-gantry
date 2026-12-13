/**
 * 320 px 离线像素指标。
 *
 * 口径只照搬**测量定义**（收敛稿I1），不照搬任何参考片数字：
 *  - 长边 320 px，保比例、按脚本的**偶数取整**（银行家舍入，与 Python round 一致），短源不放大；
 *  - MP4 解码成 RGB24、area 缩放到测量尺寸、按真实 PTS/时长逐帧（fps_mode passthrough，不重采样）；
 *  - 集中度 = 固定抽样（每 3 个像素取 1）里最高 10% 显著度的份额；
 *  - 留白 = 16×9 网格里「低于局部对比阈值」的格子比例；
 *  - 主色 = 12 个色相桶 + 4 个中性明度桶里面积第一名；
 *  - 空间值按**时长加权中位数**；信号不足记缺值（null），不填 0。
 *
 * 它不判、不拦、不排序、不进默认创作反馈；读数只回报告。
 *
 * 与参考实现（M 的 media.py / pixel_metrics.py / summarize.py）的关系：
 * 算子链按同一份定义重写，但实现不是逐 operator 复刻（参考实现走 OpenCV 的 LAB/高斯/形态学
 * 具体实现与 SIMD 路径）。所以**能不能与 M 的留存读数直接对照，要拿同一批帧实测**；
 * 没证明等价就记「不可比」，只报自己的实测值。
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'

export const PIXEL_METRICS_VERSION = 'qppm/1.0.0'

/**
 * 与本算子链对账过的参考口径标记。
 *
 * 它只是一个**标记**，不是数值承诺：具体差值、样本与判等准则写在 回执与
 * `out/installed-sdk/readings/reconcile-full-*.json` 里。
 * 改算子必须同时改 `PIXEL_METRICS_VERSION`——这个标记只对同名版本有效。
 */
export const PIXEL_METRICS_RECONCILED = 'pixel-metrics/320px-reference-20261211'

/** 长边目标（I1 固定值，不是可调参数）。 */
export const PIXEL_METRICS_LONG_EDGE = 320

/** 分桶口径：12 个色相桶（每 15°）+ 4 个中性明度桶。 */
const HUE_BUCKETS = 12
const NEUTRAL_BUCKETS = 4

/**
 * Python 的 round() 是银行家舍入（.5 → 偶数）。参考实现的 dims() 用它取偶数像素，
 * 这里必须同口径，否则窄幅源会差 2 px。
 */
export function roundHalfEven(x: number): number {
  const floor = Math.floor(x)
  const diff = x - floor
  if (Math.abs(diff - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1
  return diff > 0.5 ? floor + 1 : floor
}

/** 测量尺寸：长边 320、保比例、偶数取整、短源不放大（与 M 的 dims() 同式）。 */
export function measureDims(w: number, h: number, longEdge: number = PIXEL_METRICS_LONG_EDGE): [number, number] {
  const rate = Math.min(1, longEdge / Math.max(w, h))
  const mw = Math.max(2, 2 * roundHalfEven((w * rate) / 2))
  const mh = Math.max(2, 2 * roundHalfEven((h * rate) / 2))
  return [mw, mh]
}

export interface FrameMetrics {
  /** 固定抽样里最高 10% 显著度的份额（%）；信号不足为 null。 */
  concentration: number | null
  /** 低于局部对比阈值的网格比例（%）。 */
  whitespace: number
  /** 主色（12 色相 + 4 中性）面积份额（%）。 */
  dominantShare: number
  /** 逐帧同桶时给桶号；多桶片给 null（对桶号取中位数没有意义）。 */
  dominantBucket: number | null
  /** 是否存在可检测显著区（覆盖率的逐帧输入）。 */
  hasSalientRegion: boolean
  /** 平均亮度（0..255），只用于解码对齐核对。 */
  lumaMean: number
  /** 亮度 < 20 的像素比例（0..1），只用于黑场读数辅助（不作豁免凭证）。 */
  darkFraction: number
  /** 焦点掩膜保留的连通域面积占比（%），供诊断定位用，不参与覆盖豁免。 */
  salientAreaPct: number
  /** 焦点掩膜保留的连通域数（0 = 该帧无可检测显著区）。 */
  focusRegions: number
  /** 焦点阈值 max(3, peak*0.45)，报告留痕用。 */
  focusThreshold: number
}

export interface FilmMetrics {
  metricsVersion: string
  source: { width: number; height: number; measuredWidth: number; measuredHeight: number; fps: number }
  frames: number
  /** 按 PTS 的真实逐帧时长（秒）。 */
  durationsSec: number[]
  /** 片级空间值：时长加权中位数。 */
  spatial: {
    concentration: number | null
    whitespace: number
    dominantShare: number
    dominantBucket: number | null
  }
  /** 有区时长 ÷ 全片时长（%）：至少有一个可检测显著区的时长占比。 */
  coveragePct: number
  /** 逐帧判据的时间标记（秒），供报告合并时码。 */
  perFrame: Array<{
    index: number
    tSec: number
    durationSec: number
    salient: boolean
    lumaMean: number
    darkFraction: number
  }>
  /** 解码与算法的环境留痕。 */
  decode: { pixFmt: 'rgb24'; scaler: 'area'; fpsMode: 'passthrough'; pixelFormat: string | null }
}

/* ------------------------------------------------------------------ 解码 */

interface ProbedVideo {
  width: number
  height: number
  fps: number
  pixFmt: string | null
  ptsSec: number[]
  durationsSec: number[]
}

function run(cmd: string, args: string[]): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (c: Buffer) => out.push(c))
    child.stderr.on('data', (c: Buffer) => err.push(c))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0)
        reject(new Error(cmd + ' exited ' + String(code) + ': ' + Buffer.concat(err).toString('utf8').slice(0, 400)))
      else resolve({ stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') })
    })
  })
}

/** 读视频轨基本信息 + 逐帧真实 PTS（best_effort_timestamp_time，与 M 同字段）。 */
export async function probeVideoTiming(path: string): Promise<ProbedVideo> {
  const info = await run('ffprobe', [
    '-hide_banner',
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height,avg_frame_rate,pix_fmt,nb_frames',
    '-of',
    'json',
    path
  ])
  const parsed = JSON.parse(info.stdout.toString('utf8')) as {
    streams?: Array<{ width?: number; height?: number; avg_frame_rate?: string; pix_fmt?: string }>
  }
  const s = parsed.streams?.[0]
  if (!s?.width || !s?.height) throw new Error('E_METRICS_NO_VIDEO: ' + path)
  const parts = (s.avg_frame_rate ?? '0/1').split('/')
  const num = Number.parseFloat(parts[0] ?? '0')
  const den = Number.parseFloat(parts[1] ?? '1')
  const fps = Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0 ? num / den : 0
  const times = await run('ffprobe', [
    '-hide_banner',
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'frame=best_effort_timestamp_time,duration_time',
    '-of',
    'csv=p=0',
    path
  ])
  const rows = times.stdout
    .toString('utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('N/A'))
  const pts: number[] = []
  const dur: number[] = []
  for (const row of rows) {
    const [t, d] = row.split(',')
    const tv = Number.parseFloat(t ?? '')
    if (!Number.isFinite(tv)) continue
    pts.push(tv)
    const dv = Number.parseFloat(d ?? '')
    dur.push(Number.isFinite(dv) ? dv : Number.NaN)
  }
  if (pts.length === 0) throw new Error('E_METRICS_NO_PTS: ' + path)
  // 相对化：首帧 = 0。
  const base = pts[0] as number
  for (let i = 0; i < pts.length; i++) pts[i] = (pts[i] as number) - base
  // 缺 duration_time 时用相邻差补（末帧用中位差）。
  const diffs: number[] = []
  for (let i = 1; i < pts.length; i++) diffs.push((pts[i] as number) - (pts[i - 1] as number))
  const medianDiff = median(diffs.filter((d) => d > 0))
  for (let i = 0; i < dur.length; i++) {
    if (!Number.isFinite(dur[i] as number) || (dur[i] as number) <= 0) {
      dur[i] = i + 1 < pts.length ? (pts[i + 1] as number) - (pts[i] as number) : medianDiff
    }
  }
  return {
    width: s.width,
    height: s.height,
    fps,
    pixFmt: s.pix_fmt ?? null,
    ptsSec: pts,
    durationsSec: dur
  }
}

/* ------------------------------------------------------- 像素算子（纯函数） */

/** BT.601 luma，与 OpenCV COLOR_RGB2GRAY 的系数一致（定点差在 1 LSB 内）。 */
function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b
}

/** sRGB(0..1 编码) → 线性。 */
function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

/**
 * 线性 sRGB + D65 → CIE Lab，再按 OpenCV 的 8 位编码写回（L*255/100、a+128、b+128，夹到 0..255）。
 *
 * 为什么必须走 8 位编码：参考实现是 `cv2.cvtColor(rgb, COLOR_RGB2LAB)` 之后再 astype(float32)，
 * 它的带通能量、`peak>=3` 与 `sal>=3` 阈值都活在这个量纲里。用 L 0..100 的物理量纲
 * 会把这些阈值变成另一个含义，读数就不可比。
 */
function rgbToLab(r8: number, g8: number, b8: number): [number, number, number] {
  const r = srgbToLinear(r8 / 255)
  const g = srgbToLinear(g8 / 255)
  const b = srgbToLinear(b8 / 255)
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883
  const f = (t: number) => (t > 0.008856451679035631 ? Math.cbrt(t) : t / 0.12841854934601665 + 4 / 29)
  const fx = f(x)
  const fy = f(y)
  const fz = f(z)
  const L = 116 * fy - 16
  const A = 500 * (fx - fy)
  const B = 200 * (fy - fz)
  const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)
  // OpenCV 的 8 位 Lab：L 缩放 255/100，a/b 平移 128，再量化成整数（float32 读回）。
  return [Math.round(clamp8((L * 255) / 100)), Math.round(clamp8(A + 128)), Math.round(clamp8(B + 128))]
}

/** 分离式高斯，BORDER_REFLECT_101 边界（与 OpenCV 的默认边界一致）。 */
function gaussianBlur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  // OpenCV：ksize = cvRound(sigma*8+1)|1（float32 输入的规则），半径 = (ksize-1)/2。
  // 半径与 sigma 不匹配会让带通落在另一个尺度上，读数就不再是同一个量。
  const ksize = Math.round(sigma * 8 + 1) | 1
  const radius = Math.max(1, (ksize - 1) / 2)
  const kernel = new Float32Array(radius * 2 + 1)
  const denom = 2 * sigma * sigma
  let sum = 0
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / denom)
    kernel[i + radius] = v
    sum += v
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] = (kernel[i] as number) / sum
  // 每条扫描线只填一次反射边界。按核顺序累加到 double，保持两次 Float32 写回的舍入位置。
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  const row = new Float32Array(w + radius * 2)
  const acc = new Float64Array(w)
  function reflect(i: number, size: number) {
    const pos = Math.abs(i)
    return pos < size ? pos : Math.max(0, 2 * (size - 1) - pos)
  }
  for (let y = 0; y < h; y++) {
    const start = y * w
    row.set(src.subarray(start, start + w), radius)
    for (let j = 0; j < radius; j++) {
      row[j] = src[start + reflect(j - radius, w)]!
      row[radius + w + j] = src[start + reflect(w + j, w)]!
    }
    acc.fill(0)
    for (let k = 0; k < kernel.length; k++) {
      const weight = kernel[k]!
      for (let x = 0; x < w; x++) acc[x] = acc[x]! + row[x + k]! * weight
    }
    tmp.set(acc, start)
  }
  for (let y = 0; y < h; y++) {
    acc.fill(0)
    for (let k = 0; k < kernel.length; k++) {
      const start = reflect(y + k - radius, h) * w
      const weight = kernel[k]!
      for (let x = 0; x < w; x++) acc[x] = acc[x]! + tmp[start + x]! * weight
    }
    out.set(acc, y * w)
  }
  return out
}

/**
 * 焦点掩膜（与参考实现同定义）：阈值 = max(3, peak*0.45)，5×5 闭运算，8 连通，
 * 只保留面积 ≥ max(8, 0.1%·n) 的连通域。返回被保留的连通域面积合计。
 *
 * 覆盖率必须走这个「相对阈值」掩膜，而不是绝对 sal>=3：后者在低对比画面上会把整帧判成无区，
 * 与参考口径的差别不是保守，是另一件事。
 */
function focusArea(sal: Float32Array, w: number, h: number): { keptArea: number; kept: number; threshold: number } {
  // peak 是**固定抽样的 99.8 分位**（每 3 点取 1），不是全图最大值：
  // 最大值会被孤立尖峰抬高，把整帧判成无显著区。参考实现就是这么取峰值的。
  const sample: number[] = []
  for (let i = 0; i < sal.length; i += 3) sample.push(sal[i] as number)
  const peak = quantile(sample, 0.998) ?? 0
  const threshold = Math.max(3, peak * 0.45)
  const n = w * h
  let mask: Uint8Array = new Uint8Array(n)
  for (let i = 0; i < n; i++) mask[i] = (sal[i] as number) >= threshold ? 1 : 0
  // 5×5 闭 = 膨胀 + 腐蚀（BORDER 视为背景，与形态学默认一致）
  const dilate = (src: Uint8Array): Uint8Array => {
    const out = new Uint8Array(n)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let hit = 0
        for (let dy = -2; dy <= 2 && !hit; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= h) continue
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx
            if (xx < 0 || xx >= w) continue
            if (src[yy * w + xx] === 1) {
              hit = 1
              break
            }
          }
        }
        out[y * w + x] = hit
      }
    }
    return out
  }
  // OpenCV 的形态学默认边界值：erode 视界外为「不腐蚀」（+∞），即界外不参与。
  const erode = (src: Uint8Array): Uint8Array => {
    const out = new Uint8Array(n)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let all = 1
        for (let dy = -2; dy <= 2 && all; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= h) continue
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx
            if (xx < 0 || xx >= w) continue
            if (src[yy * w + xx] !== 1) {
              all = 0
              break
            }
          }
        }
        out[y * w + x] = all
      }
    }
    return out
  }
  mask = erode(dilate(mask))

  const minArea = Math.max(8, Math.round(n * 0.001))
  const seen = new Uint8Array(n)
  const stack: number[] = []
  let keptArea = 0
  let kept = 0
  for (let start = 0; start < n; start++) {
    if (mask[start] !== 1 || seen[start] === 1) continue
    stack.length = 0
    stack.push(start)
    seen[start] = 1
    let area = 0
    while (stack.length > 0) {
      const idx = stack.pop() as number
      area += 1
      const y = (idx / w) | 0
      const x = idx - y * w
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue
          const xx = x + dx
          if (xx < 0 || xx >= w) continue
          const ni = yy * w + xx
          if (mask[ni] === 1 && seen[ni] === 0) {
            seen[ni] = 1
            stack.push(ni)
          }
        }
      }
    }
    if (area >= minArea) {
      keptArea += area
      kept += 1
    }
  }
  return { keptArea, kept, threshold }
}

export function quantile(values: number[], q: number): number | null {
  const arr = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (arr.length === 0) return null
  const pos = (arr.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return arr[lo] as number
  const frac = pos - lo
  return (arr[lo] as number) * (1 - frac) + (arr[hi] as number) * frac
}

export function median(values: number[]): number {
  return quantile(values, 0.5) ?? 0
}

/** 时长加权中位数（与 M 的 summarize.py#q 同定义）。 */
export function weightedMedian(values: Array<number | null>, weights: number[]): number | null {
  const pairs: Array<[number, number]> = []
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    const w = weights[i]
    if (v === null || v === undefined || !Number.isFinite(v) || w === undefined || !Number.isFinite(w) || w <= 0)
      continue
    pairs.push([v, w])
  }
  if (pairs.length === 0) return null
  pairs.sort((a, b) => a[0] - b[0])
  const total = pairs.reduce((s, p) => s + p[1], 0)
  let acc = 0
  for (const [v, w] of pairs) {
    acc += w
    if (acc >= total / 2) return v
  }
  return pairs[pairs.length - 1]?.[0] ?? null
}

/**
 * 单帧指标。输入是测量尺寸的 RGB24 字节。
 *
 * 显著度 = 两个尺度的 LAB 带通能量（细带 + 0.6×粗带，a/b 通道降权 0.55）再高斯平滑；
 * 与「固定抽样取每 3 点、最高 10% 份额」的定义对应。
 */
export function measureFrame(rgb: Uint8Array, w: number, h: number): FrameMetrics {
  const n = w * h
  const l = new Float32Array(n)
  const a = new Float32Array(n)
  const b = new Float32Array(n)
  const y = new Float32Array(n)
  let dark = 0
  let lumaSum = 0
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3] as number
    const g = rgb[i * 3 + 1] as number
    const bl = rgb[i * 3 + 2] as number
    const [L, A, B] = rgbToLab(r, g, bl)
    l[i] = L
    a[i] = A
    b[i] = B
    const yv = luma(r, g, bl)
    y[i] = yv
    lumaSum += yv
    if (yv < 20) dark += 1
  }
  const l1 = gaussianBlur(l, w, h, 1.2)
  const l2 = gaussianBlur(l, w, h, 5)
  const l3 = gaussianBlur(l, w, h, 12)
  const a1 = gaussianBlur(a, w, h, 1.2)
  const a2 = gaussianBlur(a, w, h, 5)
  const a3 = gaussianBlur(a, w, h, 12)
  const b1 = gaussianBlur(b, w, h, 1.2)
  const b2 = gaussianBlur(b, w, h, 5)
  const b3 = gaussianBlur(b, w, h, 12)
  const raw = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const fineL = Math.abs((l1[i] as number) - (l2[i] as number))
    const fineA = Math.abs((a1[i] as number) - (a2[i] as number))
    const fineB = Math.abs((b1[i] as number) - (b2[i] as number))
    const coarseL = Math.abs((l2[i] as number) - (l3[i] as number))
    const coarseA = Math.abs((a2[i] as number) - (a3[i] as number))
    const coarseB = Math.abs((b2[i] as number) - (b3[i] as number))
    raw[i] = fineL + 0.55 * (fineA + fineB) + 0.6 * (coarseL + 0.55 * (coarseA + coarseB))
  }
  const sal = gaussianBlur(raw, w, h, 1.35)

  // 集中度：固定抽样（每 3 点）里的最高 10% 份额。
  const sample: number[] = []
  for (let i = 0; i < n; i += 3) sample.push(sal[i] as number)
  let sum = 0
  for (const v of sample) sum += v
  const peak = quantile(sample, 0.998)
  let concentration: number | null = null
  if (sum > 1e-3 && peak !== null && peak >= 3) {
    const k = Math.max(1, Math.floor(sample.length * 0.1))
    const sorted = [...sample].sort((x, z) => z - x)
    let top = 0
    for (let i = 0; i < k && i < sorted.length; i++) top += sorted[i] as number
    concentration = (100 * top) / sum
  }

  // 留白：16×9 网格里显著度 < 3 的格子比例（与 M 的 tiles<0.04 同义：先二值再 area 缩放）。
  const gw = 16
  const gh = 9
  const grid = new Float32Array(gw * gh)
  const counts = new Float32Array(gw * gh)
  for (let yy = 0; yy < h; yy++) {
    const gy = Math.min(gh - 1, Math.floor((yy * gh) / h))
    for (let xx = 0; xx < w; xx++) {
      const gx = Math.min(gw - 1, Math.floor((xx * gw) / w))
      const idx = gy * gw + gx
      grid[idx] = (grid[idx] as number) + ((sal[yy * w + xx] as number) >= 3 ? 1 : 0)
      counts[idx] = (counts[idx] as number) + 1
    }
  }
  let quiet = 0
  for (let i = 0; i < gw * gh; i++) {
    const frac = (counts[i] as number) > 0 ? (grid[i] as number) / (counts[i] as number) : 1
    if (frac < 0.04) quiet += 1
  }
  const whitespace = (100 * quiet) / (gw * gh)

  // 覆盖率的输入必须是焦点掩膜（相对阈值），不是上面的绝对阈值网格。
  const focus = focusArea(sal, w, h)
  const salientArea = focus.keptArea

  // 主色：12 色相桶 + 4 中性明度桶（与 M 的 HSV 桶同义）。
  const counts16 = new Float32Array(HUE_BUCKETS + NEUTRAL_BUCKETS)
  for (let i = 0; i < n; i++) {
    const r = (rgb[i * 3] as number) / 255
    const g = (rgb[i * 3 + 1] as number) / 255
    const bl = (rgb[i * 3 + 2] as number) / 255
    const max = Math.max(r, g, bl)
    const min = Math.min(r, g, bl)
    const delta = max - min
    const s = max <= 0 ? 0 : delta / max
    const v = max
    if (s * 255 >= 64 && v * 255 >= 48) {
      let hue: number
      if (delta === 0) hue = 0
      else if (max === r) hue = 60 * (((g - bl) / delta) % 6)
      else if (max === g) hue = 60 * ((bl - r) / delta + 2)
      else hue = 60 * ((r - g) / delta + 4)
      if (hue < 0) hue += 360
      // 参考实现：`(hu+7)//15 % 12`，hu 是 OpenCV 的 0..179 半度单位 → 每桶 30°。
      const bucket = Math.floor(hue / 30) % HUE_BUCKETS
      counts16[bucket] = (counts16[bucket] as number) + 1
    } else {
      const bucket = HUE_BUCKETS + Math.min(NEUTRAL_BUCKETS - 1, Math.floor(v * NEUTRAL_BUCKETS))
      counts16[bucket] = (counts16[bucket] as number) + 1
    }
  }
  let dominantBucket = 0
  let dominantCount = -1
  for (let i = 0; i < counts16.length; i++) {
    if ((counts16[i] as number) > dominantCount) {
      dominantCount = counts16[i] as number
      dominantBucket = i
    }
  }
  const dominantShare = (100 * dominantCount) / n

  return {
    concentration,
    whitespace,
    dominantShare,
    dominantBucket,
    hasSalientRegion: focus.kept > 0,
    lumaMean: lumaSum / n,
    darkFraction: dark / n,
    salientAreaPct: (100 * salientArea) / n,
    focusRegions: focus.kept,
    focusThreshold: focus.threshold
  }
}

/* ---------------------------------------------------------------- 整片 */

export interface MeasureFilmOptions {
  mediaPath: string
  /** 只测前 n 帧（对账抽样用）；缺省全片。 */
  maxFrames?: number
  /** 每隔 step 帧取一帧（默认 1 = 全帧）。缺省抽到的帧仍按真实 PTS 计权重。 */
  step?: number
}

/**
 * 整片测量：解码 → 逐帧指标 → 片级加权中位数 + 覆盖率。
 *
 * 抽样（step）只影响取哪些帧算指标；覆盖率的分母仍是**按 PTS 的全片时长**，
 * 被抽掉的帧按 0 显著计入（即保守下限），报告里写明抽样步长。
 */
export async function measureFilm(o: MeasureFilmOptions): Promise<FilmMetrics> {
  const timing = await probeVideoTiming(o.mediaPath)
  const [mw, mh] = measureDims(timing.width, timing.height)
  const step = Math.max(1, Math.floor(o.step ?? 1))
  const frameBytes = mw * mh * 3
  const child = spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-i',
      o.mediaPath,
      '-map',
      '0:v:0',
      '-an',
      '-sn',
      '-vf',
      'scale=' + mw + ':' + mh + ':flags=area',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1'
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  // 只保留「还没凑满一帧」的尾巴；不缓存整片字节（60s/1080p 会有 300MB+）。
  let pending = Buffer.alloc(0)
  const metrics: FrameMetrics[] = []
  let index = 0
  const errChunks: Buffer[] = []
  child.stderr.on('data', (c: Buffer) => errChunks.push(c))
  const consumed = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (c: Buffer) => {
      let buf = pending.length > 0 ? Buffer.concat([pending, c]) : c
      while (buf.length >= frameBytes) {
        const frame = buf.subarray(0, frameBytes)
        buf = buf.subarray(frameBytes)
        if (index % step === 0 && (o.maxFrames === undefined || metrics.length < o.maxFrames)) {
          metrics.push(measureFrame(new Uint8Array(frame), mw, mh))
        }
        index += 1
      }
      pending = Buffer.from(buf)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0)
        reject(
          new Error('ffmpeg exited ' + String(code) + ': ' + Buffer.concat(errChunks).toString('utf8').slice(0, 400))
        )
      else resolve()
    })
  })
  await consumed
  if (metrics.length === 0) throw new Error('E_METRICS_NO_FRAMES: ' + o.mediaPath)

  // 逐帧权重：用该帧的真实 PTS 时长（抽样时按 step 合并到被抽中的帧上）。
  const perFrame: FilmMetrics['perFrame'] = []
  const weights: number[] = []
  for (let i = 0; i < metrics.length; i++) {
    const frameIndex = i * step
    const m = metrics[i] as FrameMetrics
    let wsum = 0
    for (let k = 0; k < step; k++) {
      const d = timing.durationsSec[frameIndex + k]
      if (d !== undefined && Number.isFinite(d)) wsum += d
    }
    perFrame.push({
      index: frameIndex,
      tSec: timing.ptsSec[frameIndex] ?? 0,
      durationSec: wsum,
      salient: m.hasSalientRegion,
      lumaMean: m.lumaMean,
      darkFraction: m.darkFraction
    })
    weights.push(wsum)
  }
  const totalDuration = timing.durationsSec.reduce((s, d) => s + (Number.isFinite(d) ? d : 0), 0)
  const coveredDuration = perFrame.reduce((s, f) => s + (f.salient ? f.durationSec : 0), 0)
  const coveragePct = totalDuration > 0 ? (100 * coveredDuration) / totalDuration : 0
  return {
    metricsVersion: PIXEL_METRICS_VERSION,
    source: { width: timing.width, height: timing.height, measuredWidth: mw, measuredHeight: mh, fps: timing.fps },
    frames: timing.ptsSec.length,
    durationsSec: timing.durationsSec,
    spatial: {
      concentration: weightedMedian(
        metrics.map((m) => m.concentration),
        weights
      ),
      whitespace:
        weightedMedian(
          metrics.map((m) => m.whitespace),
          weights
        ) ?? 0,
      dominantShare:
        weightedMedian(
          metrics.map((m) => m.dominantShare),
          weights
        ) ?? 0,
      // 桶号不是可平均的量：逐帧都落在同一桶才报桶号，否则 null（每帧自己算的份额仍照报）。
      dominantBucket: (() => {
        const first = metrics[0]?.dominantBucket
        if (first === undefined) return null
        return metrics.every((m) => m.dominantBucket === first) ? first : null
      })()
    },
    coveragePct,
    perFrame,
    decode: { pixFmt: 'rgb24', scaler: 'area', fpsMode: 'passthrough', pixelFormat: timing.pixFmt }
  }
}

/** 测量产物的稳定摘要：只绑字节，不证明来源。 */
export function filmMetricsDigest(m: FilmMetrics): string {
  const hash = createHash('sha256')
  hash.update(JSON.stringify({ ...m, perFrame: m.perFrame.length }))
  return hash.digest('hex')
}
