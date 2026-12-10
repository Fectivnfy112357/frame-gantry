/**
 * 最小 PNG 编码器（8 位 RGBA，filter=0）。
 *
 * 自己写而不是拉 pngjs：demo 要在没有 node_modules 的工作树里也能跑，且输出必须逐字节确定
 * （zlib 参数固定、filter 固定、无时间戳分块）。
 */
import { deflateSync } from 'node:zlib'
import { crc32 } from './crc32.ts'

export interface PngSource {
  width: number
  height: number
  data: Uint8ClampedArray | Uint8Array
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, body.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(body, 8)
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)))
  return out
}

export function encodePng(src: PngSource): Uint8Array {
  const { width, height, data } = src
  if (data.length !== width * height * 4) {
    throw new Error('E_PNG_SIZE: expected ' + String(width * height * 4) + ' bytes, got ' + String(data.length))
  }
  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0 // filter type 0（None）
    raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1)
  }
  const ihdr = new Uint8Array(13)
  const hv = new DataView(ihdr.buffer)
  hv.setUint32(0, width)
  hv.setUint32(4, height)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const idat = new Uint8Array(deflateSync(raw, { level: 9, memLevel: 9 }))
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', new Uint8Array(0))
  ]
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}
