/**
 * raster.channel-offset —— 通道错位（红/绿/蓝各自平移）。
 *
 * 只在 rect 内取样，越界按透明处理（不改底色，也不拉边）。
 * 平移量是整数像素：半像素位移会引入插值，插值会让「同参数同画面」依赖实现细节。
 */
import { cloneImage, pixelAt, setPixel, type RasterImage, type Rect, RasterError } from './image.ts'

export interface ChannelOffsetOptions {
  /** 三个通道各自的整数平移 [dx, dy]；缺省不移动 */
  red?: [number, number]
  green?: [number, number]
  blue?: [number, number]
  rect?: Rect
}

export function channelOffset(src: RasterImage, opts: ChannelOffsetOptions): RasterImage {
  for (const [k, o] of Object.entries({ red: opts.red, green: opts.green, blue: opts.blue })) {
    if (!o) continue
    if (!Number.isInteger(o[0]) || !Number.isInteger(o[1])) {
      throw new RasterError('E_RASTER_CHANNEL', k + ' offset must be integer pixels, got [' + o.join(',') + ']')
    }
  }
  const out = cloneImage(src)
  const r = opts.rect ?? { x: 0, y: 0, w: src.width, h: src.height }
  const shifts: Array<[number, [number, number] | undefined]> = [
    [0, opts.red],
    [1, opts.green],
    [2, opts.blue]
  ]
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const base = pixelAt(src, x, y)
      const px: [number, number, number, number] = [base[0], base[1], base[2], base[3]]
      for (const [ch, shift] of shifts) {
        if (!shift) continue
        const sx = x - shift[0]
        const sy = y - shift[1]
        if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) {
          px[ch] = 0
          continue
        }
        px[ch] = pixelAt(src, sx, sy)[ch] as number
      }
      setPixel(out, x, y, px)
    }
  }
  return out
}
