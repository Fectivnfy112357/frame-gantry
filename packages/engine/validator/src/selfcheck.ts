import type { RuleResult } from '@framegantry/schema'
import { rule } from './rules/shared.ts'

/** VAL-SELF-001：校验器自身/工具异常 ≠ 内容不合格，必须单列为 error 并写「工具异常」。 */
export function selfError(e: unknown): RuleResult {
  const msg = e instanceof Error ? e.message : String(e)
  return rule('VAL-SELF-001', 'error', 'tool error (not a content failure): ' + msg.slice(0, 200))
}
