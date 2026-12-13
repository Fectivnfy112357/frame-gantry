import { join } from 'node:path'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'
import { CAPTURE_BROWSER } from '@framegantry/runtime'

/**
 * 运行环境（C 段）：只有探针真的能给出证据的两条 —— 捕获浏览器版本 与 WebGL 上下文。
 * flags 与 captureMode 依赖一次真实渲染，探针阶段无法观测；它们在同 gateId 的 M 段实现
 * （mid/captured-backend.ts）。
 */
export const browserBackendGate: Gate = {
  id: 'G11',
  stage: 'C',
  title: '环境（b 探针）',
  run(ctx: GateContext) {
    const p = ctx.probe
    if (!p)
      return [
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-NO-PROBE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'probe',
          field: 'probe',
          current: 'absent',
          limit: 'ProbeReport',
          remediation: 'run the probe entry so the backend can be judged',
          evidence: join(ctx.workDir, 'probe.json'),
          stage: 'C',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    const out = []
    //候选版本模式下把「期望值」临时替换为候选值，否则必然构成循环
    const expectedVersion = ctx.candidateProbe?.candidateVersion ?? CAPTURE_BROWSER.version
    if (p.chromeVersion !== expectedVersion) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-CHROME-VERSION',
          status: 'block',
          objectKind: 'env',
          objectId: 'chrome',
          field: 'chromeVersion',
          current: p.chromeVersion,
          limit: expectedVersion + (ctx.candidateProbe ? ' (--candidate-version)' : ' (capture browser)'),
          remediation:
            'install the capture browser build or run the G28 candidate flow before changing CAPTURE_BROWSER',
          evidence: join(ctx.workDir, 'probe.json') + '#/chromeVersion',
          measuredBy: 'chrome@' + p.chromeVersion,
          stage: 'C',
          inputTrust: ['X']
        })
      )
    }
    if (!p.webglContextCreated && ctx.plan.envRequirement.requiresWebGL) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-WEBGL-FAIL',
          status: 'block',
          objectKind: 'env',
          objectId: 'webgl',
          field: 'webglContextCreated',
          current: 'false',
          limit:
            'true when a component requires WebGL; WebGL2 specifically when the project requires three (no WebGL1 fallback)',
          remediation: 'enable SwiftShader (--no-browser-gpu) or remove the WebGL-dependent component',
          evidence: join(ctx.workDir, 'probe.json') + '#/webglContextCreated',
          measuredBy: 'chrome@' + p.chromeVersion,
          stage: 'C',
          inputTrust: ['X'],
          semantic: 'F3'
        })
      )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-BACKEND-OK',
          status: 'pass',
          objectKind: 'env',
          objectId: 'chrome@' + p.chromeVersion,
          field: 'chromeVersion',
          current: 'capture browser version + webgl ok',
          limit: CAPTURE_BROWSER.version,
          measuredBy: 'chrome@' + p.chromeVersion,
          stage: 'C',
          inputTrust: ['X']
        })
      )
    return out
  }
}
