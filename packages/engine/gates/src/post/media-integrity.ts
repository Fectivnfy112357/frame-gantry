import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

/** 24/1 或 30000/1001 或 24 解析成数字；解析失败返回 null（不得当 0 参与比较）。 */
export function parseRational(value: string | undefined): number | null {
  if (!value) return null
  const m = value.match(/^(\d+)(?:\/(\d+))?$/)
  if (!m) return null
  const num = Number(m[1])
  const den = m[2] === undefined ? 1 : Number(m[2])
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null
  return num / den
}

const REQUIRED_SPEC_FIELDS = [
  'codec',
  'pix_fmt',
  'colorPrimaries',
  'colorTransfer',
  'colorMatrix',
  'streamLayout'
] as const

/**
 * 媒体完整性 完整性：ffprobe 的八项与 encodeSpec 逐一相等。
 *  - 没有媒体（png-sequence 入口）→ not-implemented（本入口不产媒体，不得 pass）
 *  - encodeSpec 缺字段 → block（INT-SPEC-MISSING）
 *  - 时长误差 <= 1/2 帧；分辨率/帧数/流数/codec/pix_fmt/色彩三元组逐项比
 */
export const mediaIntegrityGate: Gate = {
  id: 'G17',
  stage: 'P',
  title: '完整性',
  run(ctx: GateContext) {
    const media = ctx.media
    if (!media) {
      return [
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-NO-MEDIA',
          status: 'not-implemented',
          objectKind: 'media',
          objectId: 'media',
          field: 'postStage',
          current: 'no media produced by this entry',
          limit: 'mp4 output to probe',
          remediation: 'run with --format mp4 (or the full entry) so a media file exists to verify',
          evidence: 'doc/quality/output.md',
          stage: 'P',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    }
    const spec = ctx.plan.encodeSpec as Record<string, unknown>
    const missing = REQUIRED_SPEC_FIELDS.filter((k) => !spec[k])
    if (missing.length > 0) {
      return [
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-SPEC-MISSING',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'plan.encodeSpec',
          current: 'missing ' + missing.join(','),
          limit: REQUIRED_SPEC_FIELDS.join('|'),
          remediation: 'declare the missing encodeSpec fields in the project encode block',
          evidence: 'plan.json#/encodeSpec',
          stage: 'P',
          inputTrust: ['B']
        })
      ]
    }

    const out = []
    const probe = media.probe
    const video = probe.streams.find((s) => s.codecType === 'video')
    const expectedStreams = spec.streamLayout === 'video+audio' ? 2 : 1
    if (probe.streams.length !== expectedStreams) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-STREAMS',
          status: 'block',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams.length',
          current: String(probe.streams.length),
          limit: String(expectedStreams) + ' (' + String(spec.streamLayout) + ')',
          remediation: 'encode with the declared stream layout (add or drop the audio track)',
          evidence: 'out/probe.json#/streams',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    const expectedDuration = ctx.plan.durationFrames / ctx.plan.fps
    if (Math.abs(probe.format.durationSec - expectedDuration) > 0.5 / ctx.plan.fps) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-DURATION',
          status: 'block',
          objectKind: 'media',
          objectId: media.path,
          field: 'format.duration',
          current: probe.format.durationSec.toFixed(3) + 's',
          limit: expectedDuration.toFixed(3) + 's (±half frame)',
          remediation: 'fix the frame count or fps so the encoded duration matches the plan',
          evidence: 'out/probe.json#/format/duration',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    if (!video) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-VIDEO',
          status: 'block',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams[video]',
          current: 'absent',
          limit: 'one video stream',
          remediation: 're-encode with a video stream',
          evidence: 'out/probe.json',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
      return out
    }
    if (video.width !== ctx.plan.outputWidth || video.height !== ctx.plan.outputHeight) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-RESOLUTION',
          status: 'block',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams[0].width/height',
          current: String(video.width) + 'x' + String(video.height),
          limit: ctx.plan.outputWidth + 'x' + ctx.plan.outputHeight,
          remediation: 'encode at the planned output size (check --resolution)',
          evidence: 'out/probe.json#/streams/0',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    // ③ 帧率：avgFrameRate 形如 24/1 或 30000/1001，解析后与 plan.fps 比
    const fpsActual = parseRational(video.avgFrameRate)
    if (fpsActual === null) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-FPS',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams[0].avg_frame_rate',
          current: 'unparseable (' + String(video.avgFrameRate) + ')',
          limit: String(ctx.plan.fps),
          remediation: 'keep a media container that reports avg_frame_rate so fps can be verified',
          evidence: 'out/probe.json#/streams/0',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    } else if (Math.abs(fpsActual - ctx.plan.fps) > 0.01) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-FPS',
          status: 'block',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams[0].avg_frame_rate',
          current: fpsActual.toFixed(3),
          limit: String(ctx.plan.fps),
          remediation: 'encode with -r ' + String(ctx.plan.fps) + ' (the frame rate comes from the RenderPlan)',
          evidence: 'out/probe.json#/streams/0',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    if (video.nbFrames !== undefined && video.nbFrames !== ctx.plan.durationFrames) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-FRAMES',
          status: 'block',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams[0].nb_frames',
          current: String(video.nbFrames),
          limit: String(ctx.plan.durationFrames),
          remediation: 're-encode from the full frame sequence',
          evidence: 'out/probe.json#/streams/0',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    const codecMap: Record<string, string> = { h264: 'h264', hevc: 'hevc' }
    const expectedCodec = codecMap[String(spec.codec)]
    if (expectedCodec === undefined) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-SPEC-UNSUPPORTED',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'plan.encodeSpec.codec',
          current: String(spec.codec),
          limit: Object.keys(codecMap).join('|'),
          remediation: 'set encodeSpec.codec to h264 or hevc (the only codecs the mux step can emit)',
          evidence: 'plan.json#/encodeSpec',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    } else if (video.codecName !== expectedCodec) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-CODEC',
          status: 'block',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams[0].codec_name',
          current: video.codecName,
          limit: String(spec.codec),
          remediation: 'encode with the declared codec',
          evidence: 'out/probe.json#/streams/0',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    if (video.pixFmt !== spec.pix_fmt) {
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-PIXFMT',
          status: 'block',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams[0].pix_fmt',
          current: String(video.pixFmt),
          limit: String(spec.pix_fmt),
          remediation: 'encode with the declared pixel format',
          evidence: 'out/probe.json#/streams/0',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    const colorPairs: Array<[string | undefined, unknown, string]> = [
      [video.colorPrimaries, spec.colorPrimaries, 'color_primaries'],
      [video.colorTransfer, spec.colorTransfer, 'color_transfer'],
      [video.colorSpace, spec.colorMatrix, 'color_space']
    ]
    for (const [actual, expected, field] of colorPairs) {
      if (actual !== expected) {
        out.push(
          makeVerdict({
            gateId: 'G17',
            ruleId: 'G17/INT-COLOR',
            status: 'block',
            objectKind: 'media',
            objectId: media.path,
            field: 'streams[0].' + field,
            current: String(actual),
            limit: String(expected),
            remediation: 'add the matching -colorspace/-color_primaries/-color_trc flags to the encode step',
            evidence: 'out/probe.json#/streams/0',
            measuredBy: 'ffprobe@8.0.1',
            stage: 'P',
            inputTrust: ['X']
          })
        )
      }
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G17',
          ruleId: 'G17/INT-OK',
          status: 'pass',
          objectKind: 'media',
          objectId: media.path,
          field: 'streams',
          current: 'eight facts match encodeSpec',
          limit: 'duration/resolution/fps/frames/streams/codec/pix_fmt/colour',
          measuredBy: 'ffprobe@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    return out
  }
}
