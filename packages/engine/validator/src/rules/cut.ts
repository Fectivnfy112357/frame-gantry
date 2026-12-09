import type { RuleResult } from '@framegantry/schema'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import { rule, attributeFrame } from './shared.ts'
import type { RuleInput } from './shared.ts'

/** VAL-CUT-001/002/003：缺失 / 多余 / 错位超出容差。 */
export function ruleCut(i: RuleInput): RuleResult[] {
  const threshold = i.plan.thresholds?.cutThreshold ?? DEFAULT_THRESHOLDS.cutThreshold
  const tolerance = i.plan.thresholds?.cutToleranceFrames ?? DEFAULT_THRESHOLDS.cutToleranceFrames
  const observed: number[] = []
  for (const [idx, s] of i.frames.entries()) {
    if ((s.diffPrev ?? 0) < threshold) continue
    const win = i.frames.slice(Math.max(0, idx - 3), idx + 4)
    if (win.every((w) => (w.diffPrev ?? 0) <= (s.diffPrev ?? 0))) observed.push(s.frame)
  }
  const declared = i.plan.cuts.filter((c) => c.kind === 'hard').map((c) => c.frame)
  const out: RuleResult[] = []
  const claimed = new Set<number>()
  for (const d of declared) {
    const hit = observed.find((o) => Math.abs(o - d) <= tolerance)
    if (hit !== undefined) {
      claimed.add(hit)
      continue
    }
    const near = observed.find((o) => Math.abs(o - d) <= Math.max(6, tolerance * 3))
    if (near !== undefined) {
      claimed.add(near)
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
  for (const o of observed) {
    if (claimed.has(o)) continue
    if (declared.some((d) => Math.abs(o - d) <= Math.max(6, tolerance * 3))) continue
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
