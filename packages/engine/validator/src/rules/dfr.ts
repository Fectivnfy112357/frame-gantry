import type { RuleResult } from '@framegantry/schema'
import { rule, attributeFrame, stillLimitFor, runsOf } from './shared.ts'
import type { RuleInput } from './shared.ts'

/** VAL-DFR-001：连续相同帧（像素 hash 相等）的重复次数超过该区间的死帧上限。 */
export function ruleDfr(i: RuleInput): RuleResult[] {
  const out: RuleResult[] = []
  for (const run of runsOf(i.frames, (a, b) => a.pixelSha256 === b.pixelSha256)) {
    const repeated = run.length - 1
    const startFrame = i.frames[run.start]!.frame
    const limit = stillLimitFor(startFrame, i.plan, i.manifests)
    if (repeated > limit) {
      out.push(
        rule(
          'VAL-DFR-001',
          'fail',
          run.length + ' identical frames (' + repeated + ' repeats) exceed maxStillFrames',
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
