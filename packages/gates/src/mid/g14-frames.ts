import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export const g14: Gate = {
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
          evidence: 'out/frames (' + fs.count + ' files)',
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
