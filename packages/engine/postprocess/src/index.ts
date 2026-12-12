import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { EncodeSpec } from '@framegantry/schema'
import { mux } from './mux.ts'
import { probeMedia } from './probe.ts'
import { measureAudio } from './measure.ts'
import { normalizeAudio } from './loudnorm.ts'
import type { AudioTarget } from './loudnorm.ts'
import { mixFilterGraph } from './mix.ts'
import type { MixTrackInput } from './mix.ts'
import { mustRun } from './ffmpeg.ts'

export * from './ffmpeg.ts'
export * from './loudnorm.ts'
export * from './mux.ts'
export * from './probe.ts'
export * from './measure.ts'
export * from './mix.ts'
export * from './encode.ts'
export * from './grade.ts'
export * from './layers.ts'
export * from './labels.ts'
export * from './output-summary.ts'
export * from './pixel-metrics.ts'
export * from './diagnostics.ts'
export * from './visibility-witness.ts'

export interface PostprocessInput {
  framesDir: string
  fps: number
  audio: string | null
  encodeSpec: EncodeSpec
  outFile: string
  target: AudioTarget
  /**
   * 多轨混音（音频原语的落值入口）：给了 >=2 轨就先按包络混成一条，再走原有的响度处理。
   * 只给 1 轨时与 `audio` 单轨路径等价；不给则完全走旧路径（既有夹具都是单轨，行为不变）。
   */
  audioTracks?: MixTrackInput[]
  /** 混音时长（秒）；缺省按 durationFrames/fps 推 */
  mixDurationSeconds?: number
  /**
   * 全片作用域调色（EXT-04）：.cube 路径。作用层包含显示参考层（UI/字幕/视频），
   * 调用方必须已经显式承认过（声明侧的 includesDisplayReference: true）。
   */
  grade?: { cubeFile: string } | null
}

export async function postprocess(i: PostprocessInput): Promise<{
  mediaPath: string
  probe: Awaited<ReturnType<typeof probeMedia>>
  audio: Awaited<ReturnType<typeof measureAudio>> | null
  audioError: string | null
}> {
  mkdirSync(dirname(i.outFile), { recursive: true })
  let audioForMux = i.audio
  // 多轨混音：只在显式给了 >=2 轨时生效。混音失败不吞：它是编排错误，不是可降级的工具异常。
  if (i.audioTracks && i.audioTracks.length > 1) {
    const duration = i.mixDurationSeconds
    if (!Number.isFinite(duration) || (duration as number) <= 0) {
      throw new Error('E_MIX_DURATION: audioTracks given without a positive mixDurationSeconds')
    }
    const graph = mixFilterGraph(i.audioTracks, duration as number)
    const mixed = i.outFile.replace(/\.mp4$/, '.mix.wav')
    const args = ['-hide_banner', '-nostats', '-y']
    for (const src of graph.inputs) args.push('-i', src)
    args.push('-filter_complex', graph.filterComplex, '-map', '[' + graph.label + ']', '-ac', '2', mixed)
    await mustRun('ffmpeg', args, { timeoutMs: 300000 })
    audioForMux = mixed
  }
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
    outFile: i.outFile,
    lutCube: i.grade?.cubeFile ?? null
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
