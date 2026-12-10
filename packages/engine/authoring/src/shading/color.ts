/**
 * 颜色底座：hex ↔ rgb ↔ hsl、色相差、通道差。
 *
 * 为什么自带一份而不是引第三方：色相与色差是**判据的量**（N3 的 ≥25°、平均色差不劣化），
 * 判据的量必须能在单测里独立复算；引一个库会把「读数是库的哪种口径」变成新的不确定项。
 */
import { fail } from '../errors.ts'

export type Rgb = [number, number, number]

const HEX = /^#([0-9a-f]{6})$/i

export function parseHex(input: string): Rgb {
  const m = HEX.exec(typeof input === 'string' ? input : '')
  if (!m) fail('E_AUTHORING_COLOR_HEX', '/color', 'expected #rrggbb, got ' + JSON.stringify(input))
  const v = parseInt(m[1] as string, 16)
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]
}

export function toHex(rgb: Rgb): string {
  const [r, g, b] = rgb.map((v) => Math.max(0, Math.min(255, Math.round(v)))) as Rgb
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')
}

export function rgbToHsl([r, g, b]: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
  else if (max === gn) h = ((bn - rn) / d + 2) / 6
  else h = ((rn - gn) / d + 4) / 6
  return { h: h * 360, s, l }
}

export function hslToRgb(h: number, s: number, l: number): Rgb {
  const hue = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const hp = hue / 60
  const x = c * (1 - Math.abs((hp % 2) - 1))
  const [r1, g1, b1] =
    hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x]
  const m = l - c / 2
  return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255]
}

export function hueOf(hex: string): number {
  return rgbToHsl(parseHex(hex)).h
}

/** 两个颜色的三通道最大差（§7.4.5 的主口径）。 */
export function channelDelta(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
}

/** 两组颜色的平均通道差（N3 的「平均色差不劣化」用它，口径写死在测试里）。 */
export function meanChannelDelta(a: readonly Rgb[], b: readonly Rgb[]): number {
  if (a.length !== b.length || a.length === 0) {
    fail('E_AUTHORING_COLOR_PAIR', '/', 'meanChannelDelta needs two non-empty lists of equal length')
  }
  let sum = 0
  a.forEach((c, i) => {
    sum += channelDelta(c, b[i] as Rgb)
  })
  return sum / a.length
}

/** 一组色相的最小覆盖弧长（度）。色相是环，3° 与 358° 的跨度是 5° 不是 355°。 */
export function hueSpan(hues: readonly number[]): number {
  if (hues.length === 0) return 0
  if (hues.length === 1) return 0
  const sorted = [...hues].map((h) => ((h % 360) + 360) % 360).sort((x, y) => x - y)
  let best = 360 - ((sorted[sorted.length - 1] as number) - (sorted[0] as number))
  for (let i = 1; i < sorted.length; i++) {
    const gap = (sorted[i] as number) - (sorted[i - 1] as number)
    if (gap > best) best = gap
  }
  return 360 - best
}

/** 在两组颜色之间按 t 插值（通道线性；判据只要求单调，不要求感知均匀）。 */
export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}
