/**
 * PNG 编码（8 位 RGBA）——改用 pngjs，不再手写分块与 CRC。
 *
 * 为什么可以换了：旧版自己写是为了「工作树里不装依赖也能跑」，代价是 CRC32、分块、
 * zlib 参数全要自己维护。pngjs 已经是仓库根依赖（validator 与工具脚本在用），
 * 统一到同一个编码器后，产物只剩一种写 PNG 的方式。
 *
 * 确定性：pngjs 的 sync.write 不写时间戳/文本块；下面三个参数固定（filter=0、
 * deflate 默认策略、level 9），同输入同版本重复运行逐字节一致（实测见本轮报告）。
 */
import { PNG } from 'pngjs'

export interface PngSource {
  width: number
  height: number
  data: Uint8ClampedArray | Uint8Array
}

export function encodePng(src: PngSource): Uint8Array {
  const { width, height, data } = src
  if (data.length !== width * height * 4) {
    throw new Error('E_PNG_SIZE: expected ' + String(width * height * 4) + ' bytes, got ' + String(data.length))
  }
  const png = new PNG({ width, height, colorType: 6 })
  const pixels = Buffer.allocUnsafe(data.length)
  pixels.set(data)
  png.data = pixels
  return new Uint8Array(PNG.sync.write(png, { deflateLevel: 9, deflateStrategy: 0, filterType: 0 }))
}
