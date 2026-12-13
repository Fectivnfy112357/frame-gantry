import { makeVerdict } from '../index.ts'
import { effectiveOrDefault } from '../thresholds-policy.ts'
import type { Gate, GateContext } from '../index.ts'

/**
 * 音频质量 音频：解码复测的 LUFS / TP / 静音段 / 格式。
 *  - 项目没有音轨 → not-implemented（不适用，不得 pass）
 *  - 有音轨但没有解码复测 → needs-evidence
 *  - 目标值缺失（未裁）→ needs-threshold（恒不 pass）
 *  - source 必须是 decoded-final，否则 error→block（不得拿估计值当结果）
 */
export const audioQualityGate: Gate = {
  id: 'G21',
  stage: 'P',
  title: '音频',
  run(ctx: GateContext) {
    const hasAudioTrack = (ctx.project.audio ?? []).length > 0 || ctx.plan.encodeSpec.streamLayout === 'video+audio'
    if (!hasAudioTrack) {
      return [
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-NOT-APPLICABLE',
          status: 'not-implemented',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'audio[]',
          current: 'no audio track',
          limit: 'an audio track to judge',
          remediation: 'add an audio track to the project or drop G21 from plan.gates for this entry',
          evidence: 'plan.json',
          stage: 'P',
          inputTrust: ['D'],
          semantic: 'F2'
        })
      ]
    }
    const audio = ctx.media?.audio ?? null
    if (!audio || !Number.isFinite(audio.integratedLufs) || !Number.isFinite(audio.truePeakDbtp)) {
      return [
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-NO-MEASUREMENT',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'audio',
          field: 'media.audio',
          current: 'no decoded measurement',
          limit: 'AudioMeasurement from the final mux',
          remediation: 'encode to mp4 with the audio track so the final file can be decoded and measured',
          evidence: 'out/audio-measure.json',
          stage: 'P',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    }
    if (audio.source !== 'decoded-final') {
      return [
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-ESTIMATE-AS-RESULT',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'audio.source',
          current: audio.source,
          limit: 'decoded-final',
          remediation: 'measure the final muxed file instead of reusing loudnorm input/output estimates',
          evidence: 'out/audio-measure.json',
          stage: 'P',
          inputTrust: ['X']
        })
      ]
    }

    const lufs = effectiveOrDefault('lufs', ctx.project.thresholds)
    const tp = effectiveOrDefault('truePeakDbtp', ctx.project.thresholds)
    if (lufs.status === 'needs-threshold' || tp.status === 'needs-threshold') {
      return [
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-THRESHOLD-MISSING',
          status: 'needs-threshold',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'thresholds.lufs',
          current:
            'measured ' +
            audio.integratedLufs.toFixed(2) +
            ' LUFS / ' +
            audio.truePeakDbtp.toFixed(2) +
            ' dBTP but no target',
          limit: 'explicit target from requirements (D3 未裁)',
          remediation: 'set thresholds.lufs and thresholds.truePeakDbtp, or accept status unverified',
          evidence: 'out/audio-measure.json',
          measuredBy: 'ffmpeg@8.0.1',
          stage: 'P',
          inputTrust: ['D'],
          semantic: 'F2'
        })
      ]
    }

    const out = []
    const tol = Number(effectiveOrDefault('lufsTolerance', ctx.project.thresholds).value)
    if (Math.abs(audio.integratedLufs - Number(lufs.value)) > tol) {
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-LUFS',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'integratedLufs',
          current: audio.integratedLufs.toFixed(2) + ' LUFS',
          limit: String(lufs.value) + ' ±' + tol + ' LU',
          remediation: 're-run loudnorm with the target integrated loudness',
          evidence: 'out/audio-measure.json',
          measuredBy: 'ffmpeg@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    if (audio.truePeakDbtp > Number(tp.value)) {
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-TP',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'truePeakDbtp',
          current: audio.truePeakDbtp.toFixed(2) + ' dBTP',
          limit: '<= ' + String(tp.value) + ' dBTP',
          remediation: 'lower the limiter ceiling or reduce the source gain',
          evidence: 'out/audio-measure.json',
          measuredBy: 'ffmpeg@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    // 声明过的静音段（silentSegments）不误伤：落在声明区间内的静音段豁免
    const declaredSilence = (ctx.project.audio ?? []).flatMap((a) =>
      (a.silentSegments ?? []).map((s) => ({
        startSeconds: a.startSeconds + s.startSeconds,
        endSeconds: a.startSeconds + s.endSeconds
      }))
    )
    const isDeclared = (r: { startSec: number; endSec: number }) =>
      declaredSilence.some((d) => r.startSec >= d.startSeconds - 0.05 && r.endSec <= d.endSeconds + 0.05)
    const minSilence = Number(effectiveOrDefault('audioSilenceMinSec', ctx.project.thresholds).value)
    const longSilence = audio.silentRuns.filter((r) => r.endSec - r.startSec >= minSilence && !isDeclared(r))
    if (audio.silenceRatio > 0.99) {
      // 门禁卡只允许 block / needs-threshold：几乎全静音的素材不足以证明响度控制有效 → 阻断
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-SILENCE-INPUT',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'silenceRatio',
          current: audio.silenceRatio.toFixed(3),
          limit: '< 0.99 (a silent source cannot prove level control)',
          remediation: 'use a non-silent fixture for level verification, or remove the silent-only audio track',
          evidence: 'out/audio-measure.json',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    } else if (longSilence.length > 0) {
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-SILENCE',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'silentRuns',
          current: longSilence.length + ' run(s) >= ' + minSilence + 's',
          limit: 'no undeclared silence in an audio region',
          remediation: 'fill the gap or declare the silent segment',
          evidence: 'out/audio-measure.json',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    const declared = (ctx.project.audio ?? [])[0]
    if (declared?.sampleRate !== undefined && audio.sampleRate !== declared.sampleRate) {
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-FORMAT',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'sampleRate',
          current: String(audio.sampleRate),
          limit: String(declared.sampleRate) + ' (declared)',
          remediation: 'resample the audio track to the declared sample rate before muxing',
          evidence: 'out/audio-measure.json',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    if (declared?.channels !== undefined && audio.channels !== declared.channels) {
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-FORMAT',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'channels',
          current: String(audio.channels),
          limit: String(declared.channels) + ' (declared)',
          remediation: 'mix the audio track to the declared channel count',
          evidence: 'out/audio-measure.json',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    if (declared && Math.abs(audio.durationSec - declared.durationSeconds) > 1 / ctx.plan.fps) {
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-FORMAT',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'durationSec',
          current: audio.durationSec.toFixed(3) + 's',
          limit: declared.durationSeconds.toFixed(3) + 's (declared, ±1 frame)',
          remediation: 'trim or pad the audio to the declared duration',
          evidence: 'out/audio-measure.json',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    if (audio.sampleRate !== 48000) {
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-FORMAT',
          status: 'block',
          objectKind: 'media',
          objectId: 'audio',
          field: 'sampleRate',
          current: String(audio.sampleRate),
          limit: '48000',
          remediation: 'normalize to 48 kHz before muxing',
          evidence: 'out/audio-measure.json',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G21',
          ruleId: 'G21/AUD-OK',
          status: 'pass',
          objectKind: 'media',
          objectId: 'audio',
          field: 'integratedLufs',
          current: audio.integratedLufs.toFixed(2) + ' LUFS / ' + audio.truePeakDbtp.toFixed(2) + ' dBTP',
          limit: String(lufs.value) + ' ±' + tol + ' LU, TP <= ' + String(tp.value),
          measuredBy: 'ffmpeg@8.0.1',
          stage: 'P',
          inputTrust: ['X']
        })
      )
    return out
  }
}
