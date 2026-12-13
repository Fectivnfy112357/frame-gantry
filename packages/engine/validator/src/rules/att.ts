import type { RuleResult } from '@framegantry/schema'
import { rule } from './shared.ts'

/**
 * VAL-ATT-001：归因完备性。画面类失败必须带 frameRange；无法归因（project-level）本身就是失败。
 * 归因区间重叠或与重算表矛盾在 问题归因 层判定（需要重算的归因表）。
 */
export function ruleAtt(rules: RuleResult[]): RuleResult[] {
  const out: RuleResult[] = []
  for (const r of rules) {
    if (r.status !== 'fail' && r.status !== 'error') continue
    const isPicture = /^VAL-(BLK|DFR|CUT|COL)/.test(r.ruleId)
    if (!r.objectRef) {
      out.push(
        rule(
          'VAL-ATT-001',
          'fail',
          r.ruleId + ' reported without an objectRef',
          { kind: 'project', id: 'unattributed' },
          r.ruleId,
          'component id + frameRange'
        )
      )
      continue
    }
    if (isPicture && !r.objectRef.frameRange) {
      out.push(
        rule(
          'VAL-ATT-001',
          'fail',
          r.ruleId + ' picture failure without a frameRange',
          r.objectRef,
          'missing frameRange',
          'frameRange required'
        )
      )
    }
  }
  if (out.length === 0) out.push(rule('VAL-ATT-001', 'pass', 'every failure carries an attributable objectRef'))
  return out
}
