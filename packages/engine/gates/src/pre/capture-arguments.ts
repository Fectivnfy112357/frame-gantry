import { REQUIRED_FLAGS } from '@framegantry/runtime'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export const captureArgumentsGate: Gate = {
  id: 'G11',
  stage: 'B',
  title: '环境（c argv 构造）',
  run(ctx: GateContext) {
    const out = []
    const argv = ctx.argv ?? []
    if (argv.length === 0) {
      return [
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-NO-ARGV',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'argv',
          field: 'argv',
          current: 'absent',
          limit: 'buildHyperframesArgv output',
          remediation: 'run the render path so the argv can be judged',
          evidence: 'packages/engine/runtime/src/argv.ts',
          stage: 'B',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }
    for (const f of REQUIRED_FLAGS) {
      if (!argv.includes(f)) {
        out.push(
          makeVerdict({
            gateId: 'G11',
            ruleId: 'G11/ENV-FLAG-MISSING',
            status: 'block',
            objectKind: 'env',
            objectId: 'argv',
            field: 'argv',
            current: f + ' absent',
            limit: 'all of ' + REQUIRED_FLAGS.join(' '),
            remediation: 'add ' + f + ' to runtime/src/argv.ts REQUIRED_FLAGS and re-render',
            evidence: 'packages/engine/runtime/src/argv.ts',
            stage: 'B',
            inputTrust: ['B']
          })
        )
      }
    }
    const workers = Number((argv.find((a) => a.startsWith('--workers=')) ?? '--workers=1').split('=')[1])
    if (workers > 1 && !ctx.overrides.envDrift) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-WORKERS-DRIFT',
          status: 'block',
          objectKind: 'env',
          objectId: 'argv',
          field: '--workers',
          current: String(workers),
          limit: '1 unless --env-drift',
          remediation: 'set --workers 1 or add --env-drift (output becomes C3/unverified)',
          evidence: 'packages/engine/runtime/src/argv.ts',
          stage: 'B',
          inputTrust: ['B'],
          semantic: 'F3'
        })
      )
    }
    if (ctx.faultInjection) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-FAULT-INJECTION',
          status: 'block',
          objectKind: 'env',
          objectId: 'argv',
          field: 'faultInjection.dropFlags',
          current: (ctx.faultInjection.dropFlags ?? []).join(','),
          limit: 'no dropped REQUIRED_FLAGS for a deliverable run',
          remediation: 'run without fault injection; fx- fixtures are diagnostic only',
          evidence: 'packages/engine/runtime/src/argv.ts',
          stage: 'B',
          inputTrust: ['B']
        })
      )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-ARGV-OK',
          status: 'pass',
          objectKind: 'env',
          objectId: 'argv',
          current: 'all required flags present',
          limit: 'REQUIRED_FLAGS honoured',
          stage: 'B',
          inputTrust: ['B']
        })
      )
    return out
  }
}
