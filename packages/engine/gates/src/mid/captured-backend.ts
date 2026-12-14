import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'
import { EXPECTED_GL_FLAGS, graphicsIssue, requiresGraphics } from '@framegantry/runtime'

/**
 * 运行环境（M 段）：flags 与 captureMode 的实测判定。
 *  - actual 来自宿主启动日志的 gl= 行（真实观测），不是 argv 复述
 *  - 实际执行落到软件 → block（「观测到跑在硬件上」≠「没观测到」）
 *  - 完全没有观测 → needs-evidence（不得 pass）
 *  - captureMode 为 unknown（trace 与日志都没给）→ needs-evidence；beginframe → block
 */
export const capturedBackendGate: Gate = {
  id: 'G11',
  stage: 'M',
  title: '环境（b 实测：flags 与捕获模式）',
  run(ctx: GateContext) {
    const stage = ctx.frameStage
    if (!stage)
      return [
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-NO-STAGE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'render',
          field: 'frameStage',
          current: 'absent',
          limit: 'render result',
          remediation: 'render once so flags and capture mode can be observed',
          evidence: 'out/render-env.json',
          stage: 'M',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    const out = []
    const env = stage.renderEnv
    const actual = [...env.chromeFlagsBackend].sort()
    const expected = [...EXPECTED_GL_FLAGS].sort()
    const issue = graphicsIssue(env, stage.graphics ?? [], requiresGraphics(ctx.plan))

    if (issue) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-HARDWARE-GPU',
          status: issue === 'unobserved' ? 'needs-evidence' : 'block',
          objectKind: 'env',
          objectId: 'chrome',
          field: 'gpuModeObserved',
          current: issue,
          limit: 'hardware graphics context',
          remediation: 'verify the capture driver and retain __renderSdk:graphics from the real page',
          evidence: stage.renderLog.path,
          measuredBy: 'hyperframes@' + env.hostFramesVersion,
          stage: 'M',
          inputTrust: ['X']
        })
      )
    }

    if (env.flagsSource === 'none' || actual.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-FLAGS-UNOBSERVED',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'chrome',
          field: 'renderEnv.chromeFlagsBackend',
          current: 'no gl= line in the host launch log',
          limit: 'observed GL backend flags',
          remediation: 'keep --debug and the full host log so the launch line can be read',
          evidence: stage.renderLog.path,
          stage: 'M',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    } else if (actual.length !== expected.length || actual.some((f, i) => f !== expected[i])) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-FLAG-MISMATCH',
          status: 'block',
          objectKind: 'env',
          objectId: 'chrome',
          field: 'chromeFlagsBackend',
          current: JSON.stringify(actual),
          limit: JSON.stringify(expected) + ' (observed in the launch log)',
          remediation: 'keep --browser-gpu, and do not pass competing --use-gl/--use-angle flags',
          evidence: stage.renderLog.path,
          measuredBy: 'hyperframes@' + env.hostFramesVersion,
          stage: 'M',
          inputTrust: ['X']
        })
      )
    }

    const capture = env.captureModeActual
    if (capture === 'unknown') {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-CAPTURE-UNOBSERVED',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'capture',
          field: 'captureModeActual',
          current: 'unknown',
          limit: 'screenshot (observed)',
          remediation: 'keep --debug so the capture mode appears in the trace or the launch line',
          evidence: stage.renderLog.path,
          stage: 'M',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    } else if (capture !== 'screenshot') {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-CAPTURE-MODE',
          status: 'block',
          objectKind: 'env',
          objectId: 'capture',
          field: 'captureModeActual',
          current: capture,
          limit: 'screenshot (--experimental-fast-capture=false)',
          remediation: 'keep --experimental-fast-capture=false and check the Chrome version lock',
          evidence: stage.renderLog.path,
          measuredBy: 'hyperframes@' + env.hostFramesVersion,
          stage: 'M',
          inputTrust: ['X']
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
          objectId: 'chrome@' + env.chromeVersion,
          field: 'chromeFlagsBackend',
          current: 'observed ' + JSON.stringify(actual) + ' + screenshot',
          limit: 'hardware flags + screenshot',
          measuredBy: 'hyperframes@' + env.hostFramesVersion,
          stage: 'M',
          inputTrust: ['X']
        })
      )
    return out
  }
}
