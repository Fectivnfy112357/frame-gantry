import { checkRegressionReportShape, touchesLockfile } from '@framegantry/schema'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

const REQUIRED_ITEMS = ['sequentialRerender', 'seek', 'spec', 'validator'] as const

/**
 * G27：依赖与版本（§4.3 判据 ①–④）。
 * ① lockfile 相对基线有变更时必须附回归报告且 status==='pass'
 * ② 报告必须含四项（顺序复渲 / 独立 seek / 规格核验 / Validator 全套）
 * ③ 新增依赖必须记录包名/版本/许可字符串（依赖只作本机工具，不分发、不核许可条款）
 * ④ 宿主类依赖版本变更时，回归报告必须含 3D 与 Pixi 两条链路（仅当项目含对应模态）
 * 基线是本地 main 的 HEAD（上一个已验收状态，不打版本标签）；
 * main 不可用时不得假装通过：报 needs-evidence（G27/PUB-BASELINE-UNAVAILABLE）。
 */
export const g27: Gate = {
  id: 'G27',
  stage: 'PUB',
  title: '依赖与版本',
  run(ctx: GateContext) {
    const audit = ctx.publish
    const baseline = audit?.baseline
    if (!baseline || !baseline.available) {
      return [
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-BASELINE-UNAVAILABLE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'baseline',
          field: 'publish.baseline',
          current: 'no diff base (local main HEAD unavailable)',
          limit: 'the local main branch to diff the lockfile against (main HEAD is the last accepted state)',
          remediation: 'run the publish audit in a clone that has the local main branch (no version tag is created)',
          evidence: 'git rev-parse main',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    }
    const diff = baseline.diffFiles ?? []
    const base = baseline.ref ?? 'main'
    if (!touchesLockfile(diff)) {
      return [
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-NO-DIFF',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'package-lock.json',
          current: 'unchanged since ' + base,
          limit: 'no regression report needed when the lockfile did not move',
          evidence: 'git diff --name-only ' + base,
          stage: 'PUB',
          inputTrust: ['X']
        })
      ]
    }

    const report = audit?.regressionReport
    if (!report) {
      return [
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-REGRESSION-MISSING',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport',
          current: 'lockfile changed, no report',
          limit: 'a regression report with status=pass',
          remediation: 'run the four regression checks and pass the report with --regression-report <path>',
          evidence: 'src/components/registry/regression-report.json',
          stage: 'PUB',
          inputTrust: ['X']
        })
      ]
    }
    const out = []
    // 形态先过：占位符模板 / 项里 status 不是 pass|fail 之类，一律不得当成报告继续读
    const shape = checkRegressionReportShape(report)
    if (!shape.ok) {
      out.push(
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-REPORT-MALFORMED',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport',
          current: shape.issues.join('; '),
          limit:
            'status + four items with status pass|fail (see src/components/registry/regression-report.template.json)',
          remediation: 'fill the template (src/components/registry/regression-report.template.json) with real results',
          evidence: 'src/components/registry/regression-report.json',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F1'
        })
      )
      return out
    }
    if (report.status !== 'pass') {
      out.push(
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-REGRESSION-FAILED',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport.status',
          current: report.status,
          limit: 'pass',
          remediation: 'fix the regression failures before bumping the lockfile',
          evidence: 'src/components/registry/regression-report.json#/status',
          stage: 'PUB',
          inputTrust: ['X']
        })
      )
    }
    const failedItems = REQUIRED_ITEMS.filter((k) => report[k]?.status === 'fail')
    if (report.status === 'pass' && failedItems.length > 0) {
      out.push(
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-REPORT-INCONSISTENT',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport.status',
          current: 'pass with failing items: ' + failedItems.join(','),
          limit: 'status=pass requires all four items to pass',
          remediation: 'set the report status to fail and fix the failing checks before bumping the lockfile',
          evidence: 'src/components/registry/regression-report.json#/status',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F1'
        })
      )
    }
    const missing = REQUIRED_ITEMS.filter((k) => report[k] === undefined)
    if (missing.length > 0) {
      out.push(
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-REPORT-INCOMPLETE',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport',
          current: 'missing ' + missing.join(','),
          limit: REQUIRED_ITEMS.join(' + '),
          remediation: 'add the missing checks to the regression report (sequential re-render, seek, spec, validator)',
          evidence: 'src/components/registry/regression-report.json',
          stage: 'PUB',
          inputTrust: ['X']
        })
      )
    }
    const noLicense = (report.newDependencies ?? []).filter((d) => !d.license || !d.license.trim())
    if (noLicense.length > 0) {
      out.push(
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-DEP-LICENSE',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport.newDependencies[]',
          current: noLicense.map((d) => d.name + '@' + d.version).join(','),
          limit: 'name + version + license string for every new dependency',
          remediation: 'record the license string for ' + (noLicense[0]?.name ?? 'the new dependency'),
          evidence: 'src/components/registry/regression-report.json',
          stage: 'PUB',
          inputTrust: ['X']
        })
      )
    }
    const chains = report.hostChains ?? []
    if (ctx.plan.envRequirement.requiresThree && !chains.includes('3d')) {
      out.push(
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-HOST-CHAIN-3D',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport.hostChains[]',
          current: chains.join(',') || '<empty>',
          limit: 'must include 3d when the project has three components',
          remediation: 'add a 3D chain run to the regression report, or drop the host dependency bump',
          evidence: 'src/components/registry/regression-report.json#/hostChains',
          stage: 'PUB',
          inputTrust: ['X']
        })
      )
    }
    if (ctx.plan.envRequirement.requiresPixi && !chains.includes('pixi')) {
      out.push(
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-HOST-CHAIN-PIXI',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'publish.regressionReport.hostChains[]',
          current: chains.join(',') || '<empty>',
          limit: 'must include pixi when the project has pixi components',
          remediation: 'add a Pixi chain run to the regression report, or drop the host dependency bump',
          evidence: 'src/components/registry/regression-report.json#/hostChains',
          stage: 'PUB',
          inputTrust: ['X']
        })
      )
    }
    if (out.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G27',
          ruleId: 'G27/PUB-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'package-lock.json',
          current: 'lockfile moved since ' + base + ', report covers four checks',
          limit: 'regression report with status=pass',
          evidence: 'src/components/registry/regression-report.json',
          stage: 'PUB',
          inputTrust: ['X']
        })
      )
    }
    return out
  }
}
