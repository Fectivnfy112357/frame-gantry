import { makeVerdict } from '../index.ts'
import { join } from 'node:path'
import { effectiveOrDefault, DISSOLVE_BAND_THRESHOLD } from '../thresholds-policy.ts'
import type { Gate, GateContext } from '../index.ts'

/**
 * 镜头切点：切点。
 *  - 候选：d(i) >= cutThreshold 且是 ±3 帧窗口的局部极大（d 由 validator 单遍扫描给出）
 *  - hard：与声明双向比对；错位在容差内 → warn（CUT-WITHIN-TOLERANCE）；超出容差但在 6 帧窗口内 → block（CUT-MISALIGNED）；
 *          完全找不到 → block（CUT-MISSING）；多出来的观测 → block（CUT-EXTRA）
 *  - dissolve：必须给 endFrame；跨度 > dissolveMaxFrames → block（CUT-DISSOLVE-SPAN）；
 *          dissolve 区间内又声明 hard 切点 → warn（CUT-KIND-MISMATCH）
 *  - 阈值覆盖（cutThreshold / cutToleranceFrames / dissolveMaxFrames）全部来自 thresholds-policy，覆盖值写进 verdict 的 limit 以便进指纹
 */
export const sceneCutsGate: Gate = {
  id: 'G19',
  stage: 'P',
  title: '切点',
  run(ctx: GateContext) {
    const stats = ctx.frameStats
    if (!stats || stats.length < 2) {
      return [
        makeVerdict({
          gateId: 'G19',
          ruleId: 'G19/CUT-NO-DATA',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frameStats',
          current: 'absent',
          limit: 'at least two frames',
          remediation: 'run the validator scan so cuts can be judged',
          evidence: 'out/validate-scan.ndjson',
          stage: 'P',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }
    const threshold = Number(effectiveOrDefault('cutThreshold', ctx.project.thresholds).value)
    const tolerance = Number(effectiveOrDefault('cutToleranceFrames', ctx.project.thresholds).value)
    const dissolveMax = Number(effectiveOrDefault('dissolveMaxFrames', ctx.project.thresholds).value)

    const observed: number[] = []
    const evidenceAt = (frame: number) => {
      const index = stats.findIndex((s) => s.frame === frame)
      return join(ctx.workDir, 'validate-scan.ndjson') + (index >= 0 ? '#L' + (index + 1) : '')
    }
    // 保留判据原始读数，区分阈值不足、邻帧运动盖过切点和额外跳变。
    function signal(frame: number) {
      const index = stats!.findIndex((s) => s.frame === frame)
      if (index < 0) return ' no sample at ' + frame
      const window = stats!.slice(Math.max(0, index - 3), index + 4)
      const peak = window.reduce((best, s) => ((s.diffPrev ?? 0) > (best.diffPrev ?? 0) ? s : best))
      return (
        ' diffPrev[' +
        frame +
        ']=' +
        (stats![index]!.diffPrev ?? 0).toFixed(5) +
        ' threshold=' +
        threshold +
        ' localPeak[' +
        peak.frame +
        ']=' +
        (peak.diffPrev ?? 0).toFixed(5) +
        ' window=' +
        window.map((s) => s.frame + '=' + (s.diffPrev?.toFixed(5) ?? 'unknown')).join(',')
      )
    }
    for (const [idx, s] of stats.entries()) {
      if ((s.diffPrev ?? 0) < threshold) continue
      const window = stats.slice(Math.max(0, idx - 3), idx + 4)
      if (window.every((w) => (w.diffPrev ?? 0) <= (s.diffPrev ?? 0))) observed.push(s.frame)
    }

    const out = []
    const declaredHard = ctx.plan.cuts.filter((c) => c.kind === 'hard').map((c) => c.frame)
    const declaredDissolve = ctx.plan.cuts.filter((c) => c.kind === 'dissolve')
    const claimed = new Set<number>()

    for (const d of declaredHard) {
      const insideDissolve = declaredDissolve.find((x) => x.endFrame !== undefined && d > x.frame && d < x.endFrame)
      if (insideDissolve) {
        out.push(
          makeVerdict({
            gateId: 'G19',
            ruleId: 'G19/CUT-KIND-MISMATCH',
            status: 'warn',
            objectKind: 'component',
            objectId: ctx.plan.compositionId,
            field: 'plan.cuts[].kind',
            current: 'hard at frame ' + d + ' inside dissolve ' + insideDissolve.frame + '-' + insideDissolve.endFrame,
            limit: 'kind must match the declared transition',
            remediation: 'declare the cut as dissolve or move it outside the dissolve range',
            evidence: 'plan.json#/cuts',
            stage: 'P',
            inputTrust: ['B']
          })
        )
      }
      const exact = observed.find((o) => o === d)
      if (exact !== undefined) {
        claimed.add(exact)
        continue
      }
      const withinTol = observed.find((o) => Math.abs(o - d) <= tolerance)
      if (withinTol !== undefined) {
        claimed.add(withinTol)
        out.push(
          makeVerdict({
            gateId: 'G19',
            ruleId: 'G19/CUT-WITHIN-TOLERANCE',
            status: 'warn',
            objectKind: 'component',
            objectId: ctx.plan.compositionId,
            field: 'plan.cuts[].frame',
            current: 'observed ' + withinTol + ' vs declared ' + d,
            limit: 'tolerance ' + tolerance + ' frames',
            remediation: 'declare the observed frame or tighten the edit so the cut lands on ' + d,
            evidence: 'plan.json#/cuts',
            stage: 'P',
            inputTrust: ['B']
          })
        )
        continue
      }
      const near = observed.find((o) => Math.abs(o - d) <= Math.max(6, tolerance * 3))
      if (near !== undefined) {
        claimed.add(near)
        out.push(
          makeVerdict({
            gateId: 'G19',
            ruleId: 'G19/CUT-MISALIGNED',
            status: 'block',
            objectKind: 'component',
            objectId: ctx.plan.compositionId,
            field: 'plan.cuts[].frame',
            current: 'observed ' + near + ' vs declared ' + d + signal(d),
            limit: 'within tolerance ' + tolerance + ' frames',
            remediation:
              're-edit so the cut lands on frame ' +
              d +
              ' (or ' +
              near +
              ' if that is the intended cut), then re-render',
            evidence: evidenceAt(d),
            stage: 'P',
            inputTrust: ['B']
          })
        )
        continue
      }
      out.push(
        makeVerdict({
          gateId: 'G19',
          ruleId: 'G19/CUT-MISSING',
          status: 'block',
          objectKind: 'component',
          objectId: ctx.plan.compositionId,
          field: 'plan.cuts[].frame',
          current: 'no observed cut near frame ' + d + signal(d),
          limit: 'observed [' + observed.join(',') + ']',
          remediation: 'declare the observed cut or re-edit so the cut lands at frame ' + d,
          evidence: evidenceAt(d),
          stage: 'P',
          inputTrust: ['B']
        })
      )
    }

    for (const d of declaredDissolve) {
      if (d.endFrame === undefined) {
        out.push(
          makeVerdict({
            gateId: 'G19',
            ruleId: 'G19/CUT-DISSOLVE-SPAN',
            status: 'block',
            objectKind: 'component',
            objectId: ctx.plan.compositionId,
            field: 'plan.cuts[].endFrame',
            current: 'dissolve without endFrame',
            limit: 'two points within ' + dissolveMax + ' frames',
            remediation: 'declare endFrame for the dissolve at frame ' + d.frame,
            evidence: 'plan.json#/cuts',
            stage: 'P',
            inputTrust: ['B']
          })
        )
        continue
      }
      const span = d.endFrame - d.frame
      if (span > dissolveMax) {
        out.push(
          makeVerdict({
            gateId: 'G19',
            ruleId: 'G19/CUT-DISSOLVE-SPAN',
            status: 'block',
            objectKind: 'component',
            objectId: ctx.plan.compositionId,
            field: 'plan.cuts[].endFrame',
            current: 'span ' + span + ' frames',
            limit: '<= ' + dissolveMax + ' frames',
            remediation:
              'shorten the dissolve to at most ' + dissolveMax + ' frames or declare it as a separate segment',
            evidence: 'plan.json#/cuts',
            stage: 'P',
            inputTrust: ['B']
          })
        )
      }
      // dissolve 必须真的被观测到：起点落在容差内，且区间内至少有一帧帧差超过连续带阈值
      const startHit = observed.find((o) => Math.abs(o - d.frame) <= tolerance)
      // 连续带必须出现在起点之后：只有起点一帧跳变不构成渐变
      const bandFrames = stats.filter((x) => x.frame > d.frame && x.frame <= (d.endFrame as number))
      const hasBand = bandFrames.some((x) => (x.diffPrev ?? 0) > DISSOLVE_BAND_THRESHOLD)
      if (startHit === undefined) {
        out.push(
          makeVerdict({
            gateId: 'G19',
            ruleId: 'G19/CUT-DISSOLVE-MISSING',
            status: 'block',
            objectKind: 'component',
            objectId: ctx.plan.compositionId,
            field: 'plan.cuts[].frame',
            current: 'declared dissolve at ' + d.frame + ' was never observed',
            limit: 'observed cut within tolerance ' + tolerance,
            remediation:
              're-edit the transition so a frame difference appears at ' +
              d.frame +
              ', or remove the dissolve declaration',
            evidence: evidenceAt(d.frame),
            stage: 'P',
            inputTrust: ['B']
          })
        )
      } else {
        claimed.add(startHit)
      }
      if (!hasBand) {
        out.push(
          makeVerdict({
            gateId: 'G19',
            ruleId: 'G19/CUT-DISSOLVE-MISSING',
            status: 'block',
            objectKind: 'component',
            objectId: ctx.plan.compositionId,
            field: 'plan.cuts[].endFrame',
            current: 'no frame difference above ' + DISSOLVE_BAND_THRESHOLD + ' inside ' + d.frame + '-' + d.endFrame,
            limit: 'a continuous transition band',
            remediation: 'make the dissolve actually animate between the two frames, or declare a hard cut',
            evidence: evidenceAt(d.frame),
            stage: 'P',
            inputTrust: ['B']
          })
        )
      }
    }

    for (const o of observed) {
      if (claimed.has(o)) continue
      const declaredNear = declaredHard.some((d) => Math.abs(o - d) <= Math.max(tolerance, 0))
      const insideDissolve = declaredDissolve.some((x) => x.endFrame !== undefined && o >= x.frame && o <= x.endFrame)
      if (declaredNear || insideDissolve) continue
      out.push(
        makeVerdict({
          gateId: 'G19',
          ruleId: 'G19/CUT-EXTRA',
          status: 'block',
          objectKind: 'component',
          objectId: ctx.plan.compositionId,
          field: 'plan.cuts[]',
          current: 'observed cut at ' + o + signal(o),
          limit:
            'declared [' +
            declaredHard.join(',') +
            '] + dissolve [' +
            declaredDissolve.map((x) => x.frame + '-' + String(x.endFrame)).join(',') +
            ']',
          remediation:
            'review the surrounding frames for continuous motion before changing the cut declaration at frame ' + o,
          evidence: evidenceAt(o),
          stage: 'P',
          inputTrust: ['B']
        })
      )
    }

    if (out.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G19',
          ruleId: 'G19/CUT-OK',
          status: 'pass',
          objectKind: 'media',
          objectId: 'frames',
          field: 'cuts',
          current: 'observed [' + observed.join(',') + ']',
          limit:
            'declared [' +
            declaredHard.join(',') +
            '] (threshold ' +
            threshold +
            ', tolerance ' +
            tolerance +
            ', dissolveMax ' +
            dissolveMax +
            ')',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    }
    return out
  }
}
