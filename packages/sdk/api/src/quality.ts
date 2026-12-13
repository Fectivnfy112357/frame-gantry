import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AssemblyCompileResult } from '@framegantry/compiler'
import { g04 } from '@framegantry/gates/pre/g04-comp'
import { g14 } from '@framegantry/gates/mid/g14-frames'
import { registerAllGates } from '@framegantry/gates/all'
import { applyFailureHint, gatesForEntry, runGates, type GateContext } from '@framegantry/gates'
import type { AudioMeasurement, GateVerdict } from '@framegantry/schema'
import { buildHyperframesArgv, loadedModules, probePage } from '@framegantry/runtime'
import {
  projectColor,
  type RegionSpec,
  tokenToRgb,
  openFrameSource,
  scanSequence,
  validateOutput
} from '@framegantry/validator'
import { encodeFrames } from '@framegantry/postprocess'
import { renderArtifact } from './assembly-render.ts'

export class QualityError extends Error {
  code: number
  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

function assemblyContext(compiled: AssemblyCompileResult, argv: string[], envDrift: boolean): GateContext {
  const { plan, doc, resolved, artifact, root, packagedComponentRoot, outDir, quality, timeline } = compiled
  return {
    stage: 'A',
    plan: quality.audio ? { ...plan, encodeSpec: { ...plan.encodeSpec, streamLayout: 'video+audio' } } : plan,
    argv,
    artifact,
    root,
    packagedComponentRoot,
    workDir: outDir,
    quality,
    manifestSet: resolved.manifests,
    componentDirs: Object.fromEntries(resolved.componentDirs),
    slotsByPath: Object.fromEntries(resolved.instances.map((i) => [i.instancePath, i.slots])),
    project: {
      id: plan.compositionId,
      width: plan.compositionWidth,
      height: plan.compositionHeight,
      durationFrames: plan.durationFrames,
      seed: plan.seed,
      fps: plan.fps,
      renderMode: plan.renderMode,
      theme: doc.theme,
      timeline,
      thresholds: plan.thresholds
    },
    overrides: { forced: [], waivers: [], envDrift }
  }
}

export async function auditPublication(ctx: Omit<GateContext, 'stage'>) {
  registerAllGates()
  return runGates('PUB', { ...ctx, plan: { ...ctx.plan, gates: gatesForEntry('full') }, stage: 'PUB' })
}

export async function runAssembly(
  compiled: AssemblyCompileResult,
  options: {
    workers?: number
    envDrift?: boolean
    format?: 'mp4' | 'png-sequence'
    check?: boolean
    preflight?: boolean
  } = {}
) {
  let frames = 0
  let outFile: string | undefined
  let framesDir: string | undefined
  const { quality, root, toolchainRoot, outDir } = compiled
  const { format = 'png-sequence', workers = 1, envDrift = false, preflight = false, check = false } = options
  let audio: AudioMeasurement | null = null
  const colors = []
  const verdicts: GateVerdict[] = []
  if (quality.audio && format !== 'mp4') throw new QualityError(11, 'audio requires MP4')
  if (quality.isolatePath && format !== 'png-sequence') throw new QualityError(11, 'isolation requires PNG')

  const argvOut = buildHyperframesArgv({
    compositionFile: compiled.artifact.entry,
    outDir: join(outDir, 'frames'),
    fps: compiled.plan.fps,
    compositionWidth: compiled.plan.compositionWidth,
    compositionHeight: compiled.plan.compositionHeight,
    workers: workers,
    envDrift: envDrift
  })
  const context = assemblyContext(compiled, argvOut, envDrift)
  context.toolchainRoot = existsSync(join(root, 'node_modules/.bin/hyperframes')) ? root : toolchainRoot
  if (check || preflight) {
    registerAllGates()
    verdicts.push(...(await runGates('A', context)))
  } else {
    verdicts.push(...(await g04.run(context)).map((v) => applyFailureHint(context, v)))
  }
  if (check && !preflight && !verdicts.some((v) => v.status === 'block')) {
    verdicts.push(...(await runGates('B', { ...context, stage: 'B' })))
    const probe = await probePage({
      indexHtml: compiled.artifact.entry,
      readinessTimeoutMs: compiled.plan.thresholds.readinessTimeoutMs,
      families: [],
      requiresThree: compiled.plan.envRequirement.requiresThree
    })
    verdicts.push(...(await runGates('C', { ...context, probe, stage: 'C', priorVerdicts: verdicts })))
  }
  if (!preflight && !verdicts.some((v) => v.status === 'block')) {
    const rendered = await renderArtifact(compiled.artifact, compiled.plan, {
      root: context.toolchainRoot,
      outDir,
      workers: workers,
      envDrift: envDrift,
      argv: argvOut
    })
    frames = rendered.finalFrames.count
    framesDir = rendered.finalFrames.dir
    if (frames !== compiled.plan.durationFrames) throw new Error('E_FINAL_FRAME_COUNT')
    const log = readFileSync(rendered.first.renderLog.path, 'utf8')
    const modules = loadedModules(log)
    context.loadedModules = modules
    context.frameStage = rendered.first
    if (rendered.first.themeViolations) context.themeViolations = rendered.first.themeViolations
    context.renderMeta = rendered.first.metaEvents
    if (log.includes('__renderSdk:seed-channel'))
      context.seedReads = Array.from(log.matchAll(/__renderSdk:seed-read (\{.*?\})/g), (m) => JSON.parse(m[1]!))

    // 编译时尚无执行摘要，捕获后以真实观测完成 G4。
    const complete = await g04.run(context)
    for (let i = verdicts.length - 1; i >= 0; i--) if (verdicts[i]!.gateId === 'G4') verdicts.splice(i, 1)
    verdicts.push(...complete.map((v) => applyFailureHint(context, v)))
    if (!check) verdicts.push(...(await g14.run({ ...context, stage: 'M' })).map((v) => applyFailureHint(context, v)))
    for (const [key, config] of Object.entries(quality.colors ?? {})) {
      for (const c of compiled.plan.components) {
        const id = c.id + '@' + c.version
        for (const r of compiled.resolved.manifests.get(id)?.acceptance.colorDeviation?.sampleRegions ?? []) {
          if (key !== id + '#' + r.id) continue
          const check = projectColor(
            rendered.first.frames.dir,
            r,
            compiled.artifact.themeResolved.tokens,
            config,
            c.startFrame,
            c.endFrame
          )
          if (check.status !== 'pass')
            throw new QualityError(
              check.status === 'block' ? 10 : 12,
              'G20/' + check.status + ' ' + key + ' ' + check.detail
            )
          colors.push({ key, ...check })
        }
      }
    }
    if (format === 'mp4') {
      outFile = join(outDir, 'out.mp4')
      const encoded = await encodeFrames({
        ...(quality.audio
          ? { audio: quality.audio.src, target: { lufs: quality.audio.lufs, truePeakDbtp: quality.audio.truePeakDbtp } }
          : {}),
        framesDir,
        outFile,
        fps: compiled.plan.fps,
        encodeSpec: quality.audio
          ? { ...compiled.plan.encodeSpec, streamLayout: 'video+audio' }
          : compiled.plan.encodeSpec,
        durationFrames: frames
      })
      if (encoded.probe) context.media = { path: outFile, probe: encoded.probe, audio: encoded.audio ?? null }
      if (quality.audio) {
        audio = encoded.audio ?? null
        if (!audio || !Number.isFinite(audio.integratedLufs) || !Number.isFinite(audio.truePeakDbtp))
          throw new QualityError(12, 'needs-evidence: ' + (encoded.audioError ?? 'decoded audio'))
        if (
          Math.abs(audio.integratedLufs - quality.audio.lufs) > quality.audio.toleranceLu ||
          audio.truePeakDbtp > quality.audio.truePeakDbtp
        )
          throw new QualityError(10, 'audio outside target ' + JSON.stringify(audio))
      }
    }

    if (check) {
      const regions: RegionSpec[] = []
      for (const c of compiled.plan.components) {
        const id = c.id + '@' + c.version
        for (const r of context.manifestSet.get(id)?.acceptance.colorDeviation?.sampleRegions ?? []) {
          if (r.expect.kind !== 'effect' && r.expect.kind !== 'solid') continue
          regions.push({
            key: id + '#' + r.id,
            rect: r.rect,
            expectRgb:
              r.expect.kind === 'solid' ? tokenToRgb(compiled.artifact.themeResolved.tokens, r.expect.token) : null,
            maxDelta: compiled.plan.thresholds.colorMaxDelta!,
            startFrame: c.startFrame,
            endFrame: c.endFrame,
            frames: r.frames
          })
        }
      }
      const dir = rendered.first.frames.dir
      const stats = scanSequence(openFrameSource(dir).frames, { regions })
      context.frameStats = stats.frames
      context.regionStats = stats.regions
      const env = rendered.first.renderEnv
      context.report = validateOutput({
        frames: stats.frames,
        regions: stats.regions,
        plan: context.plan,
        manifests: context.manifestSet,
        ...(quality.colors
          ? { projectColors: { dir, tokens: compiled.artifact.themeResolved.tokens, colors: quality.colors } }
          : {}),
        ...(context.media ? { media: { ...context.media, encodeSpec: context.plan.encodeSpec } } : {}),
        toolVersions: { node: process.version, chrome: env.chromeVersion, hyperframes: env.hostFramesVersion }
      })
      for (const stage of ['M', 'P'] as const)
        verdicts.push(...(await runGates(stage, { ...context, stage, priorVerdicts: verdicts })))
    }
  }
  if (verdicts.length) writeFileSync(join(outDir, 'verdicts.json'), JSON.stringify(verdicts, null, 2) + '\n')
  const blocked = verdicts.some((v) => v.status === 'block')
  return {
    frames,
    framesDir,
    outFile,
    colors,
    audio,
    verdicts,
    exitCode: blocked ? 10 : 12,
    status: blocked ? 'blocked' : 'unverified',
    deliverable: false
  }
}
