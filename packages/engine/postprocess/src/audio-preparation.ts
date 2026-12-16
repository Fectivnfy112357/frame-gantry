import { normalizeAudio, type AudioTarget } from './loudnorm.ts'

/** Target normalization is shared by whole-file and segmented encoding. */
export async function prepareAudioForMux(input: string | null, normalized: string, target: AudioTarget) {
  if (!input || (target.lufs === null && target.truePeakDbtp === null)) return { input, error: null }
  try {
    await normalizeAudio(input, normalized, target)
    return { input: normalized, error: null }
  } catch (error) {
    // A failed measurement does not discard otherwise usable media evidence.
    return { input, error: error instanceof Error ? error.message : String(error) }
  }
}
