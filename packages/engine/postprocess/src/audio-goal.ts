import { join } from 'node:path'
import { OUTPUT_SAMPLE_RATE } from '@framegantry/schema'
import { mustRun } from './ffmpeg.ts'
import { AAC_ENCODE_HEADROOM_DB, measurePass } from './loudnorm.ts'
import { measureAudio } from './measure.ts'
import { mixAudioFile, type MixTrackInput } from './mix.ts'
import { audioEndSample } from './mux.ts'

export type FixedAudioGoal = { lufs: number; truePeakDbtp: number; toleranceLu: number }

export class AudioGoalRefusal extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super('E_MEDIA_AUDIO_TARGET: ' + message, options)
    this.name = 'AudioGoalRefusal'
  }
}

/** SDK delivery has no permission to compress dynamics to hit a target.
 * Both fresh production and independent narration replay use this recipe. */
export async function prepareFixedAudio(
  sources: readonly MixTrackInput[],
  clock: { frames: number; fps: number },
  target: FixedAudioGoal,
  folder: string
) {
  const samples = audioEndSample(clock.frames, clock.fps)
  const mix = join(folder, 'measure-source.wav')
  await mixAudioFile(sources, samples / OUTPUT_SAMPLE_RATE, mix, { preserveHeadroom: true })
  const analysis = await measurePass(mix, target).catch((cause: unknown) => {
    throw new AudioGoalRefusal('the 48 kHz project mix has no measurable finite loudness/true peak', {
      cause
    })
  })
  const { inputI, inputTp, inputLra } = analysis
  const allowedGain = target.truePeakDbtp - AAC_ENCODE_HEADROOM_DB - inputTp
  const minGain = target.lufs - target.toleranceLu - inputI
  const gain = Math.min(target.lufs - inputI, allowedGain)
  if (gain < minGain)
    throw new AudioGoalRefusal(
      'keeping dynamics and AAC headroom allows at most ' +
        (inputI + allowedGain).toFixed(2) +
        ' LUFS, but the requested interval starts at ' +
        (target.lufs - target.toleranceLu).toFixed(2) +
        ' LUFS'
    )
  const prepared = join(folder, 'fixed-gain.wav')
  const run = (args: string[]) =>
    mustRun('ffmpeg', ['-nostdin', '-hide_banner', '-v', 'error', '-xerror', '-y', ...args], { timeoutMs: 300000 })
  await run(['-i', mix, '-af', 'volume=' + gain + 'dB', '-c:a', 'pcm_f32le', prepared])
  // Audio-only trial with the actual AAC encoder. This proves levels can be
  // achieved, not that the final image+sound output satisfies G21.
  const trial = join(folder, 'verify-gain.m4a')
  await run(['-i', prepared, '-c:a', 'aac', trial])
  const decoded = await measureAudio(trial).catch((cause: unknown) => {
    throw new AudioGoalRefusal('the fixed-gain AAC trial could not be decoded and measured', { cause })
  })
  if (Math.abs(decoded.integratedLufs - target.lufs) > target.toleranceLu || decoded.truePeakDbtp > target.truePeakDbtp)
    throw new AudioGoalRefusal(
      'fixed-gain AAC trial measured ' +
        decoded.integratedLufs +
        ' LUFS and ' +
        decoded.truePeakDbtp +
        ' dBTP outside the requested targets'
    )
  return {
    prepared,
    samples,
    gain,
    input: { lufs: inputI, truePeakDbtp: inputTp, lra: inputLra },
    trial: { lufs: decoded.integratedLufs, truePeakDbtp: decoded.truePeakDbtp, silence: decoded.silentRuns }
  }
}
