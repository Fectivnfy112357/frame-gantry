import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import type { RuleResult } from '@framegantry/schema'
import { rule, attributeFrame, stillWindows } from './shared.ts'
import type { RuleInput } from './shared.ts'

/** VAL-DFR-001：连续相同帧（像素 hash 相等）的重复次数超过该区间的死帧上限。 */
export function ruleDfr(i: RuleInput): RuleResult[] {
  const out: RuleResult[] = []
  for (const { frame: startFrame, limit, repeated } of stillWindows(
    i.frames,
    i.plan,
    i.plan.thresholds?.maxStillFramesDefault ?? DEFAULT_THRESHOLDS.maxStillFramesDefault
  )) {
    if (repeated > limit) {
      out.push(
        rule(
          'VAL-DFR-001',
          'fail',
          repeated + 1 + ' identical frames (' + repeated + ' repeats) exceed maxStillFrames',
          attributeFrame(startFrame, i.plan),
          repeated,
          limit
        )
      )
    }
  }
  if (out.length === 0) out.push(rule('VAL-DFR-001', 'pass', 'no still run beyond its declared limit'))
  return out
}
