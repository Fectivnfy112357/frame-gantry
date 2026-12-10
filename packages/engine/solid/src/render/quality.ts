/**
 * 画质目标与度量：把「精致」变成可测的数，而不是靠看图感觉。
 *
 * 目标值来自一张夜间便利店参考图（1920×1081）的实测统计（线性亮度、sRGB 反 gamma 后算），
 * 只用于量目标，渲染链路不读任何位图。区间取参考值附近的一段（不是精确拟合某张图），
 * 目的是「同一套引擎换场景仍然落在这条带里」。
 */
import type { RasterImage } from './engine.ts'

export interface QualityMetrics {
  p50: number
  p90: number
  p95: number
  p99: number
  dark: number
  shadow: number
  mid: number
  highlight: number
  blown: number
  localContrastP50: number
  localContrastMean: number
  edgeP90: number
  edgeShare: number
  bottomMean: number
  bottomP95: number
  bottomVerticalAutocorr: number
  topMean: number
  midBandMean: number
}

export interface Target {
  name: keyof QualityMetrics
  min: number
  max: number
  /** 参考图实测值（写在报告里对照） */
  ref: number
  /**
   * global = 与构图无关的画质（对比分布、细节密度、边缘、过曝面积），换任何机位都该达标；
   * composition = 与参考图构图绑定的分带统计（上/中/下带的亮度与倒影拖尾），只对参照构图成立。
   */
  scope: 'global' | 'composition'
}

/** 参考图实测（/tmp/refmetrics/measure.py 的输出）与允许区间。 */
export const QUALITY_TARGETS: Target[] = [
  { name: 'p50', min: 0.008, max: 0.026, ref: 0.0142, scope: 'global' },
  { name: 'p90', min: 0.12, max: 0.34, ref: 0.2161, scope: 'global' },
  { name: 'p95', min: 0.50, max: 0.80, ref: 0.6298, scope: 'global' },
  { name: 'p99', min: 0.55, max: 0.86, ref: 0.6342, scope: 'global' },
  { name: 'dark', min: 0.38, max: 0.72, ref: 0.6338, scope: 'global' },
  { name: 'shadow', min: 0.12, max: 0.34, ref: 0.1874, scope: 'global' },
  { name: 'mid', min: 0.03, max: 0.13, ref: 0.0757, scope: 'global' },
  { name: 'highlight', min: 0.012, max: 0.075, ref: 0.0316, scope: 'global' },
  { name: 'blown', min: 0.03, max: 0.12, ref: 0.0715, scope: 'global' },
  { name: 'localContrastP50', min: 0.0006, max: 0.0035, ref: 0.00136, scope: 'global' },
  { name: 'localContrastMean', min: 0.010, max: 0.032, ref: 0.01591, scope: 'global' },
  { name: 'edgeP90', min: 0.007, max: 0.022, ref: 0.01305, scope: 'global' },
  { name: 'edgeShare', min: 0.035, max: 0.10, ref: 0.0698, scope: 'global' },
  { name: 'bottomMean', min: 0.012, max: 0.055, ref: 0.0304, scope: 'composition' },
  { name: 'bottomP95', min: 0.045, max: 0.20, ref: 0.1093, scope: 'composition' },
  { name: 'bottomVerticalAutocorr', min: 0.86, max: 1.0, ref: 0.9707, scope: 'composition' },
  { name: 'topMean', min: 0.04, max: 0.20, ref: 0.1006, scope: 'composition' },
  { name: 'midBandMean', min: 0.04, max: 0.16, ref: 0.0917, scope: 'composition' }
]

const lin = (v: number): number => {
  const a = v / 255
  return a <= 0.04045 ? a / 12.92 : Math.pow((a + 0.055) / 1.055, 2.4)
}

/** 从成品图（sRGB 8bit）反算线性亮度统计。度量与目标必须是同一口径，否则「达标」没有意义。 */
export function measureQuality(img: RasterImage): QualityMetrics {
  const W = img.width, H = img.height
  const L = new Float32Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const r = lin(img.data[i * 4]), g = lin(img.data[i * 4 + 1]), b = lin(img.data[i * 4 + 2])
    L[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const sorted = Float32Array.from(L).sort()
  const pct = (p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)))]
  let dark = 0, shadow = 0, mid = 0, highlight = 0, blown = 0
  for (let i = 0; i < L.length; i++) {
    const v = L[i]
    if (v < 0.02) dark++
    else if (v < 0.06) shadow++
    else if (v < 0.2) mid++
    else if (v < 0.6) highlight++
    else blown++
  }
  const n = W * H
  // 16×16 块内标准差
  const bs = 16
  const vals: number[] = []
  for (let by = 0; by + bs <= H; by += bs) {
    for (let bx = 0; bx + bs <= W; bx += bs) {
      let s = 0, s2 = 0
      for (let y = 0; y < bs; y++) {
        for (let x = 0; x < bs; x++) {
          const v = L[(by + y) * W + bx + x]
          s += v
          s2 += v * v
        }
      }
      const m = s / (bs * bs)
      vals.push(Math.sqrt(Math.max(0, s2 / (bs * bs) - m * m)))
    }
  }
  vals.sort((a, b) => a - b)
  const q = (p: number): number => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))]
  // Sobel 梯度
  const grads: number[] = []
  let edgeCount = 0
  for (let y = 1; y < H - 1; y += 1) {
    for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x
      const gx = L[i + 1] - L[i - 1]
      const gy = L[i + W] - L[i - W]
      const g = Math.hypot(gx, gy)
      grads.push(g)
      if (g > 0.02) edgeCount++
    }
  }
  grads.sort((a, b) => a - b)
  const gp = (p: number): number => grads[Math.min(grads.length - 1, Math.floor(p * grads.length))]
  // 底带（反射区）
  const y0 = Math.floor(H * 0.7)
  let bsum = 0, bcount = 0
  const bvals: number[] = []
  for (let y = y0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = L[y * W + x]
      bsum += v
      bvals.push(v)
      bcount++
    }
  }
  bvals.sort((a, b) => a - b)
  const bp95 = bvals[Math.floor(0.95 * bvals.length)] ?? 0
  // 纵向自相关（倒影拖尾长度的代理）
  let acSum = 0, acN = 0
  for (let x = 0; x < W; x += 8) {
    let mean = 0, cnt = 0
    for (let y = y0; y < H; y++) { mean += L[y * W + x]; cnt++ }
    mean /= Math.max(1, cnt)
    let denom = 0
    for (let y = y0; y < H; y++) { const d = L[y * W + x] - mean; denom += d * d }
    if (denom < 1e-9) continue
    let best = 0
    for (let lag = 1; lag <= 24; lag++) {
      let s = 0
      for (let y = y0; y + lag < H; y++) s += (L[y * W + x] - mean) * (L[(y + lag) * W + x] - mean)
      best = Math.max(best, s / denom)
    }
    acSum += best
    acN++
  }
  const topN = Math.floor(H * 0.3)
  const midN = Math.floor(H * 0.4)
  let topSum = 0, midSum = 0
  for (let y = 0; y < topN; y++) for (let x = 0; x < W; x++) topSum += L[y * W + x]
  for (let y = topN; y < topN + midN; y++) for (let x = 0; x < W; x++) midSum += L[y * W + x]
  return {
    p50: pct(50), p90: pct(90), p95: pct(95), p99: pct(99),
    dark: dark / n, shadow: shadow / n, mid: mid / n, highlight: highlight / n, blown: blown / n,
    localContrastP50: q(0.5), localContrastMean: vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length),
    edgeP90: gp(0.9), edgeShare: edgeCount / Math.max(1, grads.length),
    bottomMean: bsum / Math.max(1, bcount), bottomP95: bp95, bottomVerticalAutocorr: acN ? acSum / acN : 0,
    topMean: topSum / Math.max(1, topN * W), midBandMean: midSum / Math.max(1, midN * W)
  }
}

export interface TargetCheck {
  name: string
  value: number
  min: number
  max: number
  ref: number
  pass: boolean
}

export function checkTargets(m: QualityMetrics, scope: 'global' | 'composition' | 'all' = 'global'): TargetCheck[] {
  const list = QUALITY_TARGETS.filter((t) => scope === 'all' || t.scope === scope)
  return list.map((t) => ({
    name: t.name + (t.scope === 'composition' ? '*' : ''), value: m[t.name], min: t.min, max: t.max, ref: t.ref,
    pass: m[t.name] >= t.min && m[t.name] <= t.max
  }))
}

export function formatQuality(checks: TargetCheck[]): string {
  const lines = ['  ' + 'metric'.padEnd(22) + 'value'.padStart(9) + 'ref'.padStart(9) + '  区间' + ' 结果']
  for (const c of checks) {
    lines.push('  ' + c.name.padEnd(22) + c.value.toFixed(4).padStart(9) + c.ref.toFixed(4).padStart(9) +
      ('  [' + c.min + ', ' + c.max + ']').padEnd(20) + (c.pass ? 'ok' : 'FAIL'))
  }
  return lines.join('\n')
}
