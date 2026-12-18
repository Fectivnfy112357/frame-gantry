import { mkdtempSync, writeFileSync, mkdirSync, linkSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  assertGradeBindingConsistency,
  hasIssuedCaptureCredential,
  lutToCube,
  readCompiledCaptureOrigin,
  readGradeChain
} from '@framegantry/compiler'
import { gradeLayersAndComposite, gradeFrameSequence } from '@framegantry/postprocess'
import {
  readLayerCaptureBinding,
  type CaptureLayerId,
  type LayerCaptureBinding
} from '@framegantry/schema/internal/layers'
import {
  buildHyperframesArgv,
  admitCapture,
  assertCaptureArgv,
  COMPOSITION_FLAG,
  assertCaptureComplete,
  renderArtifact as capture,
  scanFrames,
  scanFrameFiles,
  readContactCaptureBatch,
  type SegmentRenderOptions
} from '@framegantry/runtime'
import { prepareDirectedAssembly } from './director.ts'
import type { RenderPlan } from '@framegantry/schema'

export function layerOptions(
  binding: LayerCaptureBinding | undefined,
  plan: RenderPlan,
  opts: Pick<SegmentRenderOptions, 'workers' | 'envDrift'>,
  outDir: string
) {
  if (!binding) return {}
  return {
    layerCapture: true,
    buildLayerArgv: (layer: CaptureLayerId, range?: { startFrame: number; endFrame: number }) => {
      const entry = binding.entries[layer]
      if (!entry) throw new Error('E_LAYER_PAGE_UNBOUND: ' + layer)
      return buildHyperframesArgv({
        compositionFile: entry.file,
        outDir,
        fps: plan.fps,
        compositionWidth: plan.compositionWidth,
        compositionHeight: plan.compositionHeight,
        workers: opts.workers,
        envDrift: opts.envDrift,
        ...(range ? { range } : {})
      })
    }
  }
}

/** Direct capture, including exposure, must go through the same adopted view as runAssembly. */
export async function renderArtifact(
  artifact: Parameters<typeof capture>[0],
  plan: RenderPlan,
  opts: SegmentRenderOptions
) {
  if (!hasIssuedCaptureCredential(artifact)) {
    admitCapture(artifact, plan)
    throw new Error('E_CAPTURE_CREDENTIAL_ORIGIN: use an artifact issued by the current compiler')
  }
  const original = readCompiledCaptureOrigin(artifact)
  if (!original) return renderPreparedArtifact(artifact, plan, opts)
  admitCapture(artifact, plan)
  assertCaptureArgv(artifact, opts.argv)
  if (opts.vehicleClock && original.doc.operations?.some(({ visible }) => visible.length))
    throw new Error('E_DOMAIN_VEHICLE_CAPTURE: the configured source clock has no mandatory camera witness')
  const selected = await prepareDirectedAssembly(original)
  if (selected === original) return renderPreparedArtifact(artifact, plan, opts)
  const rebind = (argv: string[]) => {
    assertCaptureArgv(artifact, argv)
    return argv.map((arg) => (arg.startsWith(COMPOSITION_FLAG) ? COMPOSITION_FLAG + selected.artifact.entry : arg))
  }
  return renderPreparedArtifact(selected.artifact, selected.plan, {
    ...opts,
    argv: rebind(opts.argv),
    ...(opts.buildArgv ? { buildArgv: (range) => rebind(opts.buildArgv!(range)) } : {})
  })
}

const capturedContactDigests = new WeakMap<object, string>()
export const readCapturedContactDigest = (rendered: object) => capturedContactDigests.get(rendered)

/** 原始捕获记录保留在 first，调用方按 finalFrames 读取实际调色后的帧。 */
export async function renderPreparedArtifact(...args: Parameters<typeof capture>) {
  const [artifact, plan, opts] = args
  const chain = readGradeChain(artifact)
  const binding = readLayerCaptureBinding(artifact)
  assertGradeBindingConsistency(chain, binding)
  const frames = opts.framesDir ?? join(opts.outDir, 'frames')
  const result = await capture(artifact, plan, {
    ...opts,
    buildArgv:
      opts.buildArgv ??
      ((range) =>
        buildHyperframesArgv({
          compositionFile: artifact.entry,
          outDir: frames,
          fps: plan.fps,
          compositionWidth: plan.compositionWidth,
          compositionHeight: plan.compositionHeight,
          workers: opts.workers,
          envDrift: opts.envDrift,
          range
        })),
    ...layerOptions(binding, plan, opts, frames)
  })
  assertCaptureComplete(result.first)
  const receipt = readContactCaptureBatch(
    result.segments.length > 1
      ? result.segments.map(({ logPath }) => readFileSync(logPath, 'utf8'))
      : [result.first.renderLog.text ?? ''],
    plan,
    artifact
  )
  const fps = plan.fps
  let dir = result.exposure?.dir ?? frames
  if (binding && chain) {
    const cubes = new Map<CaptureLayerId, string>()
    for (const decl of chain.layers) {
      const file = join(opts.outDir, 'grade.layer-' + decl.layers.join('+') + '.cube')
      writeFileSync(file, lutToCube(decl.lut))
      for (const id of decl.layers) cubes.set(id, file)
    }
    // 分段复用以各段自己的原始图层为准。只在本次独占目录内按时间顺序链接，避免旧合成帧污染。
    if (result.segments.length > 1) {
      dir = mkdtempSync(join(frames, 'joined-'))
      for (const id of binding.layers) {
        const dest = join(dir, 'layers', id)
        mkdirSync(dest, { recursive: true })
        let index = 0
        for (const segment of result.segments) {
          const layer = segment.layer?.[id]
          if (!layer || layer.frames !== segment.frames) throw new Error('E_LAYER_FRAME_COUNT: ' + id)
          for (const file of scanFrameFiles(layer.dir)) {
            linkSync(file.path, join(dest, 'frame_' + String(++index).padStart(6, '0') + '.png'))
          }
        }
      }
    }
    const graded = await gradeLayersAndComposite({
      layers: binding.layers.map((id) => ({ id, dir: join(dir, 'layers', id), cubeFile: cubes.get(id) ?? null })),
      fps,
      outDir: join(frames, 'composited'),
      expectFrames: result.first.frames.count
    })
    dir = graded.outDir
  }
  if (chain?.film) {
    const cubeFile = join(opts.outDir, 'grade.cube')
    writeFileSync(cubeFile, lutToCube(chain.film.lut))
    const film = await gradeFrameSequence({
      framesDir: dir,
      outDir: mkdtempSync(join(frames, 'film-')),
      fps,
      cubeFile,
      includesDisplayReference: chain.film.includesDisplayReference
    })
    dir = film.outDir
  }
  const finalFrames = dir === frames ? result.first.frames : scanFrames(dir)
  if (finalFrames.count !== result.first.frames.count) throw new Error('E_FINAL_FRAME_COUNT')
  const output = { ...result, finalFrames, ...(receipt.tracks.length ? { contactAudio: receipt.tracks } : {}) }
  capturedContactDigests.set(output, receipt.digest)
  return output
}
