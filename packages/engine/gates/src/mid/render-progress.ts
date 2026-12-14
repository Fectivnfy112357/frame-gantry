import { makeVerdict } from '../index.ts'
import { totalTimeoutFor } from '../thresholds-policy.ts'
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
    const stall = stage.stallGap?.ms ?? ctx.project.thresholds.stallGapMs
    const total = stage.totalTimeoutMs ?? totalTimeoutFor(ctx.project.thresholds, ctx.plan.durationFrames, ctx.plan.fps)
    const elapsed = stage.durationMs ?? t?.totalMs ?? 0
    if (stage.killed === 'total-timeout' || elapsed > total)
      out.push(
        makeVerdict({
          gateId: 'G15',
          ruleId: 'G15/STALL-TOTAL',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'durationMs',
          current: Math.round(elapsed) + 'ms',
          limit: String(total) + 'ms',
          remediation: 'reduce frames or asset weight so the render fits the total budget',
          evidence: 'out/hyperframes.log',
          stage: 'M',
          inputTrust: ['B']
        })
      )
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
          limit: 'frame progress within ' + String(stall) + 'ms',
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
    // 落盘可能集中发生，未证明宿主同时静默时不能用 mtime 单独断言停滞。
    if (!out.length && t.maxGapMs > stall && !stage.progressObserved) {
      out.push(
        makeVerdict({
          gateId: 'G15',
          ruleId: 'G15/STALL-NO-DATA',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'frames',
          field: 'progressObserved',
          current: 'mtime gap ' + t.maxGapMs + 'ms without watchdog evidence',
          limit: String(stall) + 'ms',
          remediation: 'retain the progress monitor result for each capture',
          evidence: 'out/hyperframes.log',
          stage: 'M',
          inputTrust: ['B'],
          semantic: 'F2'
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
          limit: String(stall) + 'ms',
          stage: 'M',
          inputTrust: ['B']
        })
      )
    return out
  }
}
