import { join } from 'node:path'
import type { BuildArtifact, RenderPlan } from '@framegantry/schema'
import { renderArtifact } from '@framegantry/runtime'
import type { SegmentRenderOptions, SegmentRenderOutput } from '@framegantry/runtime'
import { encodeFrames } from '@framegantry/postprocess'
import type { AudioTarget, FilmResult, SegmentEncodeInput } from '@framegantry/postprocess'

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
