import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { bytesOf, createImage, decodePng, encodePng } from '@framegantry/raster'

/**
 * runtime 侧的 PNG 读写（EXT-04 透明校验 / QP3-04 曝光累加用）。
 *
 * **复用仓内既有实现**：解码走 `@framegantry/raster` 的 `decodePng`（pngjs，N5 的「逐字节可复现」口径），
 * 编码走同一包的 `encodePng`；这里不另写解码器，也不手搓 IDAT/反滤波。
 *
 * 本文件只做 raster 不做、而这两条判定需要的**格式事实**，而且都写成可对齐的定值：
 *  - 文件上限 64 MiB；
 *  - 边长上限 16384；
 *  - **解压后 RGBA 上限 128 MiB**（对应 8192×4096 像素；4K 帧 3840×2160 = 33.2 MB 在限内，
 *    8K 7680×4320 = 132.7 MB 会被拒——要放开就改这一个常数，不要靠注释描述）；
 *  - 颜色类型只收 0/2/4/6：调色板（3）直接拒；
 *  - **tRNS 块单独扫 chunk 类型**：颜色类型合法不等于没有 tRNS（type 0/2 也能带一个透明色），
 *    所以这里真的读块名，而不是「按颜色类型推断没有」。
 *
 * 头部判定只读 33 字节（`inspectPng`）；需要解码时**文件只读一次**，同一个 Buffer 既用于
 * 头部校验也交给解码器，不做「先读头、再读全文」的两趟。
 */
const MAX_DIMENSION = 16384
const MAX_FILE_BYTES = 64 * 1024 * 1024
const MAX_RGBA_BYTES = 128 * 1024 * 1024
const MAX_PIXELS = MAX_RGBA_BYTES / 4
const PNG_SIGNATURE = 0x89504e47

export interface PngInfo {
  width: number
  height: number
  /** 源文件是否带 alpha 通道（color type 4 / 6）；调色板与 tRNS 在下面就被拒了 */
  hasAlpha: boolean
}

function checkHeader(buf: Buffer, file: string): PngInfo {
  if (buf.length < 33 || buf.readUInt32BE(0) !== PNG_SIGNATURE) throw new Error('E_PNG_SIGNATURE: not a PNG: ' + file)
  if (buf.toString('ascii', 12, 16) !== 'IHDR') throw new Error('E_PNG_IHDR: missing IHDR: ' + file)
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  const colorType = buf[25] as number
  if (!(width > 0 && height > 0 && width <= MAX_DIMENSION && height <= MAX_DIMENSION))
    throw new Error(
      'E_PNG_DIMENSION: ' + String(width) + 'x' + String(height) + ' exceeds the capture frame limit: ' + file
    )
  if (width * height > MAX_PIXELS)
    throw new Error(
      'E_PNG_PIXELS: ' +
        String(width) +
        'x' +
        String(height) +
        ' exceeds the RGBA budget (' +
        String(MAX_RGBA_BYTES) +
        ' bytes): ' +
        file
    )
  if (colorType !== 0 && colorType !== 2 && colorType !== 4 && colorType !== 6)
    throw new Error(
      'E_PNG_COLOR_TYPE: color type ' + String(colorType) + ' is not a capture-frame form (palette is refused): ' + file
    )
  return { width, height, hasAlpha: colorType === 4 || colorType === 6 }
}

/** 扫 chunk 类型找 tRNS（真的读块名，不按颜色类型推断）。 */
function assertNoTrns(buf: Buffer, file: string): void {
  let off = 8
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    if (type === 'tRNS')
      throw new Error('E_PNG_TRNS: tRNS is not a capture-frame form (single transparent colour is refused): ' + file)
    if (type === 'IEND') return
    off = off + 8 + len + 4
  }
}

/** 只看头部：只读 33 字节，不把整帧读进内存。 */
export function inspectPng(file: string): PngInfo {
  const size = statSync(file).size
  if (size > MAX_FILE_BYTES) throw new Error('E_PNG_TOO_LARGE: ' + String(size) + ' bytes: ' + file)
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(33)
    const n = readSync(fd, head, 0, 33, 0)
    return checkHeader(head.subarray(0, n), file)
  } finally {
    closeSync(fd)
  }
}

/** 解成 RGBA：文件只读一次，同一 Buffer 做头部/块校验后交给 raster 的解码器。 */
export function decodeRgba(file: string): { width: number; height: number; rgba: Uint8Array; hasAlpha: boolean } {
  const size = statSync(file).size
  if (size > MAX_FILE_BYTES) throw new Error('E_PNG_TOO_LARGE: ' + String(size) + ' bytes: ' + file)
  const buf = readFileSync(file)
  const info = checkHeader(buf, file)
  assertNoTrns(buf, file)
  const img = decodePng(buf)
  if (img.width !== info.width || img.height !== info.height)
    throw new Error(
      'E_PNG_IHDR_MISMATCH: IHDR says ' +
        info.width +
        'x' +
        info.height +
        ' but the decoder read a different size: ' +
        file
    )
  return { width: img.width, height: img.height, rgba: new Uint8Array(bytesOf(img)), hasAlpha: info.hasAlpha }
}

/** 写一张 8 位 RGBA PNG（唯一编码点：曝光累加结果只能从这里落盘）。 */
export function encodeRgba(file: string, width: number, height: number, rgba: Uint8Array): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
    throw new Error('E_PNG_SIZE: width/height must be positive integers')
  if (width * height > MAX_PIXELS) throw new Error('E_PNG_PIXELS: output exceeds the RGBA budget')
  if (rgba.length !== width * height * 4) throw new Error('E_PNG_RGBA: expected width*height*4 bytes')
  const img = createImage(width, height)
  bytesOf(img).set(rgba)
  writeFileSync(file, encodePng(img))
}
