import { deriveInstanceSeed } from '@framegantry/registry'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export const frameIntegrityGate: Gate = {
  id: 'G14',
  stage: 'M',
  title: '帧数、尺寸与幂等',
  run(ctx: GateContext) {
    const fs = ctx.frameStage?.frames
    if (!fs)
      return [
        makeVerdict({
          gateId: 'G14',
          ruleId: 'G14/FRM-NO-FRAMES',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frames',
          current: 'absent',
          limit: 'FrameSet',
          remediation: 'run the render entry so frames can be counted',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    const out = []
    const plan = ctx.plan
    if (fs.count !== plan.durationFrames) {
      out.push(
        makeVerdict({
          gateId: 'G14',
          ruleId: 'G14/FRM-COUNT',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frames.count',
          current: String(fs.count),
          limit: String(plan.durationFrames),
          remediation: 'fix the composition root marker so all frames are captured, then re-render',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B']
        })
      )
    }
    for (const s of fs.sizes) {
      if (s.width === plan.outputWidth && s.height === plan.outputHeight) continue
      out.push(
        makeVerdict({
          gateId: 'G14',
          ruleId: 'G14/FRM-SIZE',
          status: 'block',
          objectKind: 'media',
          objectId: 'frame ' + s.frame,
          field: 'frames[].size',
          current: s.width + 'x' + s.height,
          limit: plan.outputWidth + 'x' + plan.outputHeight,
          remediation: 'drop --resolution or match the composition aspect ratio so output equals the planned size',
          evidence: 'out/frames/frame_' + String(s.frame).padStart(6, '0') + '.png',
          stage: 'M',
          inputTrust: ['B']
        })
      )
      break
    }
    if (fs.naming.gaps.length) {
      out.push(
        makeVerdict({
          gateId: 'G14',
          ruleId: 'G14/FRM-GAPS',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frames.naming.gaps',
          current: fs.naming.gaps.slice(0, 5).join(','),
          limit: 'continuous frame_%06d.png',
          remediation: 'remove partial output and re-render so the sequence has no gaps',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B']
        })
      )
    }
    const observed = ctx.frameStage?.timingObserved
    if (observed && observed.intervalsMs.some((v) => v < 0)) {
      out.push(
        makeVerdict({
          gateId: 'G14',
          ruleId: 'G14/FRM-MTIME',
          status: 'block',
          objectKind: 'media',
          objectId: 'frames',
          field: 'mtime',
          current: 'non-monotonic',
          limit: 'monotonic non-decreasing mtime',
          remediation: 're-render into a clean directory on a filesystem with monotonic mtimes',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B']
        })
      )
    }
    // DET-007（架构 4.4）：three 未每帧显式 renderer.render。
    // 判据范围 = **three 实例**（modality=three 或 capabilities.requiresThree）且声明了 perFrameRender。
    // 为什么不能只看 drawContract.perFrameRender：DOM 组件也把它设为 true（语义是「每帧调 drawAt」），
    // 但 DOM 通道没有 renderer.render，按声明判会把它们全部判成 needs-evidence（实测 SIL-01-a/d 与 E2E-01 回归）。
    // 判据来源是宿主每帧输出的 __renderSdk:render-count 行；通道缺失 → needs-evidence（不得 pass）。
    const perFrame = plan.components.filter(
      (c) =>
        c.drawContract?.perFrameRender === true && (c.modality === 'three' || c.capabilities?.requiresThree === true)
    )
    if (perFrame.length > 0) {
      const counts = ctx.frameStage?.renderCounts
      if (!counts) {
        out.push(
          makeVerdict({
            gateId: 'G14',
            ruleId: 'G14/DET-007-UNOBSERVED',
            status: 'needs-evidence',
            objectKind: 'component',
            objectId: perFrame.map((c) => c.instancePath).join(','),
            field: 'renderCounts',
            current: 'no __renderSdk:render-count line in the host log',
            limit: 'one render-count line per drawn frame',
            remediation:
              'keep the full host log so per-frame render counts can be read, or drop perFrameRender from the component',
            evidence: 'out/hyperframes.log',
            stage: 'M',
            inputTrust: ['X'],
            semantic: 'F2'
          })
        )
      } else {
        for (const c of perFrame) {
          const rec = counts[c.instancePath]
          if (!rec) {
            out.push(
              makeVerdict({
                gateId: 'G14',
                ruleId: 'G14/DET-007-UNOBSERVED',
                status: 'needs-evidence',
                objectKind: 'component',
                objectId: c.instancePath,
                field: 'renderCounts[' + c.instancePath + ']',
                current: 'declared perFrameRender but no record for this instance',
                limit: 'a render-count record for every perFrameRender instance',
                remediation: 'render again with the full log, or drop perFrameRender for pure-function atoms',
                evidence: 'out/hyperframes.log',
                stage: 'M',
                inputTrust: ['X'],
                semantic: 'F2'
              })
            )
            continue
          }
          const activeFrames = Math.max(0, c.endFrame - c.startFrame)
          let missing: number | undefined
          if (rec.frames) {
            const covered = new Set(rec.frames)
            for (let f = c.startFrame; f < c.endFrame; f++)
              if (!covered.has(f)) {
                missing = f
                break
              }
          }
          const detail =
            rec.mismatchFrame !== undefined
              ? ' mismatchFrame=' + rec.mismatchFrame
              : missing !== undefined
                ? ' missingFrame=' + missing
                : ''
          if (
            rec.renders !== rec.draws ||
            rec.renders < activeFrames ||
            missing !== undefined ||
            rec.mismatchFrame !== undefined
          ) {
            out.push(
              makeVerdict({
                gateId: 'G14',
                ruleId: 'G14/DET-007-PER-FRAME-RENDER',
                status: 'block',
                objectKind: 'component',
                objectId: c.instancePath,
                field: 'renderCounts.renders',
                current: 'renders=' + rec.renders + ' draws=' + rec.draws + ' activeFrames=' + activeFrames + detail,
                limit: 'one explicit render per drawn frame and coverage of every active frame',
                remediation:
                  'call renderer.render() once inside every drawAt of ' +
                  c.instancePath +
                  ' (three channel renders after drawAt; do not skip it)',
                evidence: 'out/hyperframes.log#render-count',
                stage: 'M',
                inputTrust: ['X'],
                semantic: 'F1'
              })
            )
          }
        }
      }
    }
    for (const c of plan.components) {
      const spec = ctx.manifestSet.get(c.id + '@' + c.version)?.randomness
      if (!spec) continue
      const reads = ctx.seedReads?.filter((r) => r.path === c.instancePath)
      const expected = deriveInstanceSeed(plan.seed, c.instancePath)
      const conflict = reads?.some((r) => r.seed !== expected || !spec.usesSeed)
      if (conflict || !reads || (spec.usesSeed && !reads.length))
        out.push(
          makeVerdict({
            gateId: 'G14',
            ruleId: 'G14/FRM-DETERMINISM',
            stage: 'M',
            status: conflict ? 'block' : 'needs-evidence',
            objectKind: 'component',
            objectId: c.instancePath,
            current: JSON.stringify(reads ?? null),
            field: 'randomness.usesSeed',
            limit: JSON.stringify(spec),
            remediation: 'check declared seed use and capture the instance seed channel',
            evidence: 'hyperframes.log',
            inputTrust: ['X', 'D']
          })
        )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G14',
          ruleId: 'G14/FRM-OK',
          status: 'pass',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frames.count',
          current: String(fs.count) + ' frames ' + plan.outputWidth + 'x' + plan.outputHeight,
          limit: String(plan.durationFrames) + ' frames',
          evidence: 'out/frames',
          stage: 'M',
          inputTrust: ['B']
        })
      )
    return out
  }
}
