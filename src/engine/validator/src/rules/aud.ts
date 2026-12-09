import type { RuleResult, AudioMeasurement, Thresholds } from '@framegantry/schema'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import { rule } from './shared.ts'

/**
 * VAL-AUD-001：LUFS / TP / 静音段。
 * 目标值缺失（D3 未裁）→ 'incomplete'（不得 pass）；静音素材（silenceRatio>0.99）不足以证明控制有效 → 单独 warn 语义用 pass+note 不可行，这里记 'incomplete'。
 */
export function ruleAud(i: { audio: AudioMeasurement; thresholds: Thresholds }): RuleResult[] {
  const out: RuleResult[] = []
  const t = i.thresholds ?? DEFAULT_THRESHOLDS
  if (i.audio.source !== 'decoded-final') {
    out.push(
      rule('VAL-SELF-001', 'error', 'audio measurement must come from the decoded final file, got ' + i.audio.source)
    )
    return out
  }
  if (t.lufs === null || t.truePeakDbtp === null) {
    out.push(
      rule(
        'VAL-AUD-001',
        'incomplete',
        'LUFS/TP target missing (D3 not ruled) — measurement ' +
          i.audio.integratedLufs.toFixed(2) +
          ' LUFS / ' +
          i.audio.truePeakDbtp.toFixed(2) +
          ' dBTP recorded but not judged',
        { kind: 'media', id: 'audio' },
        i.audio.integratedLufs,
        'explicit target'
      )
    )
  } else {
    const tol = t.lufsTolerance ?? DEFAULT_THRESHOLDS.lufsTolerance
    if (Math.abs(i.audio.integratedLufs - t.lufs) > tol) {
      out.push(
        rule(
          'VAL-AUD-001',
          'fail',
          'integrated ' + i.audio.integratedLufs.toFixed(2) + ' LUFS outside ±' + tol + ' of ' + t.lufs,
          { kind: 'media', id: 'audio' },
          i.audio.integratedLufs,
          t.lufs
        )
      )
    } else {
      out.push(
        rule(
          'VAL-AUD-001',
          'pass',
          'integrated ' + i.audio.integratedLufs.toFixed(2) + ' LUFS within ±' + tol + ' of ' + t.lufs
        )
      )
    }
    if (i.audio.truePeakDbtp > t.truePeakDbtp) {
      out.push(
        rule(
          'VAL-AUD-002',
          'fail',
          'true peak ' + i.audio.truePeakDbtp.toFixed(2) + ' dBTP above ' + t.truePeakDbtp,
          { kind: 'media', id: 'audio' },
          i.audio.truePeakDbtp,
          t.truePeakDbtp
        )
      )
    }
  }
  if (i.audio.silenceRatio > 0.99) {
    out.push(
      rule(
        'VAL-AUD-003',
        'incomplete',
        'audio is almost entirely silent (ratio ' +
          i.audio.silenceRatio.toFixed(3) +
          '): cannot prove level control works',
        { kind: 'media', id: 'audio' },
        i.audio.silenceRatio,
        '< 0.99'
      )
    )
  } else {
    const longSilence = i.audio.silentRuns.filter(
      (r) => r.endSec - r.startSec >= (t.audioSilenceMinSec ?? DEFAULT_THRESHOLDS.audioSilenceMinSec)
    )
    if (longSilence.length > 0) {
      out.push(
        rule(
          'VAL-AUD-004',
          'fail',
          longSilence.length + ' silent run(s) >= ' + (t.audioSilenceMinSec ?? 0.5) + 's in an audio region',
          { kind: 'media', id: 'audio' },
          longSilence[0]!.startSec,
          'no long silence'
        )
      )
    }
  }
  return out
}
