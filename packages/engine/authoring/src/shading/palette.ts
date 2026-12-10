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
