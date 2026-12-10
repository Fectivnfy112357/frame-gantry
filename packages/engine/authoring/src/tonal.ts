/**
 * 位图音调源：把一张灰度/彩色位图当「音调场」采样进画面。
 *
 * 这是照片级连续调进引擎的唯一诚实路径（用户要求 #1）。采样器参数化：
 * scale / offset（源→目标的映射）、filter（nearest|bilinear）、channel（luma|r|g|b）、gamma。
 *
 * 引擎只吃字节缓冲，不读文件：文件读取属于调用方（demo / harness），
 * 这样这条能力可以作用在任意位图上，而不是绑定某个素材。
 */

export interface TonalSourceSpec {
  kind: 'tonal-source'
  schemaVersion: 1
  id: string
  /** 源位图尺寸 */
  width: number
  height: number
  /** gray8 = 每像素 1 字节；rgb8 = 每像素 3 字节 */
  format: 'gray8' | 'rgb8'
  sample?: {
    /** 源→目标的缩放（默认 1:1） */
    scale?: [number, number]
    /** 源坐标偏移（默认 0,0） */
    offset?: [number, number]
    filter?: 'nearest' | 'bilinear'
    channel?: 'luma' | 'r' | 'g' | 'b'
    /** 采样后的 gamma（>1 压暗中间调） */
    gamma?: number
    /** 采样后的线性对比度（绕 0.5 拉伸） */
    contrast?: number
  }
}

export interface TonalField {
  width: number
  height: number
  /** 0..1 明度 */
  data: Float32Array
}

export class TonalError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'TonalError'
    this.code = code
  }
}

export function tonalFieldFromBytes(spec: TonalSourceSpec, bytes: Uint8Array, target: { width: number; height: number }): TonalField {
  const bpp = spec.format === 'rgb8' ? 3 : 1
  const need = spec.width * spec.height * bpp
  if (bytes.length < need) {
    throw new TonalError('E_TONAL_SIZE', 'expected at least ' + need + ' bytes for ' + spec.width + 'x' + spec.height + ' ' + spec.format + ', got ' + bytes.length)
  }
  const s = spec.sample ?? {}
  const scale = s.scale ?? [1, 1]
  const offset = s.offset ?? [0, 0]
  const filter = s.filter ?? 'bilinear'
  const gamma = s.gamma ?? 1
  const contrast = s.contrast ?? 1
  const channel = s.channel ?? 'luma'
  const out = new Float32Array(target.width * target.height)
  const readAt = (sx: number, sy: number): number => {
    const x = Math.min(spec.width - 1, Math.max(0, sx))
    const y = Math.min(spec.height - 1, Math.max(0, sy))
    const i = (y * spec.width + x) * bpp
    if (bpp === 1) return (bytes[i] as number) / 255
    const r = bytes[i] as number
    const g = bytes[i + 1] as number
    const b = bytes[i + 2] as number
    if (channel === 'r') return r / 255
    if (channel === 'g') return g / 255
    if (channel === 'b') return b / 255
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255
  }
  for (let y = 0; y < target.height; y++) {
    for (let x = 0; x < target.width; x++) {
      const sxRaw = (x + 0.5) / scale[0] + offset[0] - 0.5
      const syRaw = (y + 0.5) / scale[1] + offset[1] - 0.5
      let v: number
      if (filter === 'nearest') {
        v = readAt(Math.round(sxRaw), Math.round(syRaw))
      } else {
        const x0 = Math.floor(sxRaw)
        const y0 = Math.floor(syRaw)
        const fx = sxRaw - x0
        const fy = syRaw - y0
        const a = readAt(x0, y0)
        const b = readAt(x0 + 1, y0)
        const c = readAt(x0, y0 + 1)
        const d = readAt(x0 + 1, y0 + 1)
        v = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
      }
      v = Math.min(1, Math.max(0, (v - 0.5) * contrast + 0.5))
      if (gamma !== 1) v = Math.pow(v, gamma)
      out[y * target.width + x] = v
    }
  }
  return { width: target.width, height: target.height, data: out }
}

/** 音调场 → 灰度 RGBA 图（供网点屏消费）。 */
export function tonalFieldToImage(f: TonalField): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(f.width * f.height * 4)
  for (let i = 0; i < f.width * f.height; i++) {
    const v = Math.round(255 * (f.data[i] as number))
    data[i * 4] = v
    data[i * 4 + 1] = v
    data[i * 4 + 2] = v
    data[i * 4 + 3] = 255
  }
  return { width: f.width, height: f.height, data }
}
