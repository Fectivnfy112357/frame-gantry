import { makeVerdict } from '../index.ts'
import { effectiveOrDefault } from '../thresholds-policy.ts'
import type { Gate, GateContext } from '../index.ts'

/**
 * 画面连续性：死帧与黑场。
 * 死帧：连续相同像素（framePixelSha256 相等）的**重复次数** repeated = 帧数 - 1，
 *       上限取自活动实例的静帧约束；repeated > limit 即阻断。默认 limit=0 表示「不允许任何相邻两帧完全相同」，
 *       合法静态镜头必须在 acceptance.maxStillFrames 里声明（GR-G18-01 覆盖）。
 * 黑场：连续平均亮度 < blackLumaThreshold 的帧数 > blackFrameAllowed（默认 1），除非被 expectedBlack + reason 覆盖。
 */
export const frameContinuityGate: Gate = {
  id: 'G18',
  stage: 'P',
  title: '死帧与黑场',
  run(ctx: GateContext) {
    const stats = ctx.frameStats
    if (!stats || stats.length === 0) {
      return [
        makeVerdict({
          gateId: 'G18',
          ruleId: 'G18/BLK-NO-DATA',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frameStats',
          current: 'absent',
          limit: 'per-frame pixel statistics',
          remediation: 'run the validator scan so frames can be judged',
          evidence: 'out/validate-scan.ndjson',
          stage: 'P',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }
    const out = []
    const black = effectiveOrDefault('blackLumaThreshold', ctx.project.thresholds)
    const allowed = effectiveOrDefault('blackFrameAllowed', ctx.project.thresholds)
    const projectStill = effectiveOrDefault('maxStillFramesDefault', ctx.project.thresholds)

    const stillLimitFor = (frame: number): number => {
      const range = ctx.plan.frameAttribution.ranges.find((r) => frame >= r.start && frame < r.end)
      const active = range?.active ?? []
      const declared: number[] = []
      for (const a of active) {
        const c = ctx.plan.components.find((x) => x.id === a.id && x.version === a.version)
        const v = c?.acceptance.maxStillFrames
        if (typeof v === 'number') declared.push(v)
      }
      const projDefault = typeof projectStill.value === 'number' ? projectStill.value : 0
      if (active.length > 0 && declared.length === active.length) return Math.min(...declared)
      return Math.max(projDefault, declared.length ? Math.min(...declared) : projDefault)
    }

    // 死帧：连续相同像素的重复次数
    let runStart = 0
    for (let i = 1; i <= stats.length; i++) {
      const same = i < stats.length && stats[i]!.pixelSha256 === stats[runStart]!.pixelSha256
      if (same) continue
      const frames = i - runStart
      const repeated = frames - 1
      const runFirstFrame = stats[runStart]!.frame
      const runLastFrame = stats[i - 1]!.frame
      const declaredStatic = (ctx.staticIntervals ?? []).some(
        (interval) =>
          typeof interval.reason === 'string' &&
          interval.reason.trim().length > 0 &&
          Number.isInteger(interval.startFrame) &&
          Number.isInteger(interval.endFrame) &&
          interval.startFrame <= interval.endFrame &&
          interval.startFrame <= runFirstFrame &&
          interval.endFrame >= runLastFrame
      )
      const limit = stillLimitFor(runFirstFrame)
      if (!declaredStatic && limit > 0 && repeated > limit * 0.8 && repeated <= limit) {
        out.push(
          makeVerdict({
            gateId: 'G18',
            ruleId: 'G18/DFR-NEAR-LIMIT',
            status: 'warn',
            objectKind: 'frame-range',
            objectId: 'frames ' + stats[runStart]!.frame + '-' + stats[i - 1]!.frame,
            field: 'acceptance.maxStillFrames',
            current: repeated + ' repeats (80%+ of the limit)',
            limit: String(limit),
            evidence: 'out/validate-scan.ndjson#L' + stats[runStart]!.frame,
            stage: 'P',
            inputTrust: ['B']
          })
        )
      }
      if (!declaredStatic && repeated > limit) {
        out.push(
          makeVerdict({
            gateId: 'G18',
            ruleId: 'G18/DFR-EXCEEDED',
            status: 'block',
            objectKind: 'frame-range',
            objectId: 'frames ' + stats[runStart]!.frame + '-' + stats[i - 1]!.frame,
            field: 'acceptance.maxStillFrames',
            current: frames + ' identical frames (' + repeated + ' repeats)',
            limit: String(limit) + ' repeats',
            remediation: 'animate the component or declare acceptance.maxStillFrames for the covering instances',
            evidence: 'out/validate-scan.ndjson#L' + stats[runStart]!.frame,
            stage: 'P',
            inputTrust: ['B']
          })
        )
      }
      runStart = i
    }

    // 黑场
    let bStart = -1
    for (let i = 0; i <= stats.length; i++) {
      const isBlack = i < stats.length && stats[i]!.meanLuma < Number(black.value)
      if (isBlack && bStart < 0) bStart = i
      if (!isBlack && bStart >= 0) {
        const frames = i - bStart
        const startFrame = stats[bStart]!.frame
        const endFrame = stats[i - 1]!.frame
        const declaredBlack = ctx.plan.expectedBlack.find(
          (e) => e.startFrame <= startFrame && e.endFrame >= endFrame && e.reason.trim().length > 0
        )
        const allowedFrames = Number(allowed.value)
        if (!declaredBlack && allowedFrames > 0 && frames > allowedFrames * 0.8 && frames <= allowedFrames) {
          out.push(
            makeVerdict({
              gateId: 'G18',
              ruleId: 'G18/BLK-NEAR-LIMIT',
              status: 'warn',
              objectKind: 'frame-range',
              objectId: 'frames ' + startFrame + '-' + endFrame,
              field: 'acceptance.expectedBlack',
              current: frames + ' black frames (80%+ of the limit)',
              limit: String(allowedFrames),
              evidence: 'out/validate-scan.ndjson#L' + startFrame,
              stage: 'P',
              inputTrust: ['B']
            })
          )
        }
        if (!declaredBlack && frames > allowedFrames) {
          out.push(
            makeVerdict({
              gateId: 'G18',
              ruleId: 'G18/BLK-UNDECLARED',
              status: 'block',
              objectKind: 'frame-range',
              objectId: 'frames ' + startFrame + '-' + endFrame,
              field: 'acceptance.expectedBlack',
              current: frames + ' consecutive black frames',
              limit: allowedFrames + ' unless declared',
              remediation:
                'declare frames ' +
                startFrame +
                '-' +
                endFrame +
                ' in expectedBlack with a reason, or fix the clip that hides the content',
              evidence: 'out/validate-scan.ndjson#L' + startFrame,
              stage: 'P',
              inputTrust: ['B']
            })
          )
        }
        bStart = -1
      }
    }

    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G18',
          ruleId: 'G18/BLK-OK',
          status: 'pass',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frameStats',
          current: stats.length + ' frames within still/black limits',
          limit: 'no undeclared still or black run',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    return out
  }
}
