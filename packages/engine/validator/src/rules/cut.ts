import { analyzeCuts } from '../cut-peaks.ts'
import type { RuleResult } from '@framegantry/schema'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import { rule, attributeFrame } from './shared.ts'
import type { RuleInput } from './shared.ts'

/** VAL-CUT-001/002/003：缺失 / 多余 / 错位超出容差。 */
export function ruleCut(i: RuleInput): RuleResult[] {
  const threshold = i.plan.thresholds?.cutThreshold ?? DEFAULT_THRESHOLDS.cutThreshold
  const tolerance = i.plan.thresholds?.cutToleranceFrames ?? DEFAULT_THRESHOLDS.cutToleranceFrames
  const { observed, declaredHard: declared, matches, extra } = analyzeCuts(i.plan, i.frames, threshold, tolerance)
  const out: RuleResult[] = []
  for (const [index, d] of declared.entries()) {
    const near = matches.get(index)
    if (near !== undefined) {
      if (Math.abs(near - d) <= tolerance) continue
      out.push(
        rule(
          'VAL-CUT-003',
          'fail',
          'cut at ' + near + ' is ' + Math.abs(near - d) + ' frames off the declared ' + d,
          attributeFrame(near, i.plan),
          near,
          d
        )
      )
      continue
    }
    out.push(
      rule('VAL-CUT-001', 'fail', 'declared cut at ' + d + ' was not observed', attributeFrame(d, i.plan), 'missing', d)
    )
  }
  for (const o of extra) {
    out.push(
      rule(
        'VAL-CUT-002',
        'fail',
        'observed cut at ' + o + ' was not declared',
        attributeFrame(o, i.plan),
        o,
        declared.join(',')
      )
    )
  }
  if (out.length === 0)
    out.push(
      rule('VAL-CUT-001', 'pass', 'observed [' + observed.join(',') + '] matches declared [' + declared.join(',') + ']')
    )
  return out
}
