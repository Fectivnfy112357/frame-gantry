import type { RuleResult, MediaProbe, EncodeSpec } from '@framegantry/schema'
import { rule } from './shared.ts'

/** VAL-INT-001：媒体八项与 encodeSpec 一致（媒体完整性 的观测来源）。 */
export function ruleInt(i: {
  probe: MediaProbe
  encodeSpec: EncodeSpec
  fps: number
  durationFrames: number
}): RuleResult[] {
  const out: RuleResult[] = []
  const v = i.probe.streams.find((s) => s.codecType === 'video')
  const audioStreams = i.probe.streams.filter((s) => s.codecType === 'audio')
  const expectedStreams = i.encodeSpec.streamLayout === 'video+audio' ? 2 : 1
  if (i.probe.streams.length !== expectedStreams) {
    out.push(
      rule(
        'VAL-INT-002',
        'fail',
        'stream count ' + i.probe.streams.length + ' != ' + expectedStreams,
        { kind: 'media', id: 'out.mp4' },
        i.probe.streams.length,
        expectedStreams
      )
    )
  }
  const expectedDuration = i.durationFrames / i.fps
  if (Math.abs(i.probe.format.durationSec - expectedDuration) > 0.5 / i.fps) {
    out.push(
      rule(
        'VAL-INT-003',
        'fail',
        'duration ' +
          i.probe.format.durationSec.toFixed(3) +
          's deviates from ' +
          expectedDuration.toFixed(3) +
          's by more than half a frame',
        { kind: 'media', id: 'out.mp4' },
        i.probe.format.durationSec,
        expectedDuration
      )
    )
  }
  if (!v) {
    out.push(rule('VAL-INT-001', 'fail', 'no video stream', { kind: 'media', id: 'out.mp4' }))
    return out
  }
  const codecMap: Record<string, string> = { h264: 'h264', hevc: 'hevc' }
  if (v.codecName !== codecMap[i.encodeSpec.codec]) {
    out.push(
      rule(
        'VAL-INT-004',
        'fail',
        'codec ' + v.codecName + ' != ' + i.encodeSpec.codec,
        { kind: 'media', id: 'out.mp4' },
        v.codecName,
        i.encodeSpec.codec
      )
    )
  }
  if (v.pixFmt !== i.encodeSpec.pix_fmt) {
    out.push(
      rule(
        'VAL-INT-005',
        'fail',
        'pix_fmt ' + String(v.pixFmt) + ' != ' + i.encodeSpec.pix_fmt,
        { kind: 'media', id: 'out.mp4' },
        String(v.pixFmt),
        i.encodeSpec.pix_fmt
      )
    )
  }
  const colorMap: Array<[string | undefined, string, string]> = [
    [v.colorPrimaries, i.encodeSpec.colorPrimaries, 'colorPrimaries'],
    [v.colorTransfer, i.encodeSpec.colorTransfer, 'colorTransfer'],
    [v.colorSpace, i.encodeSpec.colorMatrix, 'colorMatrix']
  ]
  for (const [actual, expected, field] of colorMap) {
    if (actual !== expected)
      out.push(
        rule(
          'VAL-INT-006',
          'fail',
          field + ' ' + String(actual) + ' != ' + expected,
          { kind: 'media', id: 'out.mp4' },
          String(actual),
          expected
        )
      )
  }
  if (audioStreams.length > 1)
    out.push(
      rule(
        'VAL-INT-002',
        'fail',
        'more than one audio stream',
        { kind: 'media', id: 'out.mp4' },
        audioStreams.length,
        1
      )
    )
  if (out.length === 0) out.push(rule('VAL-INT-001', 'pass', 'eight stream/format facts match encodeSpec'))
  return out
}
