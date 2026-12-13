import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

/**
 * 主题（M 段）：渲染期越权读主题 token。
 * 观测来自注入的 Proxy（host bootstrap 把未声明 token 的读取写成 __renderSdk:theme-violation 日志行）。
 * 没有观测通道 → needs-evidence（不得 pass）。
 */
export const themeUsageGate: Gate = {
  id: 'G3',
  stage: 'M',
  title: '主题（3b 越权读）',
  run(ctx: GateContext) {
    const violations = ctx.themeViolations
    if (!violations) {
      return [
        makeVerdict({
          gateId: 'G3',
          ruleId: 'G3/THEME-GUARD-UNOBSERVED',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'themeGuard',
          field: 'themeViolations',
          current: 'no guard observation',
          limit: 'per-instance theme read counts',
          remediation: 'keep --debug and the injected theme guard so unauthorised reads can be counted',
          evidence: 'compiler/src/host-template.ts (injected guard) + runtime/src/index.ts (log parser)',
          stage: 'M',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    }
    if (violations.length === 0) {
      return [
        makeVerdict({
          gateId: 'G3',
          ruleId: 'G3/THEME-GUARD-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'themeTokens.consumes',
          current: '0 unauthorised token reads',
          limit: 'declared consumes only',
          stage: 'M',
          inputTrust: ['X']
        })
      ]
    }
    const seen = new Set<string>()
    const out = []
    for (const v of violations) {
      const key = v.instance + '#' + v.token
      if (seen.has(key)) continue
      seen.add(key)
      out.push(
        makeVerdict({
          gateId: 'G3',
          ruleId: 'G3/THEME-UNAUTHORIZED-READ',
          status: 'block',
          objectKind: 'instance',
          objectId: v.instance,
          field: 'themeTokens.consumes',
          current: v.token,
          limit: 'token must be listed in manifest.themeTokens.consumes',
          remediation: 'declare ' + v.token + ' in the instance manifest consumes, or read the declared role instead',
          evidence: 'out/hyperframes.log#theme-violation',
          stage: 'M',
          inputTrust: ['X']
        })
      )
    }
    return out
  }
}
