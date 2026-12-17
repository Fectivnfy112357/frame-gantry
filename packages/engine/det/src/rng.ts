/**
 * 确定性基础 · 随机种子（原语）。
 *
 * 帧是唯一时间单位：同一 (seed, label) 每次都得到同一条流；label 区分子流，
 * 「给粒子与给抖动用同一个种子」不再互相扰动。没有跨帧游标：at(index) 按索引独立取值，
 * 因此乱序 seek 与顺序渲染得到同一个数（DET-008）。
 */

/** xmur3：字符串 → 32 位种子。纯算术，无平台差异。 */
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
  /** [0,1) 的浮点（推进游标） */
  next(): number
  /** 当前游标处的浮点；与 next 同源（名字更直观） */
  float(): number
  /** 闭区间 [lo, hi] 的整数（推进游标） */
  int(lo: number, hi: number): number
  /** 按确定性索引取值：同一 index 任意时刻都得到同一个值，不推进游标 */
  at(index: number): number
  /** 从数组里按确定性索引挑一个；空数组显式报错，不返回 undefined */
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

/** seed 与 label 共同定子流。label 必填：没有子流标签的「全局随机」不可复现。 */
export function rngStream(seed: number, label: string): RngStream {
  if (!Number.isFinite(seed)) {
    throw new DeterminismError('E_DET_SEED', 'seed must be a finite number, got ' + String(seed))
  }
  if (typeof label !== 'string' || label.length === 0) {
    throw new DeterminismError(
      'E_DET_LABEL',
      'label must be a non-empty string (a substream without a name is not reproducible)'
    )
  }
  const base = hashString(String(seed >>> 0) + ':' + label)
  const next = mulberry32(base)
  const stream: RngStream = {
    next,
    float: next,
    int(lo, hi) {
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) {
        throw new DeterminismError(
          'E_DET_RANGE',
          'int(lo,hi) needs finite lo <= hi, got [' + String(lo) + ',' + String(hi) + ']'
        )
      }
      return lo + Math.floor(stream.next() * (hi - lo + 1))
    },
    at(index) {
      if (!Number.isInteger(index) || index < 0) {
        throw new DeterminismError('E_DET_INDEX', 'at(index) needs a non-negative integer, got ' + String(index))
      }
      // 每次按索引重建一条同源流：顺序推进与随机访问取到同一个值
      const local = mulberry32(hashString(base + '#' + index))
      return local()
    },
    pick<T>(items: readonly T[], index?: number): T {
      if (!Array.isArray(items) || items.length === 0) {
        throw new DeterminismError('E_DET_EMPTY', 'pick() needs a non-empty array')
      }
      const i = index === undefined ? Math.floor(stream.next() * items.length) : index
      if (!Number.isInteger(i) || i < 0 || i >= items.length) {
        throw new DeterminismError('E_DET_INDEX', 'pick index ' + String(i) + ' outside [0,' + (items.length - 1) + ']')
      }
      return items[i] as T
    }
  }
  return stream
}

/** 确定性抖动标量：同一 (seed,label,index) 恒等，与调用顺序无关。 */
export function jitter(seed: number, label: string, index: number, amplitude = 1): number {
  if (!Number.isFinite(amplitude)) {
    throw new DeterminismError('E_DET_AMPLITUDE', 'amplitude must be finite, got ' + String(amplitude))
  }
  const s = rngStream(seed, label)
  return (s.at(index) * 2 - 1) * amplitude
}

/**
 * Path-free world substream. The owner supplies the stable keys; this function
 * never treats an instance path, resource index, or input version as an identity.
 */
export function worldObjectStream(input: {
  worldSeed: number
  worldKey: string
  objectKey: string
  purpose: string
  generation?: { ruleKey: string; candidateKey: string }
}): RngStream {
  const { worldSeed, worldKey, objectKey, purpose, generation } = input
  const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0
  if (
    !Number.isInteger(worldSeed) ||
    ![worldKey, objectKey, purpose].every(text) ||
    (generation !== undefined && (!generation || !text(generation.ruleKey) || !text(generation.candidateKey)))
  )
    throw new DeterminismError('E_DET_WORLD_IDENTITY', 'world, object, purpose and any generation need explicit keys')
  return rngStream(
    0,
    JSON.stringify([
      worldSeed,
      worldKey,
      objectKey,
      purpose,
      generation?.ruleKey ?? null,
      generation?.candidateKey ?? null
    ])
  )
}
