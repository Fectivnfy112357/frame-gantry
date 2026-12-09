import type { RuleResult } from '@framegantry/schema'
import { rule } from './shared.ts'

/**
 * VAL-REP-001：逐帧文件字节比对（C1 的唯一依据）。
 * 另一条独立故障：像素相同但文件字节不同（PNG 块差异）→ H2 承诺被破坏，单独 fail。
 */
export function ruleRep(i: {
  firstHashes: string[]
  secondHashes: string[]
  firstPixelHashes?: string[]
  secondPixelHashes?: string[]
}): RuleResult[] {
  const out: RuleResult[] = []
  if (i.firstHashes.length !== i.secondHashes.length) {
    out.push(
      rule(
        'VAL-REP-002',
        'fail',
        'frame counts differ: ' + i.firstHashes.length + ' vs ' + i.secondHashes.length,
        { kind: 'frame-range', id: 'frames' },
        i.firstHashes.length,
        i.secondHashes.length
      )
    )
    return out
  }
  const diffs = i.firstHashes.map((h, k) => (h === i.secondHashes[k] ? -1 : k)).filter((k) => k >= 0)
  if (diffs.length > 0) {
    const k = diffs[0] as number
    const pixelSame = i.firstPixelHashes && i.secondPixelHashes && i.firstPixelHashes[k] === i.secondPixelHashes[k]
    out.push(
      rule(
        pixelSame ? 'VAL-REP-003' : 'VAL-REP-001',
        'fail',
        diffs.length +
          ' frame(s) differ; first at frame ' +
          k +
          (pixelSame ? ' (pixels identical, bytes differ → H2 broken)' : ''),
        { kind: 'frame-range', id: 'frame ' + k, frameRange: { start: k, end: k + 1 } },
        diffs.length,
        0
      )
    )
  } else {
    out.push(rule('VAL-REP-001', 'pass', 'all ' + i.firstHashes.length + ' frames are byte-identical'))
  }
  return out
}
