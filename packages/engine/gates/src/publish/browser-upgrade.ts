import { EXPECTED_GL_FLAGS, graphicsIssue } from '@framegantry/runtime'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'
import { inspectRegressionReport, requiredRegressionChecks } from './regression-report.ts'

/**
 * 浏览器升级：Chrome 升级回归（架构 7.7）。
 *
 * 触发条件是「修改锁定版本」这件事，不是每次渲染——所以没有候选流程时**不阻断**，
 * 只留一条 NOT-TRIGGERED 的 pass（GT-G28-03 专门证明这里没有循环：
 * 「运行环境 期望锁定值」与「在候选版本上跑」本来会互相矛盾，用 --candidate-version
 * 把期望值临时替换成候选值来解决）。
 */
export const browserUpgradeGate: Gate = {
  id: 'G28',
  stage: 'PUB',
  title: 'Chrome 升级回归',
  run(ctx: GateContext) {
    const cp = ctx.candidateProbe
    if (!cp) {
      return [
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/NOT-TRIGGERED',
          status: 'pass',
          objectKind: 'env',
          objectId: 'chrome',
          field: 'candidateVersion',
          current: 'no lock change attempted in this run',
          limit: 'only a --candidate-version run can judge an upgrade',
          remediation: 'run with --candidate-version <v> before changing LOCKED_VERSIONS.chrome',
          evidence: 'packages/engine/runtime/src/chrome-lock.ts',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    }

    const out = []
    if (cp.chromeVersion !== cp.candidateVersion) {
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/ENV-CANDIDATE-VERSION',
          status: 'block',
          objectKind: 'env',
          objectId: 'chrome@' + cp.chromeVersion,
          field: 'chromeVersion',
          current: cp.chromeVersion,
          limit: cp.candidateVersion + ' (the --candidate-version value)',
          remediation: 'point HYPERFRAMES_BROWSER_PATH at the candidate build so the probe measures that build',
          evidence: 'out/browserUpgradeGate/candidate-probe.json#/chromeVersion',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F1'
        })
      )
    }

    if (!cp.probeAvailable) {
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/ENV-CANDIDATE-PROBE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'chrome@' + cp.chromeVersion,
          field: 'probeAvailable',
          current: 'the candidate probe did not run',
          limit: 'a ProbeReport from the candidate build',
          remediation:
            'run the candidate flow with a reachable browser (HYPERFRAMES_BROWSER_PATH) so the probe returns',
          evidence: 'out/browserUpgradeGate/candidate-probe.json',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    } else if (!cp.webglContextCreated) {
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/ENV-CANDIDATE-PROBE',
          status: 'block',
          objectKind: 'env',
          objectId: 'chrome@' + cp.chromeVersion,
          field: 'webglContextCreated',
          current: 'webglContextCreated=false',
          limit: 'true on the candidate version',
          remediation:
            'do not change LOCKED_VERSIONS.chrome until a candidate passes G11b with a created WebGL context',
          evidence: 'out/browserUpgradeGate/candidate-probe.json#/webglContextCreated',
          measuredBy: 'chrome@' + cp.chromeVersion,
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F1'
        })
      )
    }

    const issue = graphicsIssue(cp, cp.graphics ?? [], true)
    if (issue) {
      const missing = issue === 'unobserved'
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/ENV-CANDIDATE-PROBE',
          status: missing ? 'needs-evidence' : 'block',
          objectKind: 'env',
          objectId: 'chrome@' + cp.chromeVersion,
          field: 'graphics',
          current: issue,
          limit: 'a single hardware renderer observed in the candidate context',
          remediation: 'render a WebGL scene on the candidate browser and record its device',
          evidence: 'out/browserUpgradeGate/candidate-probe.json#/graphics',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: missing ? 'F2' : 'F1'
        })
      )
    }
    if (cp.flagsSource === 'none' || cp.chromeFlagsBackend.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/ENV-CANDIDATE-FLAGS',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'chrome@' + cp.chromeVersion,
          field: 'chromeFlagsBackend',
          current: 'no gl= line on the candidate run',
          limit: JSON.stringify([...EXPECTED_GL_FLAGS]),
          remediation: 'run a real render on the candidate build so the backend flags can be observed',
          evidence: 'out/browserUpgradeGate/candidate-probe.json#/chromeFlagsBackend',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    } else {
      const actual = [...cp.chromeFlagsBackend].sort()
      const expected = [...EXPECTED_GL_FLAGS].sort()
      if (actual.length !== expected.length || actual.some((f, i) => f !== expected[i])) {
        out.push(
          makeVerdict({
            gateId: 'G28',
            ruleId: 'G28/ENV-CANDIDATE-FLAGS',
            status: 'block',
            objectKind: 'env',
            objectId: 'chrome@' + cp.chromeVersion,
            field: 'chromeFlagsBackend',
            current: JSON.stringify(actual),
            limit: JSON.stringify(expected),
            remediation: 'keep --browser-gpu on the candidate run',
            evidence: 'out/browserUpgradeGate/candidate-probe.json#/chromeFlagsBackend',
            stage: 'PUB',
            inputTrust: ['X'],
            semantic: 'F1'
          })
        )
      }
    }

    if (cp.captureModeActual === 'unknown') {
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/ENV-CANDIDATE-CAPTURE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'chrome@' + cp.chromeVersion,
          field: 'captureModeActual',
          current: 'unknown',
          limit: 'screenshot',
          remediation: 'keep --debug on the candidate run so the capture mode is observable',
          evidence: 'out/browserUpgradeGate/candidate-probe.json#/captureModeActual',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    } else if (cp.captureModeActual !== 'screenshot') {
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/ENV-CANDIDATE-CAPTURE',
          status: 'block',
          objectKind: 'env',
          objectId: 'chrome@' + cp.chromeVersion,
          field: 'captureModeActual',
          current: cp.captureModeActual,
          limit: 'screenshot',
          remediation: 'keep --experimental-fast-capture=false on the candidate run',
          evidence: 'out/browserUpgradeGate/candidate-probe.json#/captureModeActual',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F1'
        })
      )
    }

    const report = ctx.publish?.regressionReport
    if (!report) {
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/REPORT-MISSING',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport',
          current: 'candidate run without a regression report',
          limit: 'a report covering sequential re-render, seek, spec and the validator suite',
          remediation: 'pass --regression-report <path> with the candidate run',
          evidence: 'components/registry/regression-report.json',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F1'
        })
      )
    } else {
      const { malformed, failure, missing } = inspectRegressionReport(report)
      if (failure) {
        out.push(
          makeVerdict({
            gateId: 'G28',
            ruleId: 'G28/REPORT-FAILED',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: malformed ? 'publish.regressionReport' : 'publish.regressionReport.status',
            current: failure,
            limit: 'pass with all four items passing',
            remediation: 'fix the regression failures before bumping the locked Chrome version',
            evidence: 'components/registry/regression-report.json',
            stage: 'PUB',
            inputTrust: ['X'],
            semantic: 'F1'
          })
        )
      }
      if (missing.length > 0) {
        out.push(
          makeVerdict({
            gateId: 'G28',
            ruleId: 'G28/REPORT-INCOMPLETE',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: 'publish.regressionReport',
            current: 'missing ' + missing.join(','),
            limit: requiredRegressionChecks,
            remediation: 'add the missing checks to the candidate regression report',
            evidence: 'components/registry/regression-report.json',
            stage: 'PUB',
            inputTrust: ['X'],
            semantic: 'F1'
          })
        )
      }
      if (!malformed && ctx.plan.envRequirement.requiresThree && !(report.hostChains ?? []).includes('3d')) {
        out.push(
          makeVerdict({
            gateId: 'G28',
            ruleId: 'G28/REPORT-HOST-CHAIN-3D',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: 'publish.regressionReport.hostChains[]',
            current: (report.hostChains ?? []).join(',') || '<empty>',
            limit: 'must include 3d when the project has three components',
            remediation: 'add a 3D chain run to the candidate regression report',
            evidence: 'components/registry/regression-report.json#/hostChains',
            stage: 'PUB',
            inputTrust: ['X'],
            semantic: 'F1'
          })
        )
      }
    }

    if (out.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G28',
          ruleId: 'G28/CANDIDATE-OK',
          status: 'pass',
          objectKind: 'env',
          objectId: 'chrome@' + cp.chromeVersion,
          field: 'webglContextCreated',
          current: 'candidate ' + cp.chromeVersion + ' creates a WebGL context and the regression report is complete',
          limit: cp.candidateVersion,
          measuredBy: 'chrome@' + cp.chromeVersion,
          evidence: 'out/browserUpgradeGate/candidate-probe.json',
          stage: 'PUB',
          inputTrust: ['X']
        })
      )
    }
    return out
  }
}
