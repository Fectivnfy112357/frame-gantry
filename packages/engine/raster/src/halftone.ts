/**
 * raster.halftone —— AM 网点屏（作用于「已完成音调场的图」）。
 *
 * 为什么必须在输出分辨率上算：格子上 1 格的点画不圆（参考帧点径只有 3–8 px）。
 * 所以它是 tone → dots 的一道 screen 阶段，不是链内的格子 op。
 *
 * 三条可判定规则：
 *   ① 点径 ∝ 局部音调（mapping 决定比例律），夹到 [min,max]；
 *   ② 每个网点只看它自己那一格中心的音调（AM 屏的定义，不是逐像素改半径）；
 *   ③ 角度取自台阶表（snapScreenAngle）：请求角与落盘角都可读，步长由项目指定。
 */
import { parseHex } from './color.ts'
import { createImage, pixelAt, setPixel, type RasterImage, type Rect, RasterError } from './image.ts'

/** 不指定步长时的吸附行为，项目可用 free 保留自由角。 */
export const SCREEN_ANGLE_STEP_DEGREES = 15

export interface ScreenAngle {
  /** 请求角（度） */
  requested: number
  /** 落盘角（度，台阶表上的值，落在 [0,180)） */
  degrees: number
  /** 与请求角的偏差（度） */
  offsetDegrees: number
  /** 请求角是否恰好落在台阶上 */
  stepped: boolean
}

export function snapScreenAngle(angle: number, step: number | 'free' = SCREEN_ANGLE_STEP_DEGREES): ScreenAngle {
  if (!Number.isFinite(angle)) throw new RasterError('E_RASTER_ANGLE', 'angle must be finite, got ' + String(angle))
  const span = 180
  if (step !== 'free' && (!(step > 0) || !Number.isSafeInteger(span / step)))
    throw new RasterError('E_RASTER_ANGLE', 'step must divide 180')
  const wrapped = ((angle % span) + span) % span
  const degrees = step === 'free' ? wrapped : (Math.round(wrapped / step) * step) % span
  // 偏差取「环上最短的那一段」：179° 与 0° 只差 1°，不是 179°
  const offsetDegrees = ((((wrapped - degrees + span / 2) % span) + span) % span) - span / 2
  return {
    requested: angle,
    degrees,
    offsetDegrees,
    stepped: Math.abs(offsetDegrees) < 1e-9
  }
}

export type ToneMapping = 'ink' | 'area' | 'radius'

export interface ToneParams {
  mapping?: ToneMapping
  radius: { min: number; max: number }
}

/**
 * 音调 → 点径（pitch 的比例）。**网点数学的唯一实现**：
 *   ink    : r/pitch = max·√t        （点面积随音调线性增长：最接近印刷网点的面积律）
 *   area   : r/pitch = √(t/π)        （让覆盖率等于音调）
 *   radius : r/pitch = min+(max−min)·t（直接线性给半径）
 * 三种都先夹到 [min,max]；返回的是 pitch 的比例，乘 pitch 才是像素。
 */
export function toneToRadiusNorm(t: number, m: ToneParams): number {
  const { min, max } = m.radius
  const want = t < 0 ? 0 : t > 1 ? 1 : t
  const mapping = m.mapping ?? 'area'
  const raw =
    mapping === 'ink'
      ? max * Math.sqrt(want)
      : mapping === 'area'
        ? Math.sqrt(want / Math.PI)
        : min + (max - min) * want
  return Math.min(max, Math.max(min, raw))
}

export interface HalftoneOptions {
  /** 网点间距（输出像素） */
  pitch: number
  /** 请求角（度）；经 snapScreenAngle 落到台阶上 */
  angle?: number
  screenStep?: number | 'free'
  polarity?: 'screen' | 'inverse'
  mapping?: ToneMapping
  radius: { min: number; max: number }
  dotShape?: 'round' | 'square'
  ink: string
  paper: string
  /** 网格原点相位（输出像素） */
  phase?: [number, number]
  /** 只在 rect 内画；缺省整幅 */
  rect?: Rect
}

export interface HalftoneResult {
  image: RasterImage
  observations: { angle: ScreenAngle; pitch: number; dots: number; radiusUsed: [number, number] }
}

const DEG = Math.PI / 180
const lumOf = (p: [number, number, number, number]): number => (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255

/** tone 图 → 网点图。tone 是全透明处视为纸色（没有音调就没有点）。 */
export function halftone(tone: RasterImage, opts: HalftoneOptions): HalftoneResult {
  const pitch = opts.pitch
  if (!(pitch > 0) || !Number.isFinite(pitch)) {
    throw new RasterError('E_RASTER_PITCH', 'pitch must be a positive number, got ' + String(pitch))
  }
  const angle = snapScreenAngle(opts.angle ?? 0, opts.screenStep)
  const rad = angle.degrees * DEG
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const ink = parseHex(opts.ink)
  const paper = parseHex(opts.paper)
  const shape = opts.dotShape ?? 'round'
  const polarity = opts.polarity ?? 'screen'
  const phase = opts.phase ?? [0, 0]
  const r = opts.rect ?? { x: 0, y: 0, w: tone.width, h: tone.height }
  const out = createImage(tone.width, tone.height, [paper.r, paper.g, paper.b, 255])
  let dots = 0
  let rMin = Infinity
  let rMax = -Infinity

  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      // 像素 → 屏幕坐标（绕原点旋转；相位在这里加，所以「平移」是位移而不是重算）
      const px = x - phase[0]
      const py = y - phase[1]
      const u = px * cos + py * sin
      const v = -px * sin + py * cos
      const cu = Math.floor(u / pitch)
      const cv = Math.floor(v / pitch)
      // 格子中心（屏幕 → 图坐标）
      const ccx = (cu + 0.5) * pitch
      const ccy = (cv + 0.5) * pitch
      const cx = Math.round(ccx * cos - ccy * sin + phase[0])
      const cy = Math.round(ccx * sin + ccy * cos + phase[1])
      if (cx < 0 || cy < 0 || cx >= tone.width || cy >= tone.height) continue
      const t = lumOf(pixelAt(tone, cx, cy))
      const want = polarity === 'inverse' ? 1 - t : t
      const norm = toneToRadiusNorm(want, { mapping: opts.mapping ?? 'area', radius: opts.radius })
      if (norm < rMin) rMin = norm
      if (norm > rMax) rMax = norm
      const radius = norm * pitch
      if (radius <= 0) continue
      const dx = u - (cu + 0.5) * pitch
      const dy = v - (cv + 0.5) * pitch
      const inside =
        shape === 'square' ? Math.abs(dx) <= radius && Math.abs(dy) <= radius : dx * dx + dy * dy <= radius * radius
      if (!inside) continue
      setPixel(out, x, y, [ink.r, ink.g, ink.b, 255])
      if (dx * dx + dy * dy <= (radius - 1) * (radius - 1)) dots += 1
    }
  }
  return {
    image: out,
    observations: {
      angle,
      pitch,
      dots,
      radiusUsed: [Number.isFinite(rMin) ? rMin : 0, Number.isFinite(rMax) ? rMax : 0]
    }
  }
}
