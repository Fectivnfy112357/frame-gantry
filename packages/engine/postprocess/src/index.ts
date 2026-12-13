import { readdirSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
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
   * 显式轨道按包络混成一条，响度处理和封装共用混音结果。
   * 未提供轨道列表时直接使用 audio。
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
  const scratch = mkdtempSync(join(dirname(i.outFile), '.mux-'))
  try {
    let audioForMux = i.audio
    // 混音失败是编排错误，不能继续使用单轨出片。
    if (i.audioTracks?.length) {
      const duration =
        i.mixDurationSeconds ?? readdirSync(i.framesDir).filter((f) => /^frame_\d{6}\.png$/.test(f)).length / i.fps
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error('E_MIX_DURATION: audioTracks given without a positive mixDurationSeconds')
      }
      const graph = mixFilterGraph(i.audioTracks, duration)
      const mixed = join(scratch, 'mix.wav')
      const args = ['-hide_banner', '-nostats', '-y']
      for (const src of graph.inputs) args.push('-i', src)
      args.push(
        '-filter_complex',
        graph.filterComplex,
        '-map',
        '[' + graph.label + ']',
        '-ac',
        '2',
        '-t',
        String(duration),
        mixed
      )
      await mustRun('ffmpeg', args, { timeoutMs: 300000 })
      audioForMux = mixed
    }
    let normalizeError: string | null = null
    if (audioForMux && (i.target.lufs !== null || i.target.truePeakDbtp !== null)) {
      const normalized = join(scratch, 'normalized.wav')
      try {
        await normalizeAudio(audioForMux, normalized, i.target)
        audioForMux = normalized
      } catch (err) {
        // loudnorm 失败（例如 -inf 输入）不得连带吞掉视频证据：退回原始音轨继续 mux，并记录原因
        normalizeError = err instanceof Error ? err.message : String(err)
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
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
