import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import {
  verifyDeliveryRequest,
  recordMedia,
  type DeliveryBinding,
  type DeliveryRequest,
  type MediaReceipt
} from './media-receipt.ts'
export {
  identifyFile,
  deliveryIdentity,
  verifyFile,
  requestDigest,
  verifyDeliveryRequest,
  type DeliveryRequest,
  type MediaReceipt,
  type MediaFile
} from './media-receipt.ts'
import { dirname, join } from 'node:path'
import { OUTPUT_SAMPLE_RATE, type EncodeSpec } from '@framegantry/schema'
import { audioEndSample, countSequenceFrames, mux } from './mux.ts'
import { probeMedia } from './probe.ts'
import { measureAudio } from './measure.ts'
import { prepareAudioForMux } from './audio-preparation.ts'
import type { AudioTarget } from './loudnorm.ts'
import { mixAudioFile } from './mix.ts'
import type { MixTrackInput } from './mix.ts'

export * from './ffmpeg.ts'
export * from './loudnorm.ts'
export {
  encoderArgs,
  audioArgs,
  muxArgs,
  mux,
  concatArgs,
  concatSegments,
  type ConcatInput,
  type MuxInput
} from './mux.ts'
export * from './probe.ts'
export * from './measure.ts'
export * from './audio-goal.ts'
export { frameBoundary, frameAtOrAfterBoundary, mediaRate } from './media-clock.ts'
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
  delivery?: DeliveryBinding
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
   * 全片作用域调色：.cube 路径。作用层包含显示参考层（UI/字幕/视频），
   * 调用方必须已经显式承认过（声明侧的 includesDisplayReference: true）。
   */
  grade?: { cubeFile: string } | null
}

export async function postprocess(i: PostprocessInput): Promise<{
  mediaPath: string
  probe: Awaited<ReturnType<typeof probeMedia>>
  audio: Awaited<ReturnType<typeof measureAudio>> | null
  audioError: string | null
  receipt?: MediaReceipt
}> {
  if (i.delivery) {
    i = structuredClone(i)
    verifyDeliveryRequest(i as DeliveryRequest)
    writeFileSync(join(dirname(i.outFile), 'started'), i.delivery!.requestDigest, { flag: 'wx' })
  }
  mkdirSync(dirname(i.outFile), { recursive: true })
  const scratch = mkdtempSync(join(dirname(i.outFile), '.mux-'))
  try {
    let audioForMux = i.audio
    // 混音失败是编排错误，不能继续使用单轨出片。
    if (i.audioTracks?.length) {
      const duration =
        i.mixDurationSeconds ?? audioEndSample(countSequenceFrames(i.framesDir), i.fps) / OUTPUT_SAMPLE_RATE
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error('E_MIX_DURATION: audioTracks given without a positive mixDurationSeconds')
      }
      audioForMux = await mixAudioFile(i.audioTracks, duration, join(scratch, 'mix.wav'))
    }
    const prepared = await prepareAudioForMux(audioForMux, join(scratch, 'normalized.wav'), i.target)
    const mediaPath = await mux({
      framesDir: i.framesDir,
      fps: i.fps,
      audio: prepared.input,
      encodeSpec: i.encodeSpec,
      outFile: i.outFile,
      lutCube: i.grade?.cubeFile ?? null
    })
    const probe = await probeMedia(mediaPath)
    const hasAudio = probe.streams.some((s) => s.codecType === 'audio')
    // 音频测量异常不应该吞掉已经产出的媒体证据（媒体完整性 仍要能核对八项）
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
    const receipt = i.delivery
      ? await recordMedia(i as DeliveryRequest, audioForMux, prepared.input, prepared.error)
      : undefined
    return { mediaPath, probe, audio, audioError: audioError ?? prepared.error, ...(receipt ? { receipt } : {}) }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
