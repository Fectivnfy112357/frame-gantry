/**
 * 音调直通的网点屏：输入是 0..1 的连续音调表，不是 RGBA 图。
 *
 * 与 applyScreens 的共同点：同一套网点几何/映射/掩码/分隔线（复用 drawDot）。
 * 不同点：明度直接取音调表，不经过调色板 → 音调分辨率不再被 ramp 档数限制（上一版实测只剩 8 个亮度值）。
 */
import { createImage, setPixel, uniqueColors, type RasterImage } from './image.ts'
import { RasterError } from './image.ts'
import { drawDot, insideMask, toneToRadiusNorm, type HalftoneScreen, type ScreenResult } from './screen.ts'

export interface ToneMap {
  width: number
  height: number
  data: Float32Array
}

export interface ToneScreenOptions {
  /** 输出像素尺寸。音调表可以是**网点分辨率**（一格一个网点），不必逐像素给。 */
  outWidth?: number
  outHeight?: number
  /** 音调表每格对应多少输出像素，默认 1 */
  toneCell?: number
  /**
   * 已有画面：网点直接叠在它上面。多墨套印（每张墨一个网角）靠它串起来，
   * 否则每一张墨都会先把整幅铺成自己的底色，把前一张的网点抹掉。
   */
  base?: RasterImage
  /** 跳过底色填充（纸色已由调用方铺好） */
  skipGround?: boolean
}

export function applyScreensTone(
  tone: ToneMap,
  screens: readonly HalftoneScreen[],
  resolve: (hexOrRole: string) => [number, number, number],
  opts: ToneScreenOptions = {}
): ScreenResult {
  if (screens.length === 0) throw new RasterError('E_SCREEN_EMPTY', 'applyScreensTone needs at least one screen')
  const outW = Math.max(1, Math.round(opts.outWidth ?? tone.width))
  const outH = Math.max(1, Math.round(opts.outHeight ?? tone.height))
  const toneCell = opts.toneCell && opts.toneCell > 0 ? opts.toneCell : 1
  let out = opts.base ?? createImage(outW, outH, [0, 0, 0, 255])
  let dots = 0
  let rMin = Infinity
  let rMax = -Infinity
  for (const screen of screens) {
    const ground = resolve(screen.ground)
    const ink = resolve(screen.ink)
    if (!opts.skipGround) {
      for (let y = 0; y < out.height; y++) {
        for (let x = 0; x < out.width; x++) {
          if (!insideMask(screen.mask, x, y)) continue
          setPixel(out, x, y, [ground[0], ground[1], ground[2], 255])
        }
      }
    }
    const grid = gridPoints(outW, outH, screen)
    const { min, max } = screen.radius
    for (const [cx, cy] of grid) {
      if (!insideMask(screen.mask, Math.round(cx), Math.round(cy))) continue
      const raw = cellTone(tone, cx, cy, screen.pitch, toneCell)
      const t = remapTone(raw, screen.tone)
      const shaped = shapeTone(t, screen.curve)
      const want = Math.max(0, Math.min(1, screen.polarity === 'inverse' ? 1 - shaped : shaped))
      const norm = toneToRadiusNorm(want, screen)
      const radius = screen.pitch * norm
      rMin = Math.min(rMin, radius / screen.pitch)
      rMax = Math.max(rMax, radius / screen.pitch)
      if (radius <= 0.25) continue
      drawDot(out, cx, cy, radius, ink, screen)
      dots++
    }
    if (screen.divider && screen.mask) {
      const [nx, ny] = screen.mask.normal
      const [px, py] = screen.mask.point
      const half = screen.divider.width / 2
      const color = resolve(screen.divider.color)
      for (let y = 0; y < out.height; y++) {
        for (let x = 0; x < out.width; x++) {
          const dist = Math.abs(nx * (x + 0.5 - px) + ny * (y + 0.5 - py))
          if (dist > half) continue
          const cov = Math.max(0, Math.min(1, half - dist + 0.5))
          if (cov <= 0) continue
          const i = (y * out.width + x) * 4
          out.data[i] = out.data[i] + (color[0] - out.data[i]) * cov
          out.data[i + 1] = out.data[i + 1] + (color[1] - out.data[i + 1]) * cov
          out.data[i + 2] = out.data[i + 2] + (color[2] - out.data[i + 2]) * cov
        }
      }
    }
  }
  return {
    image: out,
    observations: {
      screens: screens.map((s) => s.id),
      dots,
      radiusUsed: [Number.isFinite(rMin) ? rMin : 0, Number.isFinite(rMax) ? rMax : 0],
      uniqueColors: uniqueColors(out).count
    }
  }
}

function gridPoints(width: number, height: number, screen: HalftoneScreen): Array<[number, number]> {
  const pitch = screen.pitch
  const rad = ((screen.angle ?? 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const [phx, phy] = screen.phase ?? [pitch / 2, pitch / 2]
  const reach = Math.ceil(Math.hypot(width, height) / pitch) + 2
  const pts: Array<[number, number]> = []
  for (let j = -reach; j <= reach; j++) {
    for (let i = -reach; i <= reach; i++) {
      const ux = i * pitch
      const uy = j * pitch
      const x = width / 2 + ux * cos - uy * sin + (phx - pitch / 2)
      const y = height / 2 + ux * sin + uy * cos + (phy - pitch / 2)
      if (x < -pitch || y < -pitch || x > width + pitch || y > height + pitch) continue
      pts.push([x, y])
    }
  }
  return pts
}

/**
 * 一个网点范围内的音调：在**输出像素**上取 4×4 子采样，再按 toneCell 折回音调表的索引。
 * toneCell = 1 时与「音调表就是输出分辨率」完全等价（老调用方的行为不变）。
 */
function cellTone(tone: ToneMap, cx: number, cy: number, pitch: number, toneCell: number): number {
  const s = 4
  const step = pitch / s
  let sum = 0
  let n = 0
  for (let j = 0; j < s; j++) {
    for (let i = 0; i < s; i++) {
      const x = Math.round(cx - pitch / 2 + (i + 0.5) * step)
      const y = Math.round(cy - pitch / 2 + (j + 0.5) * step)
      const tx = Math.floor(x / toneCell)
      const ty = Math.floor(y / toneCell)
      if (tx < 0 || ty < 0 || tx >= tone.width || ty >= tone.height) continue
      sum += tone.data[ty * tone.width + tx] as number
      n++
    }
  }
  return n > 0 ? sum / n : 0
}

/** 屏前音调重映射：t' = clamp(((t·scale − black) / (white − black)))^gamma */
export function remapTone(t: number, tone?: { scale?: number; black?: number; white?: number; gamma?: number }): number {
  if (!tone) return t
  const scale = tone.scale ?? 1
  const black = tone.black ?? 0
  const white = tone.white ?? 1
  const span = Math.max(1e-6, white - black)
  let v = (t * scale - black) / span
  v = v < 0 ? 0 : v > 1 ? 1 : v
  const g = tone.gamma ?? 1
  return g === 1 ? v : Math.pow(v, g)
}

function shapeTone(t: number, curve?: { gamma?: number; contrast?: number }): number {
  let v = t < 0 ? 0 : t > 1 ? 1 : t
  const contrast = curve?.contrast ?? 1
  if (contrast !== 1) v = Math.min(1, Math.max(0, (v - 0.5) * contrast + 0.5))
  const gamma = curve?.gamma ?? 1
  if (gamma !== 1) v = Math.pow(v, gamma)
  return v
}
