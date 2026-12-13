import { makeVerdict } from '../index.ts'
import { effectiveOrDefault, totalTimeoutFor } from '../thresholds-policy.ts'
import type { Gate, GateContext } from '../index.ts'

export const renderProgressGate: Gate = {
  id: 'G15',
  stage: 'M',
  title: '超时与静默失败',
  run(ctx: GateContext) {
    const stage = ctx.frameStage
    const t = stage?.timingObserved
    if (!stage)
      return [
        makeVerdict({
          gateId: 'G15',
          ruleId: 'G15/STALL-NO-STAGE',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'frames',
          field: 'timingObserved',
          current: 'absent',
          limit: 'mtime timings',
          remediation: 'run the render entry so timings can be measured',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    const out = []
    if (stage.killed === 'stall') {
      out.push(
        makeVerdict({
          gateId: 'G15',
          ruleId: 'G15/STALL-GAP',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'mtime-interval',
          current: 'killed after stall timeout',
          limit: 'frame progress within ' + String(ctx.project.thresholds.stallGapMs) + 'ms',
          remediation:
            'add data-no-timeline to the composition root or register window.__timelines keyed by the composition id',
          evidence: stage.renderLog.path,
          stage: 'M',
          inputTrust: ['B']
        })
      )
    }
    if (!t || t.intervalsMs.length === 0) {
      if (!out.length)
        out.push(
          makeVerdict({
            gateId: 'G15',
            ruleId: 'G15/STALL-NO-DATA',
            status: 'needs-evidence',
            objectKind: 'media',
            objectId: 'frames',
            field: 'timingObserved.intervalsMs',
            current: 'no frame intervals',
            limit: 'measurable mtime sequence',
            remediation: 'produce at least two frames so the stall gap can be measured',
            evidence: 'out/frames',
            stage: 'M',
            inputTrust: ['B'],
            semantic: 'F2'
          })
        )
      return out
    }
    if (t.granularityNs >= 1_000_000) {
      out.push(
        makeVerdict({
          gateId: 'G15',
          ruleId: 'G15/STALL-GRANULARITY',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'fs',
          field: 'timingObserved.granularityNs',
          current: String(t.granularityNs),
          limit: '< 1000000 ns',
          remediation: 'render onto a filesystem with sub-millisecond mtime resolution',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    }
    const stall = effectiveOrDefault('stallGapMs', ctx.project.thresholds)
    if (typeof stall.value === 'number' && t.maxGapMs > stall.value) {
      out.push(
        makeVerdict({
          gateId: 'G15',
          ruleId: 'G15/STALL-GAP',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'mtime-interval',
          current: Math.round(t.maxGapMs) + 'ms',
          limit: String(stall.value) + 'ms',
          remediation: 'add data-no-timeline or register __timelines; a gap this long means the host was waiting',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B']
        })
      )
    }
    const total = totalTimeoutFor(ctx.project.thresholds, ctx.plan.durationFrames, ctx.plan.fps)
    if (t.totalMs > total) {
      out.push(
        makeVerdict({
          gateId: 'G15',
          ruleId: 'G15/STALL-TOTAL',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'timingObserved.totalMs',
          current: Math.round(t.totalMs) + 'ms',
          limit: String(total) + 'ms',
          remediation: 'reduce frames or asset weight so the render fits the total budget',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B']
        })
      )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G15',
          ruleId: 'G15/STALL-OK',
          status: 'pass',
          objectKind: 'media',
          objectId: 'frames',
          field: 'mtime-interval',
          current: Math.round(t.maxGapMs) + 'ms max gap',
          limit: String(stall.value) + 'ms',
          stage: 'M',
          inputTrust: ['B']
        })
      )
    return out
  }
}
