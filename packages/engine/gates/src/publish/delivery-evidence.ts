import { isDeepStrictEqual } from 'node:util'
import {
  FINGERPRINT_FIELDS,
  NON_PASS_STATUSES,
  waiverIsCurrent,
  digestOf,
  fingerprintPlanDigest,
  type RenderFingerprint
} from '@framegantry/schema'
import { STAGE_GATE_IDS, makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

/** 从当前输入与实际捕获提取证据，不用本机猜测缺失的设备、版本或降级记录。 */
export function observedFingerprint(ctx: GateContext): Partial<RenderFingerprint> {
  const { plan, artifact, capture } = ctx
  const env = capture?.renderEnv
  return {
    projectDigest: digestOf(ctx.project),
    planDigest: fingerprintPlanDigest(plan),
    ...(artifact ? { themeDigest: digestOf(artifact.themeResolved) } : {}),
    registryDigest: digestOf(plan.components.map((c) => [c.instancePath, c.manifestDigest])),
    moduleDigest: digestOf(plan.components.map((c) => [c.instancePath, c.moduleDigest])),
    assetDigest: digestOf(plan.assets),
    sdkVersion: plan.sdkVersion,
    width: plan.outputWidth,
    height: plan.outputHeight,
    fps: plan.fps,
    durationFrames: plan.durationFrames,
    seed: plan.seed,
    renderMode: plan.renderMode,
    thresholds: plan.thresholds,
    ...(env
      ? {
          hostFramesVersion: env.hostFramesVersion,
          chromeVersion: env.chromeVersion,
          chromeFlagsBackend: env.chromeFlagsBackend,
          hostDerivedFlags: env.hostDerivedFlags,
          rasterBackend: env.rasterBackend,
          captureModeActual: env.captureModeActual,
          workers: env.workers,
          ...(env.ffmpegVersion ? { ffmpegVersion: env.ffmpegVersion } : {}),
          ...(env.ffprobeVersion ? { ffprobeVersion: env.ffprobeVersion } : {})
        }
      : {}),
    ...(capture?.variantSelections ? { variantSelections: capture.variantSelections } : {}),
    ...(capture?.authoringDegraded ? { authoringDegraded: capture.authoringDegraded } : {})
  }
}

/**
 * 交付证据：交付一致性与留痕（判据 1–7，逐条都有对应 verdict）。
 *  (1) gatesExecuted ⊇ plan.gates，区分 skippedByChoice / skippedByBlock
 *  (2) 每个 forcedGates 有 reason + operator
 *  (3) forcedGates > 0 或 envDrift → status !== 'qualified'
 *  (4) 每个 waiver 三要素齐全、主体≠审批方、未过期
 *  (5) status==='qualified' 时不得存在 not-implemented/needs-threshold/needs-evidence
 *  (6) faultInjectionFlags > 0 → 一律拒绝（不论 force）
 *  (7) entry==='render' 的产物被 publish 拒绝
 */
export const deliveryEvidenceGate: Gate = {
  id: 'G31',
  stage: 'PUB',
  title: '交付一致性与留痕',
  run(ctx: GateContext) {
    const out = []
    const prior = ctx.priorVerdicts ?? []
    const forced = ctx.overrides.forced
    const envDrift = ctx.overrides.envDrift
    const forcedG31 = forced.find((f) => f.gateId === 'G31')

    // (1) 跳门检测
    const skippedByBlock = new Set(ctx.skippedByBlock ?? [])
    const declared = ctx.requiredGateIds ?? ctx.plan.gates
    const fp = ctx.fingerprint
    const executed = new Set(prior.map((v) => v.gateId))
    const conflicts: string[] = []
    const missing: string[] = []
    if (fp) {
      const observed = observedFingerprint(ctx)
      for (const field of FINGERPRINT_FIELDS) {
        const value = fp[field]
        if (value === undefined && field === 'skippedByBlock') continue
        if (
          value === undefined ||
          (value === null && field !== 'baselineId' && field !== 'baselineSource') ||
          (typeof value === 'string' && (!value.trim() || value === 'unknown'))
        )
          missing.push(field)
        else if (observed[field] !== undefined && !isDeepStrictEqual(observed[field], value)) conflicts.push(field)
      }
      if (!ctx.capture?.renderEnv) missing.push('capture.renderEnv')
      else if (
        ctx.capture.exitCode !== 0 ||
        ctx.capture.signal ||
        ctx.capture.killed ||
        ctx.capture.frameCount !== ctx.plan.durationFrames
      )
        conflicts.push('capture')
      if (fp.entry !== undefined && (fp.entry !== 'full' || (ctx.entry !== undefined && fp.entry !== ctx.entry)))
        conflicts.push('entry')
      if (fp.status !== undefined && fp.status !== 'qualified' && fp.status !== 'unverified') conflicts.push('status')
      if (
        fp.gatesExecuted !== undefined &&
        (!Array.isArray(fp.gatesExecuted) ||
          !isDeepStrictEqual(new Set(fp.gatesExecuted.filter((id) => id !== 'G31')), executed))
      )
        conflicts.push('gatesExecuted')
      if (fp.forcedGates !== undefined && !isDeepStrictEqual(fp.forcedGates, forced)) conflicts.push('forcedGates')
      if (fp.waivers !== undefined && !isDeepStrictEqual(fp.waivers, ctx.overrides.waivers)) conflicts.push('waivers')
      if (fp.envDriftAllowed !== undefined && fp.envDriftAllowed !== envDrift) conflicts.push('envDriftAllowed')
      if (
        !Array.isArray(fp.skippedByBlock ?? []) ||
        !isDeepStrictEqual(new Set(fp.skippedByBlock ?? []), skippedByBlock)
      )
        conflicts.push('skippedByBlock')
    }
    if (!fp || conflicts.length || missing.length)
      out.push(
        makeVerdict({
          gateId: 'G31',
          ruleId: 'G31/DELIVER-NEEDS-EVIDENCE',
          stage: 'PUB',
          status: conflicts.length ? 'block' : 'needs-evidence',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'fingerprint',
          current: !fp
            ? 'absent'
            : [
                conflicts.length && 'inconsistent: ' + conflicts.join(','),
                missing.length && 'missing: ' + missing.join(',')
              ]
                .filter(Boolean)
                .join(' / '),
          limit: 'full execution fingerprint consistent with verdicts and overrides',
          remediation: 'supply the fingerprint from this full run and reconcile conflicting execution records',
          evidence: 'fingerprint.json',
          inputTrust: ['S', 'B'],
          semantic: conflicts.length ? 'F1' : 'F2'
        })
      )
    const order = Object.keys(STAGE_GATE_IDS)
    const blockedEarlier = (stage: string) =>
      prior.some(
        (v) => v.status === 'block' && order.includes(v.stage) && order.indexOf(v.stage) < order.indexOf(stage)
      )

    // 交付证据 是检查者本身，不可能出现在 priorVerdicts 里
    const neverRan = Object.entries(STAGE_GATE_IDS).flatMap(([stage, ids]) =>
      ids
        .filter(
          (id) =>
            id !== 'G31' &&
            declared.includes(id) &&
            !(skippedByBlock.has(id) && blockedEarlier(stage)) &&
            !prior.some((v) => v.stage === stage && v.gateId === id)
        )
        .map((id) => stage + '/' + id)
    )
    if (neverRan.length > 0) {
      out.push(
        makeVerdict({
          gateId: 'G31',
          ruleId: 'G31/DELIVER-GATE-SKIP',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'fingerprint.gatesExecuted',
          current: neverRan.join(','),
          limit: 'must include every gate in plan.gates (' + declared.length + ' declared)',
          remediation:
            'run the missing gates, or record them in plan.gates as skippedByBlock when an earlier stage blocked',
          evidence: 'plan.json#/gates',
          stage: 'PUB',
          inputTrust: ['B']
        })
      )
    } else if (skippedByBlock.size > 0) {
      out.push(
        makeVerdict({
          gateId: 'G31',
          ruleId: 'G31/DELIVER-GATES-SKIPPED-BY-BLOCK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'fingerprint.skippedByBlock',
          current: [...skippedByBlock].join(','),
          limit: 'recorded, not reported as a skipped gate',
          evidence: 'run-manifest.json#/stages',
          stage: 'PUB',
          inputTrust: ['B']
        })
      )
    }

    if (prior.some((v) => v.status === 'block'))
      out.push(
        makeVerdict({
          gateId: 'G31',
          ruleId: 'G31/DELIVER-PRIOR-BLOCK',
          stage: 'PUB',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          current: prior
            .filter((v) => v.status === 'block')
            .map((v) => v.ruleId)
            .join(','),
          limit: 'no blocking verdicts',
          remediation: 'resolve the blocking checks before publication',
          evidence: 'verdicts.json',
          inputTrust: ['B']
        })
      )
    // (2) force 留痕
    for (const f of forced) {
      if (!f.reason || !f.operator) {
        out.push(
          makeVerdict({
            gateId: 'G31',
            ruleId: 'G31/DELIVER-FORCE-NO-REASON',
            status: 'block',
            objectKind: 'gate',
            objectId: f.gateId,
            field: 'forcedGates[]',
            current: 'missing reason or operator',
            limit: 'reason + operator required',
            remediation: 'record who forced ' + f.gateId + ' and why before delivering',
            evidence: 'run-manifest.json#/forcedGates',
            stage: 'PUB',
            inputTrust: ['B']
          })
        )
      }
    }

    // (3) forced / envDrift 不得 qualified
    const claimed = ctx.fingerprint?.status
    if (claimed === 'qualified' && (forced.length > 0 || envDrift || fp?.forcedGates?.length || fp?.envDriftAllowed)) {
      out.push(
        makeVerdict({
          gateId: 'G31',
          ruleId: 'G31/DELIVER-CLAIMED-QUALIFIED',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'fingerprint.status',
          current: 'qualified with ' + (forced.length ? 'forcedGates' : 'envDrift'),
          limit: 'unverified when any gate was forced or env drifted',
          remediation: 'set fingerprint.status to unverified and re-deliver',
          evidence: 'fingerprint.json#/status',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    }

    // (4) waiver 三要素 + 未过期
    for (const w of ctx.overrides.waivers) {
      const missing = (['subject', 'approver', 'expiresAtVersion'] as const).filter((k) => !String(w[k] ?? '').trim())
      if (missing.length || w.subject === w.approver || !waiverIsCurrent(w.expiresAtVersion, ctx.plan.sdkVersion)) {
        out.push(
          makeVerdict({
            gateId: 'G31',
            ruleId: 'G31/DELIVER-WAIVER-INVALID',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: 'waivers[]',
            current: missing.length
              ? 'missing ' + missing.join(',')
              : w.subject === w.approver
                ? 'subject equals approver'
                : 'expired or invalid release ' + w.expiresAtVersion,
            limit: 'subject + approver (different) + expiresAtVersion >= ' + ctx.plan.sdkVersion,
            remediation: 'renew the waiver with a distinct approver or remove the waiver and fix the finding',
            evidence: 'fingerprint.json#/waivers',
            stage: 'PUB',
            inputTrust: ['B']
          })
        )
      }
    }

    // (5) qualified 时不得有非 pass
    const nonPass = prior.filter((v) => (NON_PASS_STATUSES as ReadonlyArray<string>).includes(v.status))
    if (nonPass.length > 0) {
      const statuses = [...new Set(nonPass.map((v) => v.status))].join(',')
      if (forcedG31?.reason) {
        out.push(
          makeVerdict({
            gateId: 'G31',
            ruleId: 'G31/DELIVER-FORCED-UNVERIFIED',
            status: 'pass',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: 'fingerprint.status',
            current: 'unverified (forced: ' + forcedG31.reason + ')',
            limit: 'qualified requires no non-pass verdict',
            evidence: 'fingerprint.json#/forcedGates',
            stage: 'PUB',
            inputTrust: ['S', 'B']
          })
        )
      } else {
        out.push(
          makeVerdict({
            gateId: 'G31',
            ruleId: 'G31/DELIVER-NEEDS-EVIDENCE',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: 'fingerprint.status',
            current: nonPass.length + ' non-pass verdicts (' + statuses + ')',
            limit: 'qualified requires zero non-pass verdicts',
            remediation: 'supply the missing evidence or retain unverified status',
            evidence: 'run-manifest.json#/verdicts',
            stage: 'PUB',
            inputTrust: ['S', 'B'],
            semantic: 'F2'
          })
        )
      }
    }

    // (6) 故障注入一律拒绝
    if (ctx.faultInjection) {
      out.push(
        makeVerdict({
          gateId: 'G31',
          ruleId: 'G31/DELIVER-FAULT-INJECTION',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'fingerprint.faultInjectionFlags',
          current: (ctx.faultInjection.dropFlags ?? []).join(','),
          limit: 'no dropped REQUIRED_FLAGS in a delivered run',
          remediation: 're-render without fault injection; diagnostic runs are never deliverable',
          evidence: 'run-manifest.json#/envNotes',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F1'
        })
      )
    }

    // (7) render 入口的产物不得交付
    if (ctx.entry === 'render' || ctx.fingerprint?.entry === 'render') {
      out.push(
        makeVerdict({
          gateId: 'G31',
          ruleId: 'G31/DELIVER-ENTRY-RENDER',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'fingerprint.entry',
          current: 'render',
          limit: 'full (A/B/C/M/P/PUB all executed)',
          remediation: 're-run with the full entry so P and PUB stages execute before delivering',
          evidence: 'fingerprint.json#/entry',
          stage: 'PUB',
          inputTrust: ['B']
        })
      )
    }

    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G31',
          ruleId: 'G31/DELIVER-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'fingerprint',
          current: 'no non-pass verdicts, no skipped gates, no invalid waivers',
          limit: 'traceable delivery',
          evidence: 'run-manifest.json',
          stage: 'PUB',
          inputTrust: ['S', 'B']
        })
      )
    return out
  }
}
