/**
 * 格 → 成品像素：点阵呈现（缝 / 圆点）。
 *
 * 为什么需要它：每格一色的画面在「格」这一级就已经定稿，但成品形态不是格子本身——
 * 参照口径里方块版要留一条缝、圆点版是占格宽 0.8 的圆点。此前只有整数倍最近邻放大，
 * 只能出没有缝隙的硬方块，两种形态都画不出来。这一步只做「一格颜色 → 一格里的形状」，
 * 不认识角色、不做取色、不改格数据，所以它不会成为第二套光栅器。
 *
 * 确定性：方块模式是整数矩形填充；圆点模式按 samples×samples 的固定子采样求覆盖率，
 * 没有随机、没有浮点累加顺序问题。
 */
import { createImage, pixelAt, setPixel, type RasterImage, RasterError } from './image.ts'

export interface CellPresentOptions {
  /** 每格输出像素（正整数） */
  scale: number
  /** square = 留缝的方块；dot = 圆点 */
  mode: 'square' | 'dot'
  /** 空格与圆点之外的颜色，默认透明 */
  background?: [number, number, number]
  /** 方块模式的缝宽（输出像素，0 = 无缝） */
  gap?: number
  /** 圆点模式的点半径占格宽的比例（0..0.5） */
  radius?: number
  /** 圆点边缘每像素的子采样数（默认 4） */
  samples?: number
  /** 格内渐变的混合方向（单位向量，输出像素坐标）；只有 presentCellField 且给了 alt 时生效 */
  gradient?: { normal: [number, number] }
}

export function presentCells(img: RasterImage, opts: CellPresentOptions): RasterImage {
  const scale = opts.scale
  if (!Number.isInteger(scale) || scale <= 0) {
    throw new RasterError('E_PRESENT_SCALE', 'scale must be a positive integer, got ' + String(scale))
  }
  const mode = opts.mode
  if (mode !== 'square' && mode !== 'dot') {
    throw new RasterError('E_PRESENT_MODE', 'mode must be "square" or "dot", got ' + String(mode))
  }
  const gap = mode === 'square' ? Math.max(0, Math.floor(opts.gap ?? 0)) : 0
  if (gap >= scale) throw new RasterError('E_PRESENT_GAP', 'gap ' + String(gap) + ' must be < scale ' + String(scale))
  const ratio = opts.radius ?? 0.4
  if (mode === 'dot' && !(ratio > 0 && ratio <= 0.5)) {
    throw new RasterError('E_PRESENT_RADIUS', 'radius ratio must be in (0, 0.5], got ' + String(opts.radius))
  }
  const s = Math.max(1, Math.min(8, Math.floor(opts.samples ?? 4)))
  const bg = opts.background ?? [0, 0, 0]
  const out = createImage(img.width * scale, img.height * scale, [bg[0], bg[1], bg[2], 255])

  // 方块：缝按整数像素左右分（gap=1 时缝在右侧，保证所有格等宽）
  const insetL = gap >> 1
  const insetR = gap - insetL
  const cxMid = (scale - 1) / 2

  for (let cy = 0; cy < img.height; cy++) {
    for (let cx = 0; cx < img.width; cx++) {
      const c = pixelAt(img, cx, cy)
      if (c[3] === 0) continue
      const ox = cx * scale
      const oy = cy * scale
      if (mode === 'square') {
        for (let y = oy + insetL; y < oy + scale - insetR; y++) {
          for (let x = ox + insetL; x < ox + scale - insetR; x++) setPixel(out, x, y, c)
        }
      } else {
        const r = ratio * scale
        for (let y = 0; y < scale; y++) {
          for (let x = 0; x < scale; x++) {
            const dx = x - cxMid
            const dy = y - cxMid
            if (Math.hypot(dx, dy) > r + 1) continue
            let hits = 0
            for (let sy = 0; sy < s; sy++) {
              for (let sx = 0; sx < s; sx++) {
                const px = x + (sx + 0.5) / s - cxMid
                const py = y + (sy + 0.5) / s - cxMid
                if (px * px + py * py <= r * r) hits++
              }
            }
            if (hits === 0) continue
            const cov = hits / (s * s)
            if (cov >= 1) {
              setPixel(out, ox + x, oy + y, c)
            } else {
              const p = pixelAt(out, ox + x, oy + y)
              setPixel(out, ox + x, oy + y, [
                p[0] + (c[0] - p[0]) * cov,
                p[1] + (c[1] - p[1]) * cov,
                p[2] + (c[2] - p[2]) * cov,
                255
              ])
            }
          }
        }
      }
    }
  }
  return out
}

/**
 * 外部给定的「每格一色」色场 → 成品像素（方块 / 圆点）。
 *
 * 为什么是独立入口：格色可能来自上游渲染，也可能来自别的工具解出来的色场（集成/对照场景）。
 * 这个入口只做两件事——校验长度、把色场当成一张 cols×rows 的格图交给 presentCells。
 * **既有路径（presentCells 吃 RasterImage）行为一个字节都不变**，这里不复制任何呈现逻辑。
 */
export interface CellField {
  cols: number
  rows: number
  /** 每格 RGBA8（length = cols*rows*4）；alpha=0 视为空格，由 background 填 */
  data: Uint8Array | Uint8ClampedArray
  /** 可选：每格第二色（同布局）；给了 gradient 就在格内按方向混合两色 */
  alt?: Uint8Array | Uint8ClampedArray
  /** 可选：每格归属（<0 = 没人画过）。给了就只对这些格做格内渐变，空格保持纯底色 */
  owner?: Int32Array
}

export function presentCellField(field: CellField, opts: CellPresentOptions): RasterImage {
  const want = field.cols * field.rows * 4
  if (field.data.length !== want) {
    throw new RasterError('E_CELL_FIELD_SIZE', 'field data must be ' + String(want) + ' bytes (' + field.cols + 'x' + field.rows + '), got ' + String(field.data.length))
  }
  const out = presentCells({ width: field.cols, height: field.rows, data: new Uint8ClampedArray(field.data) }, opts)
  if (!opts.gradient || !field.alt) return out
  // 格内渐变：每格在自己的 scale×scale 方块里，沿 normal 从 data 色插值到 alt 色。
  // 一格里出现连续过渡（而不是一格一色），这是呈现层的能力，格数据本身没变。
  const [nx, ny] = opts.gradient.normal
  const scale = opts.scale
  for (let cy = 0; cy < field.rows; cy++) {
    for (let cx = 0; cx < field.cols; cx++) {
      const i = (cy * field.cols + cx) * 4
      if (field.data[i + 3] === 0) continue
      if (field.owner && (field.owner[cy * field.cols + cx] as number) < 0) continue  // 空格：回到纯底色
      if (field.alt[i + 3] === 0) continue  // 这格没声明第二色 → 保持原色
      const c0 = [field.data[i] as number, field.data[i + 1] as number, field.data[i + 2] as number]
      const c1 = [field.alt[i] as number, field.alt[i + 1] as number, field.alt[i + 2] as number]
      const mid = (scale - 1) / 2
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const t = Math.max(0, Math.min(1, 0.5 + ((x - mid) * nx + (y - mid) * ny) / scale))
          setPixel(out, cx * scale + x, cy * scale + y, [
            c0[0] as number + ((c1[0] as number) - (c0[0] as number)) * t,
            c0[1] as number + ((c1[1] as number) - (c0[1] as number)) * t,
            c0[2] as number + ((c1[2] as number) - (c0[2] as number)) * t,
            255
          ])
        }
      }
    }
  }
  return out
}

