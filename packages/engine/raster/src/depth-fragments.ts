import { RasterError } from './image.ts'

const fields = 7
const chunkSize = 4096

/** Exact source-over in depth order, confined to the existing tile and its byte budget. */
export const DEPTH_CONTACT_RADIUS = 3
export function depthFragments(
  samples: number,
  byteLimit: number,
  contact?: { strength: number; stride: number; scale: number }
) {
  const heads = new Uint32Array(samples)
  const chunks: Float64Array[] = []
  const scratch: number[] = []
  const nearest = contact ? new Float64Array(samples).fill(-Infinity) : undefined
  let next = 1
  const at = (id: number, field: number) =>
    chunks[Math.floor((id - 1) / chunkSize)]![((id - 1) % chunkSize) * fields + field]!
  return {
    add(sample: number, depth: number, index: number, a: number, r: number, g: number, b: number) {
      if (!a) return
      if (!Number.isFinite(depth)) throw new RasterError('E_RASTER_MATERIAL', 'expected a finite depth')
      if (nearest && a >= 0.5 && depth > nearest[sample]!) nearest[sample] = depth
      const id = next++
      const ordinal = (id - 1) % chunkSize
      if (ordinal === 0) {
        if (heads.byteLength + (nearest?.byteLength ?? 0) + (chunks.length + 1) * chunkSize * fields * 8 > byteLimit)
          throw new RasterError('E_RASTER_MEMORY', 'material tile depth fragments exceed byte limit')
        chunks.push(new Float64Array(chunkSize * fields))
      }
      const chunk = chunks.at(-1)!
      const offset = ordinal * fields
      chunk[offset] = heads[sample]!
      chunk[offset + 1] = depth
      chunk[offset + 2] = index
      chunk[offset + 3] = a
      chunk[offset + 4] = r
      chunk[offset + 5] = g
      chunk[offset + 6] = b
      heads[sample] = id
    },
    paint(buffer: Float64Array, trace: Float32Array | undefined, tracked: number | undefined) {
      for (let sample = 0; sample < heads.length; sample++) {
        scratch.length = 0
        for (let id = heads[sample]!; id; id = at(id, 0)) scratch.push(id)
        scratch.sort((a, b) => at(a, 1) - at(b, 1) || at(a, 2) - at(b, 2))
        const dst = sample * 4
        // The nearest opaque sample can discard all farther fragments.
        let start = 0
        for (let n = scratch.length - 1; n >= 0; n--)
          if (at(scratch[n]!, 3) === 1) {
            start = n
            break
          }
        for (let n = start; n < scratch.length; n++) {
          const id = scratch[n]!
          const alpha = at(id, 3),
            remaining = 1 - alpha
          for (let c = 0; c < 3; c++) buffer[dst + c] = at(id, 4 + c) * alpha + buffer[dst + c]! * remaining
          buffer[dst + 3] = alpha + buffer[dst + 3]! * remaining
          if (trace) trace[sample] = at(id, 2) === tracked ? alpha : trace[sample]! * remaining
        }
      }
      if (nearest && contact) {
        const { stride, scale, strength } = contact
        const rows = samples / stride
        // Ignore subpixel gradients; only nearby significantly closer covered samples contribute.
        for (let i = 0; i < samples; i++) {
          const z = nearest[i]!
          if (!Number.isFinite(z)) continue
          const x = i % stride,
            y = Math.floor(i / stride)
          let shadow = 0
          for (const step of [1, DEPTH_CONTACT_RADIUS]) {
            for (const [dx, dy] of [
              [1, 0],
              [0, 1],
              [-1, 0],
              [0, -1]
            ]) {
              const xx = x + dx! * step * scale,
                yy = y + dy! * step * scale
              if (xx < 0 || yy < 0 || xx >= stride || yy >= rows) continue
              const gap = nearest[yy * stride + xx]! - z
              shadow += Math.max(0, Math.min(1, (gap - 0.85 * step) / (1.5 * step))) / 8
            }
          }
          const factor = 1 - strength * Math.min(0.65, shadow * 2)
          for (let c = 0; c < 3; c++) buffer[i * 4 + c] = buffer[i * 4 + c]! * factor
        }
      }
    }
  }
}
