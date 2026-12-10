/**
 * palette.ramp / palette.lock —— 语义色 → 有序色带，以及限色闭包校验。
 *
 * 色带在 gamma 校正空间里插值（直接 lerp sRGB 会让中间调发灰）；所有输出都是 #rrggbb。
 */
import { FormError } from '../geometry/bezier.ts'

export interface Rgb {
  r: number
  g: number
  b: number
}

const HEX = /^#([0-9a-fA-F]{6})$/

export function parseHex(hex: string): Rgb {
  const m = HEX.exec(hex)
  if (!m) throw new FormError('E_PALETTE_HEX', 'expected #rrggbb, got "' + String(hex) + '"')
  const n = parseInt(m[1] as string, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

export function toHex(c: Rgb): string {
  const f = (x: number): string => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')
  return '#' + f(c.r) + f(c.g) + f(c.b)
}

const toLinear = (c: number): number => Math.pow(c / 255, 2.2)
const toSrgb = (c: number): number => 255 * Math.pow(Math.min(1, Math.max(0, c)), 1 / 2.2)

export interface PaletteRampSpec {
  from: string
  to: string
  steps: number
  /** 必须声明色带来源（设计文档：必须声明 derivesFrom） */
  derivesFrom: string
}

export function paletteRamp(spec: PaletteRampSpec): string[] {
  if (!(spec.steps >= 2)) throw new FormError('E_PALETTE_RAMP', 'steps must be >= 2, got ' + String(spec.steps))
  if (typeof spec.derivesFrom !== 'string' || spec.derivesFrom.length === 0) {
    throw new FormError('E_PALETTE_RAMP', 'paletteRamp must declare derivesFrom')
  }
  const a = parseHex(spec.from)
  const b = parseHex(spec.to)
  const out: string[] = []
  for (let i = 0; i < spec.steps; i++) {
    const t = spec.steps === 1 ? 0 : i / (spec.steps - 1)
    out.push(
      toHex({
        r: toSrgb(toLinear(a.r) + (toLinear(b.r) - toLinear(a.r)) * t),
        g: toSrgb(toLinear(a.g) + (toLinear(b.g) - toLinear(a.g)) * t),
        b: toSrgb(toLinear(a.b) + (toLinear(b.b) - toLinear(a.b)) * t)
      })
    )
  }
  return out
}

/**
 * 多色标色带：作者给几个色标 + 步数，引擎把它展开成一条稠密色带。
 *
 * 为什么需要：单一「从暗到亮」的两端插值只能改明度，一个部件因此永远只有一个色相。
 * 深蓝→蓝紫→浅蓝→近白这种走法必须让色相与饱和度跟着走，所以按下标在 HSL 里插值。
 * 这是颜色数学的唯一落点：ramp 展开只在这里做，渲染侧只认展开后的 string[]。
 */
export interface BandSpec {
  /** 至少 2 个色标，沿色带等距分布 */
  stops: readonly string[]
  /** 展开后的步数（>= stops.length）；越大档越密 */
  steps: number
  /** 插值空间：hsl 走色相，rgb 只改明度（旧行为） */
  space?: 'rgb' | 'hsl'
}

function rgbToHsl(c: Rgb): [number, number, number] {
  const r = c.r / 255
  const g = c.g / 255
  const b = c.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
  else if (max === g) h = ((b - r) / d + 2) / 6
  else h = ((r - g) / d + 4) / 6
  return [h, s, l]
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) {
    const v = Math.round(l * 255)
    return { r: v, g: v, b: v }
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue = (t: number): number => {
    let x = t
    if (x < 0) x += 1
    if (x > 1) x -= 1
    if (x < 1 / 6) return p + (q - p) * 6 * x
    if (x < 1 / 2) return q
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
    return p
  }
  return { r: Math.round(hue(h + 1 / 3) * 255), g: Math.round(hue(h) * 255), b: Math.round(hue(h - 1 / 3) * 255) }
}

/** 色标 → 稠密色带。色标沿 0..1 等距，逐段插值（hsl 时色相走最短弧）。 */
export function expandBand(spec: BandSpec): string[] {
  const stops = spec.stops
  if (!Array.isArray(stops) || stops.length < 2) throw new FormError('E_PALETTE_BAND', 'band needs >= 2 stops')
  const steps = Math.floor(spec.steps)
  if (!(steps >= stops.length)) throw new FormError('E_PALETTE_BAND', 'steps (' + String(spec.steps) + ') must be >= stops (' + String(stops.length) + ')')
  const rgb = stops.map(parseHex)
  const hsl = rgb.map(rgbToHsl)
  const out: string[] = []
  for (let i = 0; i < steps; i++) {
    const t = steps === 1 ? 0 : i / (steps - 1)
    const pos = t * (stops.length - 1)
    const k = Math.min(stops.length - 2, Math.floor(pos))
    const f = pos - k
    const a = k
    const b = k + 1
    if ((spec.space ?? 'hsl') === 'rgb') {
      const ca = rgb[a] as Rgb
      const cb = rgb[b] as Rgb
      out.push(toHex({ r: ca.r + (cb.r - ca.r) * f, g: ca.g + (cb.g - ca.g) * f, b: ca.b + (cb.b - ca.b) * f }))
      continue
    }
    const ha = (hsl[a] as [number, number, number])[0]
    const hb = (hsl[b] as [number, number, number])[0]
    let dh = hb - ha
    if (dh > 0.5) dh -= 1
    if (dh < -0.5) dh += 1
    const sa = (hsl[a] as [number, number, number])[1]
    const sb = (hsl[b] as [number, number, number])[1]
    const la = (hsl[a] as [number, number, number])[2]
    const lb = (hsl[b] as [number, number, number])[2]
    let h = ha + dh * f
    if (h < 0) h += 1
    if (h > 1) h -= 1
    out.push(toHex(hslToRgb(h, sa + (sb - sa) * f, la + (lb - la) * f)))
  }
  return out
}

export interface LockReport {
  total: number
  inPalette: number
  outOfPalette: number
  maxDelta: number
  offenders: Array<{ color: string; nearest: string; delta: number }>
}

/** 限色闭包：每个颜色到最近调色板色的最大通道差。delta > tolerance 即越界。 */
export function paletteLock(colors: readonly string[], palette: readonly string[], tolerance = 0): LockReport {
  if (!Array.isArray(palette) || palette.length === 0) {
    throw new FormError('E_PALETTE_LOCK', 'palette must be a non-empty array')
  }
  const pal = palette.map(parseHex)
  const offenders: LockReport['offenders'] = []
  let maxDelta = 0
  for (const hex of colors) {
    const c = parseHex(hex)
    let best = Infinity
    let bestHex = palette[0] as string
    for (let i = 0; i < pal.length; i++) {
      const p = pal[i] as Rgb
      const d = Math.max(Math.abs(c.r - p.r), Math.abs(c.g - p.g), Math.abs(c.b - p.b))
      if (d < best) {
        best = d
        bestHex = palette[i] as string
      }
    }
    maxDelta = Math.max(maxDelta, best)
    if (best > tolerance) offenders.push({ color: hex, nearest: bestHex, delta: best })
  }
  return {
    total: colors.length,
    inPalette: colors.length - offenders.length,
    outOfPalette: offenders.length,
    maxDelta,
    offenders
  }
}
