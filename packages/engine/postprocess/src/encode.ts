import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { EncodeSpec, MediaProbe } from '@framegantry/schema'
import { mux, concatEncodedSegments, countSequenceFrames } from './mux.ts'
import { probeMedia, countFrames } from './probe.ts'
import { measureAudio } from './measure.ts'
import type { AudioTarget } from './loudnorm.ts'
import { prepareAudioForMux } from './audio-preparation.ts'
import { mixAudioFile, type MixTrackInput } from './mix.ts'

export interface SegmentEncodeInput {
  index: number
  /** 该段的帧目录（分段渲出的 seg-XXXX） */
  dir: string
  startFrame: number
  endFrame: number
  frames: number
}

export interface SegmentEncodeReport {
  index: number
  file: string | null
  dir: string
  startFrame: number
  endFrame: number
  frames: number
}

export interface FilmResult {
  /** 不裁阈值时一律 unverified：出了片，但不代表可交付 */
  status: 'qualified' | 'unverified'
  outFile: string | null
  /** 解码后实测帧数（不是计划值） */
  frames: number
  expectedFrames: number
  segments: SegmentEncodeReport[]
  probe?: MediaProbe
  /** 解码后实测的音频八项（音频质量 的输入）；未测到就是 null，不得当 0 */
  audio?: Awaited<ReturnType<typeof measureAudio>> | null
  audioError?: string | null
}

export interface EncodeFramesOptions {
  fps: number
  encodeSpec: EncodeSpec
  outFile: string
  /** 单段/整片：帧序列目录 */
  framesDir?: string
  /** 分段：每段一个目录（按序），与 renderFrames 的产物同源 */
  segments?: readonly SegmentEncodeInput[]
  audio?: string | null
  /** Absolute, source-event-aligned tracks; mixed once for the whole delivery. */
  audioTracks?: MixTrackInput[]
  target?: AudioTarget
  /** 期望帧数；给了就做 `nb_frames == expectedFrames` 自检，差一帧即拒绝 */
  durationFrames?: number
  status?: 'qualified' | 'unverified'
  /**
   * 全片作用域调色：.cube 路径。给了就在每段的编码滤镜链里加 lut3d——
   * 逐段施加与整片施加等价（同一个 LUT、同一个域），但**含显示参考层**。
   */
  grade?: { cubeFile: string } | null
}

/**
 * 只编码：帧目录（或已渲好的段）→ mp4。**不 import 也不调用任何渲染入口**，
 * 所以「编码入口独立」这条判据靠的是调用图，不是注释。
 */
export async function encodeFrames(o: EncodeFramesOptions): Promise<FilmResult> {
  mkdirSync(dirname(o.outFile), { recursive: true })
  // A late decode or media validation failure must not replace the last valid
  // film. Stage beside the target so the final rename is on one filesystem.
  const staging = mkdtempSync(join(dirname(o.outFile), '.encode-'))
  const stagedFile = join(staging, basename(o.outFile))
  try {
    const verified = await encodeFramesTo(o, stagedFile)
    renameSync(stagedFile, o.outFile)
    return verified
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

async function encodeFramesTo(o: EncodeFramesOptions, stagedFile: string): Promise<FilmResult> {
  const segmentInputs = o.segments ?? []
  const reports: SegmentEncodeReport[] = []
  let probe: MediaProbe | undefined
  let audio: Awaited<ReturnType<typeof measureAudio>> | null = null
  let audioError: string | null | undefined
  const target = o.target ?? { lufs: null, truePeakDbtp: null }

  if (segmentInputs.length > 1) {
    // 边渲边编：每段单独编码成 mp4 再 concat。段内不带音轨（音轨在 concat 时混入），
    // 每段首帧强制 IDR —— 否则 concat 后接缝处会多出可辨的预测残差。
    const files: string[] = []
    const segmentFrameCounts: number[] = []
    for (const seg of segmentInputs) {
      const file = join(dirname(o.outFile), 'seg-' + String(seg.index).padStart(4, '0') + '.mp4')
      await mux({
        framesDir: seg.dir,
        fps: o.fps,
        audio: null,
        encodeSpec: o.encodeSpec,
        outFile: file,
        forceKeyframeAtStart: true,
        lutCube: o.grade?.cubeFile ?? null
      })
      files.push(file)
      segmentFrameCounts.push(countSequenceFrames(seg.dir))
      reports.push({
        index: seg.index,
        file,
        dir: seg.dir,
        startFrame: seg.startFrame,
        endFrame: seg.endFrame,
        frames: seg.frames
      })
    }
    const scratch = mkdtempSync(join(dirname(o.outFile), '.mux-'))
    let normalizeError: string | null
    try {
      const requested = o.encodeSpec.streamLayout === 'video+audio'
      const plannedDuration = segmentFrameCounts.reduce((total, frames) => total + frames, 0) / o.fps
      const audioInput =
        requested && o.audioTracks?.length
          ? await mixAudioFile(o.audioTracks, plannedDuration, join(scratch, 'mix.wav'))
          : requested
            ? (o.audio ?? null)
            : null
      const prepared = await prepareAudioForMux(audioInput, join(scratch, 'normalized.wav'), target)
      normalizeError = prepared.error
      await concatEncodedSegments(
        {
          segments: files,
          fps: o.fps,
          audio: null,
          audioForFilm: prepared.input,
          encodeSpec: o.encodeSpec,
          outFile: stagedFile
        },
        segmentFrameCounts
      )
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
    probe = await probeOf(stagedFile)
    if (
      (o.audio || o.audioTracks?.length) &&
      o.encodeSpec.streamLayout === 'video+audio' &&
      !probe?.streams.some((s) => s.codecType === 'audio')
    )
      throw new Error('E_MUX_AUDIO: requested audio stream is missing from ' + o.outFile)
    // 分段路径的响度只能在**拼接后的成片**上量（段内 -an，量段没有意义）
    if (probe && (o.audio || o.audioTracks?.length) && probe.streams.some((s) => s.codecType === 'audio')) {
      try {
        const measured = await measureAudio(stagedFile)
        if (measured.source !== 'decoded-final')
          throw new Error('E_ESTIMATE_AS_RESULT: measurement must come from the decoded final file')
        audio = measured
      } catch (err) {
        audio = null
        audioError = err instanceof Error ? err.message : String(err)
      }
    }
    audioError ??= normalizeError
  } else {
    const framesDir = segmentInputs[0]?.dir ?? o.framesDir
    if (!framesDir) throw new Error('E_ENCODE_NO_INPUT: give framesDir or segments')
    const { postprocess } = await import('./index.ts')
    const pp = await postprocess({
      framesDir,
      fps: o.fps,
      audio: o.audio ?? null,
      audioTracks: o.audioTracks,
      encodeSpec: o.encodeSpec,
      outFile: stagedFile,
      target,
      grade: o.grade ?? null
    })
    probe = pp.probe
    audio = pp.audio
    audioError = pp.audioError
    reports.push({
      index: segmentInputs[0]?.index ?? 0,
      file: o.outFile,
      dir: framesDir,
      startFrame: segmentInputs[0]?.startFrame ?? 0,
      endFrame: segmentInputs[0]?.endFrame ?? 0,
      frames: segmentInputs[0]?.frames ?? 0
    })
  }

  if (
    o.audioTracks?.length &&
    o.encodeSpec.streamLayout === 'video+audio' &&
    !probe?.streams.some((stream) => stream.codecType === 'audio')
  )
    throw Error('E_MUX_AUDIO: prepared contact audio is missing from ' + o.outFile)

  const frames = await countFrames(stagedFile)
  const expectedFrames =
    o.durationFrames ?? (segmentInputs.length > 0 ? segmentInputs.reduce((a, s) => a + s.frames, 0) : frames)
  if (expectedFrames > 0 && frames !== expectedFrames)
    throw new Error(
      'E_FRAMECOUNT_MISMATCH: ' + o.outFile + ' has ' + frames + ' decoded frames, expected ' + expectedFrames
    )

  return {
    status: o.status ?? 'unverified',
    outFile: o.outFile,
    frames,
    expectedFrames,
    segments: reports,
    ...(probe ? { probe } : {}),
    audio,
    ...(audioError === undefined ? {} : { audioError })
  }
}

async function probeOf(file: string): Promise<MediaProbe | undefined> {
  if (!existsSync(file)) return undefined
  return probeMedia(file)
}
