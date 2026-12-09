import type { RuleResult } from '@framegantry/schema'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import { rule, attributeFrame, runsOf } from './shared.ts'
import type { RuleInput } from './shared.ts'

/** VAL-BLK-001：未声明黑场超过允许帧数。expectedBlack 必须带非空 reason 才豁免。 */
export function ruleBlk(i: RuleInput): RuleResult[] {
  const threshold = i.plan.thresholds?.blackLumaThreshold ?? DEFAULT_THRESHOLDS.blackLumaThreshold
  const allowed = i.plan.thresholds?.blackFrameAllowed ?? DEFAULT_THRESHOLDS.blackFrameAllowed
  const out: RuleResult[] = []
  const blackFlags = i.frames.map((f) => f.meanLuma < threshold)
  for (const run of runsOf(blackFlags, (a, b) => a === b)) {
    if (!blackFlags[run.start]) continue
    const startFrame = i.frames[run.start]!.frame
    const endFrame = i.frames[run.end]!.frame
    const declared = i.plan.expectedBlack.find(
      (e) => e.startFrame <= startFrame && e.endFrame >= endFrame && e.reason.trim().length > 0
    )
    if (declared) continue
    if (run.length <= allowed) continue
    out.push(
      rule(
        'VAL-BLK-001',
        'fail',
        run.length + ' consecutive black frames without an expectedBlack declaration',
        attributeFrame(startFrame, i.plan),
        run.length,
        allowed
      )
    )
  }
  if (out.length === 0) out.push(rule('VAL-BLK-001', 'pass', 'no undeclared black run'))
  return out
}
