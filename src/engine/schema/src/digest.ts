import { createHash } from 'node:crypto'

/** 稳定序列化：对象键排序、无空格。用于 manifestDigest / digestOf。 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortDeep(value))
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep)
  if (value && typeof value === 'object') {
    const src = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(src).sort()) out[k] = sortDeep(src[k])
    return out
  }
  return value
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex')
}

export function digestOf(value: unknown): string {
  return sha256Hex(stableStringify(value))
}

/** 对一组 (key, digest) 排序后再 hash，得到与顺序无关的集合摘要。 */
export function sortedDigest(entries: ReadonlyArray<readonly [string, string]>): string {
  const sorted = [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return sha256Hex(sorted.map(([k, v]) => k + '@' + v).join('\n'))
}
