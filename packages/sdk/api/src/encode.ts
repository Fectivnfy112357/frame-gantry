import { mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BuildArtifact, EncodeSpec, MediaProbe, RenderPlan } from '@framegantry/schema'
import { postprocess } from '@framegantry/postprocess'
import { mux, concatSegments, countFrames, measureAudio } from '@framegantry/postprocess'
import type { AudioTarget } from '@framegantry/postprocess'
import { renderArtifact } from './render.ts'
import type { RenderOptions, RenderStageOutput } from './render.ts'

/**
 * 三个高层动词（B1）：
 *
 *  `renderFrames` —— 只渲帧，不编码；
 *  `encodeFrames` —— 只编码（给帧目录或已渲好的段），**不触发任何渲染**；
 *  `renderFilm`   —— 组合糖：`renderFrames` 之后 `encodeFrames`，没有第三份实现。
 *
 * 三者产出的 mp4 都走 `postprocess/mux.ts` 的同一份编码参数（SIL-ENC-04 守着）。
 */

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
  /** 解码后实测的音频八项（G21 的输入）；未测到就是 null，不得当 0 */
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
  target?: AudioTarget
  /** 期望帧数；给了就做 `nb_frames == expectedFrames` 自检，差一帧即拒绝 */
  durationFrames?: number
  status?: 'qualified' | 'unverified'
}

/**
 * 只编码：帧目录（或已渲好的段）→ mp4。**不 import 也不调用任何渲染入口**，
 * 所以「编码入口独立」这条判据靠的是调用图，不是注释。
 */
export async function encodeFrames(o: EncodeFramesOptions): Promise<FilmResult> {
  mkdirSync(dirname(o.outFile), { recursive: true })
  const segmentInputs = o.segments ?? []
  const reports: SegmentEncodeReport[] = []
  let probe: MediaProbe | undefined
  let audio: Awaited<ReturnType<typeof measureAudio>> | null = null
  let audioError: string | null | undefined
  const target = o.target ?? { lufs: null, truePeakDbtp: null }

  if (segmentInputs.length > 1) {
    // 边渲边编（B7）：每段单独编码成 mp4 再 concat。段内不带音轨（音轨在 concat 时混入），
    // 每段首帧强制 IDR —— 否则 concat 后接缝处会多出可辨的预测残差。
    const files: string[] = []
    for (const seg of segmentInputs) {
      const file = join(dirname(o.outFile), 'seg-' + String(seg.index).padStart(4, '0') + '.mp4')
      await mux({
        framesDir: seg.dir,
        fps: o.fps,
        audio: null,
        encodeSpec: o.encodeSpec,
        outFile: file,
        forceKeyframeAtStart: true
      })
      files.push(file)
      reports.push({
        index: seg.index,
        file,
        dir: seg.dir,
        startFrame: seg.startFrame,
        endFrame: seg.endFrame,
        frames: seg.frames
      })
    }
    await concatSegments({
      segments: files,
      fps: o.fps,
      audio: null,
      audioForFilm: o.audio ?? null,
      encodeSpec: o.encodeSpec,
      outFile: o.outFile
    })
    probe = await probeOf(o.outFile)
    // 分段路径的响度只能在**拼接后的成片**上量（段内 -an，量段没有意义）
    if (probe && o.audio && probe.streams.some((s) => s.codecType === 'audio')) {
      try {
        const measured = await measureAudio(o.outFile)
        if (measured.source !== 'decoded-final')
          throw new Error('E_ESTIMATE_AS_RESULT: measurement must come from the decoded final file')
        audio = measured
      } catch (err) {
        audio = null
        audioError = err instanceof Error ? err.message : String(err)
      }
    }
  } else {
    const framesDir = segmentInputs[0]?.dir ?? o.framesDir
    if (!framesDir) throw new Error('E_ENCODE_NO_INPUT: give framesDir or segments')
    const pp = await postprocess({
      framesDir,
      fps: o.fps,
      audio: o.audio ?? null,
      encodeSpec: o.encodeSpec,
      outFile: o.outFile,
      target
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

  const frames = await countFrames(o.outFile)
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
  const { probeMedia } = await import('@framegantry/postprocess')
  if (!existsSync(file)) return undefined
  return probeMedia(file)
}

/** 高层动词①：只渲帧。返回的分段明细就是 segments.json 的来源。 */
export async function renderFrames(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: RenderOptions
): Promise<RenderStageOutput> {
  return renderArtifact(artifact, plan, opts)
}

export interface RenderFilmOptions extends RenderOptions {
  audio?: string | null
  target?: AudioTarget
  /** 期望帧数（通常是 plan.durationFrames）；给了就自检 */
  durationFrames?: number
  /** 'none' = 只渲帧（等价于 renderFrames），缺省 mp4 */
  format?: 'mp4' | 'none'
  outFile?: string
}

/**
 * 高层动词③：一条命令出片。组合糖——渲帧 + 编码，两段都是既有实现。
 * 失败优先于假绿：帧数对不上就抛错，不返回「差不多」的成片。
 */
export async function renderFilm(
  artifact: BuildArtifact,
  plan: RenderPlan,
  o: RenderFilmOptions
): Promise<FilmResult & { render: RenderStageOutput }> {
  const render = await renderArtifact(artifact, plan, o)
  const outFile = o.outFile ?? join(o.outDir, 'out.mp4')
  const segments: SegmentEncodeInput[] = render.segments.map((s) => ({
    index: s.index,
    dir: s.dir,
    startFrame: s.startFrame,
    endFrame: s.endFrame,
    frames: s.frames
  }))
  if (o.format === 'none') {
    return {
      status: 'unverified',
      outFile: null,
      frames: render.first.frames.count,
      expectedFrames: o.durationFrames ?? plan.durationFrames,
      segments: segments.map((s) => ({ ...s, file: null })),
      render
    }
  }
  const film = await encodeFrames({
    fps: plan.fps,
    encodeSpec: plan.encodeSpec,
    outFile,
    segments,
    audio: o.audio ?? null,
    ...(o.target ? { target: o.target } : {}),
    durationFrames: o.durationFrames ?? plan.durationFrames,
    status: 'unverified'
  })
  return { ...film, render }
}
