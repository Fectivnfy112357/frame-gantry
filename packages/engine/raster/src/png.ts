/**
 * PNG 编解码（N5 的「pngjs 编码逐字节可复现」）。
 *
 * 只在工具与诊断脚本里用：渲染主线用的是 Chrome 的截图，不是这条路径。
 * 同步 API（PNG.sync）是刻意的：编解码不参与帧契约，异步只会多一层 await 噪声。
 */
import { PNG } from 'pngjs'
import { bytesOf, createImage, type RasterImage, RasterError } from './image.ts'

const toBuffer = (bytes: Uint8ClampedArray | Uint8Array): Buffer =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

export function encodePng(img: RasterImage): Uint8Array {
  const png = new PNG({ width: img.width, height: img.height })
  png.data = toBuffer(bytesOf(img))
  return PNG.sync.write(png)
}

export function decodePng(bytes: Uint8Array): RasterImage {
  let png: PNG
  try {
    png = PNG.sync.read(Buffer.from(bytes))
  } catch (err) {
    throw new RasterError('E_RASTER_PNG', 'not a readable PNG: ' + String((err as Error).message))
  }
  const out = createImage(png.width, png.height)
  bytesOf(out).set(new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length))
  return out
}
