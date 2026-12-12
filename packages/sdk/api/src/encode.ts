import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildArtifact, RenderPlan } from '@framegantry/schema'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'
import type { SegmentRenderOptions, SegmentRenderOutput } from '@framegantry/runtime'
import { encodeFrames, gradeLayersAndComposite, summarizeOutput } from '@framegantry/postprocess'
import { assertGradeBindingConsistency, lutToCube, readGradeChain } from '@framegantry/compiler'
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
import type { CaptureLayerId } from '@framegantry/schema/internal/layers'

/** SDK 高层帧渲染入口；渲染状态与续段策略由 runtime 执行。 */
export async function renderFrames(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: SegmentRenderOptions
): Promise<SegmentRenderOutput> {
  // EXT-04：这条出口只交捕获帧。声明了层组调色时，捕获帧不是最终画面——
  // 直接交出去等于拿原帧冒充合成帧，所以明确拒绝，指向编码出口。
  if (readLayerCaptureBinding(artifact))
    throw new Error(
      'E_GRADE_LAYERS_REQUIRE_ENCODE: renderFrames returns capture-stage frames; ' +
        'use run() or renderFilm with mp4 so layer-scope grading reaches the output'
    )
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
  // EXT-04：作用链与分层绑定都随编译产物传递，renderFilm 不必再拿组件目录。
  // 两条调色臂都在这里接上，与 run() 共用同一套 runtime/postprocess 接线。
  const chain = readGradeChain(artifact)
  const layerBinding = readLayerCaptureBinding(artifact)
  // 与 run() 同一条判据：链与绑定一份有一份无时不能静默走「无调色」路径。
  assertGradeBindingConsistency(chain, layerBinding)
  const layerGrading = layerBinding !== undefined && (chain?.layers.length ?? 0) > 0
  if (layerGrading && o.format === 'none')
    throw new Error(
      'E_GRADE_LAYERS_REQUIRE_ENCODE: layer-scope grading is applied at encode time; ' +
        'renderFilm(format: none) would hand out ungraded frames'
    )
  const buildLayerArgv = layerBinding
    ? (layer: CaptureLayerId, range?: { startFrame: number; endFrame: number }) => {
        const entry = layerBinding.entries[layer]
        if (!entry) throw new Error('E_LAYER_PAGE_UNBOUND: ' + layer)
        return buildHyperframesArgv({
          compositionFile: entry.file,
          outDir: o.framesDir as string,
          fps: plan.fps,
          compositionWidth: plan.compositionWidth,
          compositionHeight: plan.compositionHeight,
          workers: o.workers,
          envDrift: o.envDrift,
          ...(range ? { range } : {})
        })
      }
    : undefined
  const render = await renderArtifact(
    artifact,
    plan,
    layerGrading && layerBinding
      ? {
          ...o,
          layerCapture: true,
          buildLayerArgv: buildLayerArgv as NonNullable<typeof buildLayerArgv>
        }
      : o
  )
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
  // EXT-04 全片臂：作用链已随产物过来，`.cube` 仍由 LUT 资产生成；未声明时为 null（行为不变）。
  let gradeCube: string | null = null
  if (chain?.film) {
    gradeCube = join(o.outDir, 'grade.cube')
    writeFileSync(gradeCube, lutToCube(chain.film.lut))
  }
  // EXT-04 层组臂：逐段调色合成后编码（与 run() 同一个 postprocess 实现与同一合成顺序）。
  let segmentsForEncode = segments
  if (layerGrading && layerBinding) {
    const cubes = new Map<CaptureLayerId, string>()
    for (const decl of chain?.layers ?? []) {
      const cubeFile = join(o.outDir, 'grade.layer-' + decl.layers.join('+') + '.cube')
      writeFileSync(cubeFile, lutToCube(decl.lut))
      for (const id of decl.layers) cubes.set(id, cubeFile)
    }
    const composited: SegmentEncodeInput[] = []
    for (const s of render.segments) {
      const composed = await gradeLayersAndComposite({
        layers: layerBinding.layers.map((id) => ({
          id,
          dir: join(s.dir, 'layers', id),
          cubeFile: cubes.get(id) ?? null
        })),
        fps: plan.fps,
        outDir: join(s.dir, 'composited'),
        expectFrames: s.frames
      })
      composited.push({
        index: s.index,
        dir: composed.outDir,
        startFrame: s.startFrame,
        endFrame: s.endFrame,
        frames: composed.frames
      })
    }
    segmentsForEncode = composited
    writeFileSync(
      join(o.outDir, 'grade-layers.json'),
      JSON.stringify(
        {
          version: 1,
          order: layerBinding.layers,
          layers: layerBinding.layers.map((id) => ({ id, cubeFile: cubes.get(id) ?? null })),
          segments: composited.map((s) => ({
            index: s.index,
            dir: s.dir,
            frames: s.frames
          })),
          note: 'layers graded separately and recomposited in host z-order; pixel equivalence with a single-pass render is NOT claimed'
        },
        null,
        2
      ) + '\n'
    )
  }
  const film = await encodeFrames({
    fps: plan.fps,
    encodeSpec: plan.encodeSpec,
    outFile,
    ...(gradeCube ? { grade: { cubeFile: gradeCube } } : {}),
    segments: segmentsForEncode,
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
