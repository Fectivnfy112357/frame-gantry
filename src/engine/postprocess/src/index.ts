import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { EncodeSpec } from '@framegantry/schema'
import { mux } from './mux.ts'
import { probeMedia } from './probe.ts'
import { measureAudio } from './measure.ts'
import { normalizeAudio } from './loudnorm.ts'
import type { AudioTarget } from './loudnorm.ts'

export * from './ffmpeg.ts'
export * from './loudnorm.ts'
export * from './mux.ts'
export * from './probe.ts'
export * from './measure.ts'

export interface PostprocessInput {
  framesDir: string
  fps: number
  audio: string | null
  encodeSpec: EncodeSpec
  outFile: string
  target: AudioTarget
}

export async function postprocess(i: PostprocessInput): Promise<{
  mediaPath: string
  probe: Awaited<ReturnType<typeof probeMedia>>
  audio: Awaited<ReturnType<typeof measureAudio>> | null
  audioError: string | null
}> {
  mkdirSync(dirname(i.outFile), { recursive: true })
  let audioForMux = i.audio
  let normalizeError: string | null = null
  if (i.audio && (i.target.lufs !== null || i.target.truePeakDbtp !== null)) {
    const normalized = i.outFile.replace(/\.mp4$/, '.loudnorm.wav')
    try {
      await normalizeAudio(i.audio, normalized, i.target)
      audioForMux = normalized
    } catch (err) {
      // loudnorm 失败（例如 -inf 输入）不得连带吞掉视频证据：退回原始音轨继续 mux，并记录原因
      normalizeError = err instanceof Error ? err.message : String(err)
      audioForMux = i.audio
    }
  }
  const mediaPath = await mux({
    framesDir: i.framesDir,
    fps: i.fps,
    audio: audioForMux,
    encodeSpec: i.encodeSpec,
    outFile: i.outFile
  })
  const probe = await probeMedia(mediaPath)
  const hasAudio = probe.streams.some((s) => s.codecType === 'audio')
  // 音频测量异常不应该吞掉已经产出的媒体证据（G17 仍要能核对八项）
  let audio = null
  let audioError: string | null = null
  if (hasAudio) {
    try {
      audio = await measureAudio(mediaPath)
      if (audio.source !== 'decoded-final')
        throw new Error('E_ESTIMATE_AS_RESULT: measurement must come from the decoded final file')
    } catch (err) {
      audio = null
      audioError = err instanceof Error ? err.message : String(err)
    }
  }
  return { mediaPath, probe, audio, audioError: audioError ?? normalizeError }
}
