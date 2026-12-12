import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildArtifact, RenderPlan } from '@framegantry/schema'
import { renderArtifact } from '@framegantry/runtime'
import type { SegmentRenderOptions, SegmentRenderOutput } from '@framegantry/runtime'
import { encodeFrames, summarizeOutput } from '@framegantry/postprocess'
import type { AudioTarget, FilmResult, SegmentEncodeInput } from '@framegantry/postprocess'
import {
  STRUCTURE_RECORD_DIR,
  STRUCTURE_RECORD_FILE,
  attachStructureRecord,
  readStructureRecord,
  structureRecordDigest,
  withOutputFacts
} from '@framegantry/schema/internal'
import type { StructureRecord } from '@framegantry/schema/internal'
import { readLayerCaptureBinding } from '@framegantry/schema/internal/layers'

/** SDK 高层帧渲染入口；渲染状态与续段策略由 runtime 执行。 */
export async function renderFrames(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: SegmentRenderOptions
): Promise<SegmentRenderOutput> {
  return renderArtifact(artifact, plan, opts)
}

export interface RenderFilmOptions extends SegmentRenderOptions {
  audio?: string | null
  target?: AudioTarget
  /** 期望帧数（通常是 plan.durationFrames）；给了就自检 */
  durationFrames?: number
  /** 'none' = 只渲帧（等价于 renderFrames），缺省 mp4 */
  format?: 'mp4' | 'none'
  outFile?: string
}

/** SDK 组合入口：编排 runtime 渲帧与 postprocess 编码，不复制媒体策略。 */
export async function renderFilm(
  artifact: BuildArtifact,
  plan: RenderPlan,
  o: RenderFilmOptions
): Promise<FilmResult & { render: SegmentRenderOutput }> {
  // EXT-04 层组臂：这条路径不读作用链、也不做分层合成。声明了层组调色就必须报错——
  // 不能出一份「声明了却没生效」的成片（与它不接全片臂同一条口径：拿不到就走明确的拒绝）。
  if (readLayerCaptureBinding(artifact))
    throw new Error(
      'E_GRADE_LAYERS_UNSUPPORTED_PATH: renderFilm does not apply layer-scope grading; use run() with --format=mp4'
    )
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
  // EXT-04 全片臂：renderFilm 这条路径拿不到组件目录（资产按「组件目录 + logicalPath」定位），
  // 因此**不接**全片臂——拿不到资产就不猜。全片臂在 run() 那条路径生效（那里有 resolved.componentDirs）。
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
  await finalizeStructureRecord(artifact, plan, outFile, o.outDir)
  return { ...film, render }
}

/**
 * 把输出摘要补进结构记录并落盘（QP4-01 的 postprocess 段收尾）。
 *
 * 落点是产物目录下的 `internal/structure-record.json`：与构建产物同生命周期，
 * 但**不是**公开 sidecar、不进 fingerprint、不给门禁读。没有记录时什么也不写。
 * 写盘失败不改变出片结果（记录是旁证，不是产物的前置条件）。
 */
export async function finalizeStructureRecord(
  artifact: BuildArtifact,
  plan: RenderPlan,
  mediaPath: string,
  outDir: string
): Promise<StructureRecord | null> {
  const record = readStructureRecord(artifact)
  if (!record) return null
  let next: StructureRecord
  try {
    const summary = await summarizeOutput({
      mediaPath,
      declared: {
        fps: plan.fps,
        durationFrames: plan.durationFrames,
        outputWidth: plan.outputWidth,
        outputHeight: plan.outputHeight
      }
    })
    next = withOutputFacts(record, summary)
    attachStructureRecord(artifact, next)
  } catch {
    // 摘要读不出就保住已有记录：不写半份、不把「量不到」写成 0。
    return record
  }
  try {
    const dir = join(outDir, STRUCTURE_RECORD_DIR)
    mkdirSync(dir, { recursive: true })
    const payload = { ...next, recordDigest: structureRecordDigest(next) }
    writeFileSync(join(dir, STRUCTURE_RECORD_FILE), JSON.stringify(payload, null, 2) + '\n')
  } catch {
    // 写盘失败不改变出片结果：记录是旁证，不是产物的前置条件。
  }
  return next
}
