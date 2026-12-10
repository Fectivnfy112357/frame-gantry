/**
 * 确定性基础 · 随机种子。
 *
 * 与 compiler 的 det.rng 同签名同算法：同一 (seed, label) 得到同一条流，at(index) 按索引独立
 * 取值，与调用顺序无关，所以乱序 seek 与顺序渲染得到同一个数。
 */

export function hashString(input: string): number {
  let h = 1779033703 ^ input.length
  for (let i = 0; i < input.length; i++) {
    h = Math.imul(h ^ input.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  h ^= h >>> 16
  return h >>> 0
}

export class DeterminismError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'DeterminismError'
    this.code = code
  }
}

export interface RngStream {
  next(): number
  float(): number
  int(lo: number, hi: number): number
  at(index: number): number
  pick<T>(items: readonly T[], index?: number): T
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function rngStream(seed: number, label: string): RngStream {
  if (!Number.isFinite(seed)) {
    throw new DeterminismError('E_DET_SEED', 'seed must be a finite number, got ' + String(seed))
  }
  if (typeof label !== 'string' || label.length === 0) {
    throw new DeterminismError('E_DET_LABEL', 'label must be a non-empty string')
  }
  const base = hashString(String(seed >>> 0) + ':' + label)
  const next = mulberry32(base)
  const stream: RngStream = {
    next,
    float: next,
    int(lo, hi) {
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) {
        throw new DeterminismError('E_DET_RANGE', 'int(lo,hi) needs finite lo <= hi')
      }
      return lo + Math.floor(stream.next() * (hi - lo + 1))
    },
    at(index) {
      if (!Number.isInteger(index) || index < 0) {
        throw new DeterminismError('E_DET_INDEX', 'at(index) needs a non-negative integer')
      }
      const local = mulberry32(hashString(base + '#' + index))
      return local()
    },
    pick<T>(items: readonly T[], index?: number): T {
      if (!Array.isArray(items) || items.length === 0) {
        throw new DeterminismError('E_DET_EMPTY', 'pick() needs a non-empty array')
      }
      const i = index === undefined ? Math.floor(stream.next() * items.length) : index
      if (!Number.isInteger(i) || i < 0 || i >= items.length) {
        throw new DeterminismError('E_DET_INDEX', 'pick index outside range')
      }
      return items[i] as T
    }
  }
  return stream
}

export function jitter(seed: number, label: string, index: number, amplitude = 1): number {
  if (!Number.isFinite(amplitude)) {
    throw new DeterminismError('E_DET_AMPLITUDE', 'amplitude must be finite')
  }
  return (rngStream(seed, label).at(index) * 2 - 1) * amplitude
}
