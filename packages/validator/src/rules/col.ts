import type { RuleResult } from '@render-sdk/schema'
import { manifestKey } from '@render-sdk/schema'
import { rule } from './shared.ts'
import type { RuleInput } from './shared.ts'
import type { RegionResult } from '../scan.ts'

/**
 * VAL-COL-001：solid 采样区逐帧判定的最差帧越界。
 * ramp / palette / effect 的判据尚未实现（D3 未裁）→ 'incomplete'，绝不记 pass。
 */
export function ruleCol(i: RuleInput & { regions: RegionResult[] }): RuleResult[] {
  const out: RuleResult[] = []
  const regionByKey = new Map(i.regions.map((r) => [r.key, r]))
  for (const c of i.plan.components) {
    const m = i.manifests.get(manifestKey(c.id, c.version))
    for (const r of m?.acceptance.colorDeviation?.sampleRegions ?? []) {
      const expect = r.expect
      const key = c.id + '@' + c.version + '#' + r.id
      if (!expect) {
        out.push(
          rule(
            'VAL-COL-004',
            'fail',
            'region ' + r.id + ' has no expect',
            { kind: 'component', id: c.id + '@' + c.version },
            'absent',
            'solid|ramp|palette|effect|notJudged'
          )
        )
        continue
      }
      if (expect.kind === 'notJudged') continue
      if (expect.kind !== 'solid') {
        out.push(
          rule(
            'VAL-COL-002',
            'incomplete',
            'region ' + r.id + ' uses expect.kind=' + expect.kind + ' which has no official threshold yet (D3)',
            { kind: 'component', id: c.id + '@' + c.version },
            expect.kind,
            'implemented judgement'
          )
        )
        continue
      }
      const agg = regionByKey.get(key)
      if (!agg) {
        out.push(
          rule('VAL-COL-002', 'incomplete', 'region ' + r.id + ' was not scanned', {
            kind: 'component',
            id: c.id + '@' + c.version
          })
        )
        continue
      }
      if (agg.worstRatio > 0.05) {
        out.push(
          rule(
            'VAL-COL-001',
            'fail',
            'worst frame ' + agg.worstFrame + ': ' + Math.round(agg.worstRatio * 100) + '% of pixels beyond maxDelta',
            {
              kind: 'component',
              id: c.id + '@' + c.version,
              frameRange: { start: agg.worstFrame, end: agg.worstFrame + 1 }
            },
            agg.worstRatio,
            0.05
          )
        )
      } else {
        out.push(
          rule('VAL-COL-001', 'pass', 'region ' + r.id + ' within tolerance on all ' + agg.framesJudged + ' frames')
        )
      }
    }
  }
  if (out.length === 0) out.push(rule('VAL-COL-001', 'pass', 'no judged region'))
  return out
}
