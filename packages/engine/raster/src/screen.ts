/**
 * raster.halftone —— 网点屏（AM 半调），作用于「任意已渲染画面」。
 *
 * 设计文档 §3.1.1 已声明 raster.halftone（pitch / angle / dotShape / ramp），这里第一次真正实现。
 * 与 §3.1.2 的链内其它 op 的区别是分辨率：threshold/quantize/dither 在图元网格（cell）上算，
 * 网点必须在**输出分辨率**上算——格子上 1 格的点画不圆，实测参考帧点径只有 3–8 px。
 * 所以它是 rasterApply 之后的一道 screen 阶段，不是链内 op。
 *
 * 三条可判定规则：
 *   ① 点径 ∝ 局部明度（polarity: 'screen'），或 ∝ 1−明度（'inverse'）；
 *   ② 每个网点的明度取自它自己那一格的平均（AM 屏的定义，不是逐像素改半径）；
 *   ③ 作用域由 mask（半平面）给出；两个互补 mask 才覆盖整幅，缝隙就是那条分隔线。
 */
import { createImage, pixelAt, setPixel, uniqueColors, type RasterImage, type Rect, RasterError } from './image.ts'

export interface HalfPlaneMask {
  kind: 'halfplane'
  /** 边界上一点（输出像素坐标） */
  point: [number, number]
  /** 指向「保留侧」的法线 */
  normal: [number, number]
}

export interface ScreenCurve {
  /** 明度曲线：t' = t^gamma（>1 压暗中间调） */
  gamma?: number
  /** 对比度：先绕 0.5 拉伸再取幂 */
  contrast?: number
}

export interface HalftoneScreen {
  id: string
  /** 网点间距（输出像素） */
  pitch: number
  /** 网格角度（度），0 = 轴对齐；正角顺时针 */
  angle?: number
  /** 网格原点相位（输出像素） */
  phase?: [number, number]
  /** screen = 点径 ∝ 明度；inverse = 点径 ∝ 1−明度 */
  polarity?: 'screen' | 'inverse'
  /** 点径占 pitch 的比例，0..0.5（作为上下限/夹取） */
  radius: { min: number; max: number }
  /**
   * 明度 → 点径的映射：
   *   'area'   墨量 ∝ 明度，半径 ∝ √明度（AM 网点屏的定义，参考帧实测是这个）
   *   'radius' 半径 ∝ 明度（线性，会让中间调偏小；上一版用的就是它，覆盖率只有参考的 1/7）
   */
  mapping?: 'ink' | 'area' | 'radius'
  curve?: ScreenCurve
  dotShape?: 'round' | 'square'
  /** 点色（#rrggbb 或 palette role） */
  ink: string
  /** 底色（#rrggbb 或 palette role） */
  ground: string
  mask?: HalfPlaneMask
  /** 沿 mask 边界画一条细线（参考帧里那条斜切分隔线） */
  divider?: { width: number; color: string }
  /** 明度采样每格每边的采样数，默认 4 */
  samples?: number
  /** 屏前音调重映射（黑场/白场/幂），把音调直方图拉开或压扁 */
  tone?: { scale?: number; black?: number; white?: number; gamma?: number }
}

/** 音调 → 点径的映射参数（网点屏与音调角色共用同一份判据） */
export interface ToneMapping {
  mapping?: 'ink' | 'area' | 'radius'
  radius: { min: number; max: number }
}

/**
 * 音调 → 点径（pitch 的比例）。**网点数学的唯一实现**：
 *   ink    : r/pitch = max·√t        （点面积随音调线性增长：最接近印刷网点的面积律）
 *   area   : r/pitch = √(t/π)        （让覆盖率等于音调）
 *   radius : r/pitch = min+(max−min)·t（直接线性给半径）
 * 三种都先夹到 [min,max]；返回的是 pitch 的比例，乘 pitch 才是像素。
 */
export function toneToRadiusNorm(tone: number, m: ToneMapping): number {
  const { min, max } = m.radius
  const want = tone < 0 ? 0 : tone > 1 ? 1 : tone
  const mapping = m.mapping ?? 'area'
  const raw =
    mapping === 'ink' ? max * Math.sqrt(want) : mapping === 'area' ? Math.sqrt(want / Math.PI) : min + (max - min) * want
  return Math.min(max, Math.max(min, raw))
}

/** 点径 → 音调（反解）。「把点径差拉到阈值」要在这里算，不能在各处手写开方。 */
export function toneFromRadiusNorm(norm: number, m: ToneMapping): number {
  const { min, max } = m.radius
  const mapping = m.mapping ?? 'area'
  const n = Math.min(max, Math.max(0, norm))
  if (mapping === 'ink') return max <= 0 ? 0 : Math.min(1, (n / max) * (n / max))
  if (mapping === 'area') return Math.min(1, n * n * Math.PI)
  return max <= min ? 0 : Math.min(1, Math.max(0, (n - min) / (max - min)))
}

export interface ScreenResult {
  image: RasterImage
  observations: {
    screens: string[]
    dots: number
    /** 点径实际落到的范围（pitch 的比例） */
    radiusUsed: [number, number]
    uniqueColors: number
  }
}

const lumOf = (r: number, g: number, b: number): number => (0.299 * r + 0.587 * g + 0.114 * b) / 255

export function applyScreens(
  src: RasterImage,
  screens: readonly HalftoneScreen[],
  resolve: (hexOrRole: string) => [number, number, number]
): ScreenResult {
  if (screens.length === 0) throw new RasterError('E_SCREEN_EMPTY', 'applyScreens needs at least one screen')
  let out = createImage(src.width, src.height, [0, 0, 0, 255])
  let dots = 0
  let rMin = Infinity
  let rMax = -Infinity
  for (const screen of screens) {
    if (!(screen.pitch > 0)) throw new RasterError('E_SCREEN_PITCH', 'pitch must be > 0, got ' + String(screen.pitch))
    const { min, max } = screen.radius
    if (!(min >= 0 && max <= 0.5 && min <= max)) {
      throw new RasterError('E_SCREEN_RADIUS', 'radius must satisfy 0 <= min <= max <= 0.5, got ' + JSON.stringify(screen.radius))
    }
    const ground = resolve(screen.ground)
    const ink = resolve(screen.ink)
    out = paintGround(out, src, screen, ground)
    const grid = gridPoints(src.width, src.height, screen)
    for (const [cx, cy] of grid) {
      const t = cellLuminance(src, cx, cy, screen.pitch, screen.samples ?? 4)
      const shaped = shapeTone(t, screen.curve)
      const want = clamp01(screen.polarity === 'inverse' ? 1 - shaped : shaped)
      const norm = toneToRadiusNorm(want, screen)
      const radius = screen.pitch * norm
      rMin = Math.min(rMin, radius / screen.pitch)
      rMax = Math.max(rMax, radius / screen.pitch)
      if (radius <= 0.25) continue
      drawDot(out, cx, cy, radius, ink, screen)
      dots++
    }
    if (screen.divider) paintDivider(out, screen, resolve(screen.divider.color))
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

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function shapeTone(t: number, curve?: ScreenCurve): number {
  let v = clamp01(t)
  const contrast = curve?.contrast ?? 1
  if (contrast !== 1) v = clamp01((v - 0.5) * contrast + 0.5)
  const gamma = curve?.gamma ?? 1
  if (gamma !== 1) v = Math.pow(v, gamma)
  return v
}

/** 网点中心：轴对齐或旋转后的正方网格；相位给出第一颗的偏移。 */
function gridPoints(width: number, height: number, screen: HalftoneScreen): Array<[number, number]> {
  const pitch = screen.pitch
  const rad = ((screen.angle ?? 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const [phx, phy] = screen.phase ?? [pitch / 2, pitch / 2]
  // 覆盖范围按画布对角线算，旋转后不漏边
  const reach = Math.ceil(Math.hypot(width, height) / pitch) + 2
  const cxMid = width / 2
  const cyMid = height / 2
  const pts: Array<[number, number]> = []
  for (let j = -reach; j <= reach; j++) {
    for (let i = -reach; i <= reach; i++) {
      const ux = i * pitch
      const uy = j * pitch
      const x = cxMid + ux * cos - uy * sin + (phx - pitch / 2)
      const y = cyMid + ux * sin + uy * cos + (phy - pitch / 2)
      if (x < -pitch || y < -pitch || x > width + pitch || y > height + pitch) continue
      pts.push([x, y])
    }
  }
  return pts
}

/** 格子内的平均明度（AM 屏：一颗点一个明度）。透明像素按底色明度算。 */
function cellLuminance(img: RasterImage, cx: number, cy: number, pitch: number, samples: number): number {
  const s = Math.max(1, Math.min(8, Math.floor(samples)))
  const step = pitch / s
  let sum = 0
  let n = 0
  for (let j = 0; j < s; j++) {
    for (let i = 0; i < s; i++) {
      const x = Math.round(cx - pitch / 2 + (i + 0.5) * step)
      const y = Math.round(cy - pitch / 2 + (j + 0.5) * step)
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue
      const p = pixelAt(img, x, y)
      const a = p[3] / 255
      if (a <= 0) continue
      sum += lumOf(p[0] as number, p[1] as number, p[2] as number) * a
      n += a
    }
  }
  return n > 0 ? sum / n : 0
}

export function insideMask(mask: HalfPlaneMask | undefined, x: number, y: number): boolean {
  if (!mask) return true
  const [nx, ny] = mask.normal
  const [px, py] = mask.point
  return nx * (x - px) + ny * (y - py) >= 0
}

function paintGround(out: RasterImage, src: RasterImage, screen: HalftoneScreen, ground: [number, number, number]): RasterImage {
  const next = out === src ? createImage(src.width, src.height, [ground[0], ground[1], ground[2], 255]) : out
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      if (!insideMask(screen.mask, x, y)) continue
      setPixel(next, x, y, [ground[0], ground[1], ground[2], 255])
    }
  }
  return next
}

/**
 * 圆点抗锯齿：每个像素 4×4 子采样数覆盖率。
 *
 * 旧版用距离近似 clamp(r+0.5−d) 在点径 1 px 附近会产生系统性亚像素条带
 * （半径 1.25 px、间距 10 px 时相邻列落在不同的子像素相位上）。子采样把这个问题抹平。
 */
export function drawDot(
  out: RasterImage,
  cx: number,
  cy: number,
  radius: number,
  ink: [number, number, number],
  screen: HalftoneScreen
): void {
  const x0 = Math.max(0, Math.floor(cx - radius - 1))
  const x1 = Math.min(out.width - 1, Math.ceil(cx + radius + 1))
  const y0 = Math.max(0, Math.floor(cy - radius - 1))
  const y1 = Math.min(out.height - 1, Math.ceil(cy + radius + 1))
  const square = screen.dotShape === 'square'
  const sub = 4
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!insideMask(screen.mask, x, y)) continue
      let hits = 0
      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          const dx = x + (sx + 0.5) / sub - cx
          const dy = y + (sy + 0.5) / sub - cy
          const d = square ? Math.max(Math.abs(dx), Math.abs(dy)) : Math.hypot(dx, dy)
          if (d <= radius) hits++
        }
      }
      const cov = hits / (sub * sub)
      if (cov <= 0) continue
      const p = pixelAt(out, x, y)
      setPixel(out, x, y, [
        p[0] + (ink[0] - p[0]) * cov,
        p[1] + (ink[1] - p[1]) * cov,
        p[2] + (ink[2] - p[2]) * cov,
        255
      ])
    }
  }
}

function paintDivider(out: RasterImage, screen: HalftoneScreen, color: [number, number, number]): void {
  const mask = screen.mask
  const divider = screen.divider
  if (!mask || !divider) return
  const [nx, ny] = mask.normal
  const [px, py] = mask.point
  const half = divider.width / 2
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const dist = Math.abs(nx * (x + 0.5 - px) + ny * (y + 0.5 - py))
      if (dist > half) continue
      const cov = clamp01(half - dist + 0.5)
      if (cov <= 0) continue
      const p = pixelAt(out, x, y)
      setPixel(out, x, y, [
        p[0] + (color[0] - p[0]) * cov,
        p[1] + (color[1] - p[1]) * cov,
        p[2] + (color[2] - p[2]) * cov,
        255
      ])
    }
  }
}

/** 从任意 RasterImage 估一个平均明度（用于取源图的场亮度，写文档时参考）。 */
export function meanLuminance(img: RasterImage, rect?: Rect): number {
  const r = rect ?? { x: 0, y: 0, w: img.width, h: img.height }
  let sum = 0
  let n = 0
  for (let y = r.y; y < r.y + r.h; y += 2) {
    for (let x = r.x; x < r.x + r.w; x += 2) {
      const p = pixelAt(img, x, y)
      if (p[3] === 0) continue
      sum += lumOf(p[0] as number, p[1] as number, p[2] as number)
      n++
    }
  }
  return n > 0 ? sum / n : 0
}
