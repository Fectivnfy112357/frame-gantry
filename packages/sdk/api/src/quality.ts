import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AssemblyCompileResult } from '@framegantry/compiler'
import { componentIntegrityGate } from '@framegantry/gates/pre/component-integrity'
import { audioQualityGate } from '@framegantry/gates/post/audio-quality'
import { fontFailure } from '@framegantry/gates/mid/render-log'
import { frameIntegrityGate } from '@framegantry/gates/mid/frame-integrity'
import { registerAllGates } from '@framegantry/gates/all'
import { makeVerdict, applyFailureHint, activeGateIds, runGates, type GateContext } from '@framegantry/gates'
import type { AudioMeasurement, GateVerdict } from '@framegantry/schema'
import { buildHyperframesArgv, loadedModules, planSegments, probePage } from '@framegantry/runtime'
import {
  regionSampleKey,
  projectColor,
  type RegionSpec,
  tokenToRgb,
  openFrameSource,
  scanSequence,
  validateOutput
} from '@framegantry/validator'
import { encodeFrames, mixFilterGraph, type MixTrackInput } from '@framegantry/postprocess'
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
  return runGates('PUB', { ...ctx, plan: { ...ctx.plan, gates: activeGateIds() }, stage: 'PUB' })
}

export async function runAssembly(
  compiled: AssemblyCompileResult,
  options: {
    workers?: number
    envDrift?: boolean
    format?: 'mp4' | 'png-sequence'
    check?: boolean
    preflight?: boolean
    segmentFrames?: number
    resume?: boolean
    totalTimeoutMs?: number
    stallGapMs?: number
    audioMix?: { main?: Omit<MixTrackInput, 'src'>; tracks?: MixTrackInput[] }
  } = {}
) {
  let frames = 0
  let outFile: string | undefined
  let framesDir: string | undefined
  const { quality, root, toolchainRoot, outDir } = compiled
  const { format = 'png-sequence', workers = 1, envDrift = false, preflight = false, check = false } = options
  let audio: AudioMeasurement | null = null
  const reusedSegments: number[] = []
  const colors: Array<{ key: string; instancePath: string } & ReturnType<typeof projectColor>> = []
  const verdicts: GateVerdict[] = []
  const blocked = () => verdicts.some((v) => v.status === 'block')
  function result() {
    return {
      frames,
      framesDir,
      reusedSegments,
      outFile,
      colors,
      audio,
      verdicts,
      exitCode: blocked() ? 10 : 12,
      status: blocked() ? 'blocked' : 'unverified',
      deliverable: false
    }
  }
  try {
    if (quality.audio && format !== 'mp4') throw new QualityError(11, 'audio requires MP4')
    if (quality.isolatePath && format !== 'png-sequence') throw new QualityError(11, 'isolation requires PNG')
    const { segmentFrames, resume, totalTimeoutMs, stallGapMs, audioMix } = options
    for (const [key, value] of Object.entries({ segmentFrames, totalTimeoutMs, stallGapMs })) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0))
        throw new QualityError(11, key + ' must be a positive integer')
    }
    if (
      resume !== undefined &&
      (typeof resume !== 'boolean' || !segmentFrames || segmentFrames >= compiled.plan.durationFrames)
    )
      throw new QualityError(11, 'resume requires multiple segments')
    const segments = segmentFrames ? planSegments(compiled.plan, undefined, { frameBudget: segmentFrames }) : undefined
    if (audioMix && !quality.audio) throw new QualityError(11, 'audioMix requires quality.audio')
    const audioTracks =
      audioMix && quality.audio ? [{ ...audioMix.main, src: quality.audio.src }, ...(audioMix.tracks ?? [])] : undefined
    if (audioTracks) {
      mixFilterGraph(audioTracks, compiled.plan.durationFrames / compiled.plan.fps)
      for (const track of audioTracks)
        if (!existsSync(track.src)) throw new QualityError(11, 'missing audio source: ' + track.src)
    }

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
    const thresholds = {
      ...compiled.plan.thresholds,
      ...(totalTimeoutMs ? { totalTimeoutMs } : {}),
      ...(stallGapMs ? { stallGapMs } : {})
    }
    context.plan = { ...context.plan, thresholds }
    context.project = { ...context.project, thresholds }
    context.toolchainRoot = existsSync(join(root, 'node_modules/.bin/hyperframes')) ? root : toolchainRoot
    if (check || preflight) {
      registerAllGates()
      verdicts.push(...(await runGates('A', context)))
    } else {
      verdicts.push(...(await componentIntegrityGate.run(context)).map((v) => applyFailureHint(context, v)))
    }
    if (check && !preflight && !blocked()) {
      verdicts.push(...(await runGates('B', { ...context, stage: 'B' })))
      if (blocked()) return result()
      const probe = await probePage({
        indexHtml: compiled.artifact.entry,
        readinessTimeoutMs: compiled.plan.thresholds.readinessTimeoutMs,
        families: compiled.fontFamilies,
        requiresThree: compiled.plan.envRequirement.requiresThree
      })
      writeFileSync(join(outDir, 'probe.json'), JSON.stringify(probe, null, 2) + '\n')
      verdicts.push(...(await runGates('C', { ...context, probe, stage: 'C', priorVerdicts: verdicts })))
    }
    if (!preflight && !blocked()) {
      const rendered = await renderArtifact(compiled.artifact, compiled.plan, {
        root: context.toolchainRoot,
        outDir,
        workers: workers,
        envDrift: envDrift,
        argv: argvOut,
        ...(segments ? { segments, resume: resume ?? false } : {}),
        ...(totalTimeoutMs ? { totalTimeoutMs } : {}),
        ...(stallGapMs ? { stallGapMs } : {})
      })
      reusedSegments.push(...rendered.segments.filter((s) => s.reused).map((s) => s.index))
      frames = rendered.finalFrames.count
      framesDir = rendered.finalFrames.dir
      if (frames !== compiled.plan.durationFrames) throw new Error('E_FINAL_FRAME_COUNT')
      const log = readFileSync(rendered.first.renderLog.path, 'utf8')
      const fontError = log.split('\n').find((line) => line.includes('__renderSdk:font-error '))
      if (fontError) context.fontError = fontError
      const modules = loadedModules(log)
      context.loadedModules = modules
      context.frameStage = rendered.first
      if (rendered.first.themeViolations) context.themeViolations = rendered.first.themeViolations
      context.renderMeta = rendered.first.metaEvents
      if (log.includes('__renderSdk:seed-channel'))
        context.seedReads = Array.from(log.matchAll(/__renderSdk:seed-read (\{.*?\})/g), (m) => JSON.parse(m[1]!))

      // 编译时尚无执行摘要，捕获后以真实观测完成 组件契约。
      const complete = await componentIntegrityGate.run(context)
      for (let i = verdicts.length - 1; i >= 0; i--) if (verdicts[i]!.gateId === 'G4') verdicts.splice(i, 1)
      verdicts.push(...complete.map((v) => applyFailureHint(context, v)))
      if (blocked()) return result()
      if (check) verdicts.push(...(await runGates('M', { ...context, stage: 'M', priorVerdicts: verdicts })))
      else
        verdicts.push(
          ...fontFailure(context),
          ...(await frameIntegrityGate.run({ ...context, stage: 'M' })).map((v) => applyFailureHint(context, v))
        )
      if (blocked()) return result()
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
            colors.push({ key, instancePath: c.instancePath, ...check })
            if (check.status !== 'pass') {
              verdicts.push(
                applyFailureHint(
                  context,
                  makeVerdict({
                    gateId: 'G20',
                    stage: 'P',
                    ruleId: 'G20/COL-PROJECT',
                    objectKind: 'component',
                    objectId: c.instancePath,
                    field: key,
                    current: check.detail,
                    status: check.status,
                    limit: JSON.stringify(config),
                    evidence: rendered.first.frames.dir,
                    remediation: 'check region colors, axis and captured frames',
                    inputTrust: ['B', 'D']
                  })
                )
              )
            }
          }
        }
      }
      if (colors.some((c) => c.status !== 'pass')) return result()
      if (format === 'mp4') {
        outFile = join(outDir, 'out.mp4')
        const encoded = await encodeFrames({
          ...(quality.audio
            ? {
                audio: quality.audio.src,
                ...(audioTracks ? { audioTracks } : {}),
                target: { lufs: quality.audio.lufs, truePeakDbtp: quality.audio.truePeakDbtp }
              }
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
          if (!check) verdicts.push(...(await audioQualityGate.run({ ...context, stage: 'P' })))
        }
      }

      if (check) {
        const regions: RegionSpec[] = []
        for (const c of compiled.plan.components) {
          const id = c.id + '@' + c.version
          for (const r of context.manifestSet.get(id)?.acceptance.colorDeviation?.sampleRegions ?? []) {
            if (r.expect.kind !== 'effect' && r.expect.kind !== 'solid') continue
            regions.push({
              key: regionSampleKey(c.instancePath, r.id),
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
        const stats = scanSequence(openFrameSource(dir).frames, {
          regions,
          ndjsonPath: join(outDir, 'validate-scan.ndjson')
        })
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
        verdicts.push(...(await runGates('P', { ...context, stage: 'P', priorVerdicts: verdicts })))
      }
    }
    return result()
  } finally {
    writeFileSync(join(outDir, 'verdicts.json'), JSON.stringify(verdicts, null, 2) + '\n')
  }
}
