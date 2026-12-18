import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import {
  supersampleEnabled,
  readVehicleCaptureClock,
  readCompiledCaptureOrigin,
  hasIssuedCaptureCredential,
  type AssemblyCompileResult,
  type VehicleCaptureClock
} from '@framegantry/compiler'
import { authoring } from '@framegantry/authoring'
import { observedFingerprint } from '@framegantry/gates/publish/delivery-evidence'
import { componentIntegrityGate } from '@framegantry/gates/pre/component-integrity'
import { audioQualityGate } from '@framegantry/gates/post/audio-quality'
import { fontFailure } from '@framegantry/gates/mid/render-log'
import { frameIntegrityGate } from '@framegantry/gates/mid/frame-integrity'
import { registerAllGates } from '@framegantry/gates/all'
import { makeVerdict, applyFailureHint, activeGateIds, runGates, type GateContext } from '@framegantry/gates'
import type { AudioMeasurement, GateVerdict, RenderFingerprint } from '@framegantry/schema'
import {
  admitCapture,
  buildHyperframesArgv,
  loadedModules,
  planSegments,
  prepareContactAudio,
  probePage
} from '@framegantry/runtime'
import {
  regionSampleKey,
  projectColorSample,
  type ProjectColorSample,
  type ProjectColorResult,
  type RegionSpec,
  tokenToRgb,
  openFrameSource,
  scanSequence,
  validateOutput
} from '@framegantry/validator'
import {
  encodeFrames,
  mustRun,
  prepareFixedAudio,
  toolVersion,
  AudioGoalRefusal,
  type MixTrackInput
} from '@framegantry/postprocess'
import { renderPreparedArtifact, readCapturedContactDigest } from './assembly-render.ts'
import { commitAssemblyFilm } from './media-publication.ts'
import { prepareDirectedAssembly } from './director.ts'
import {
  hashNarrationSource,
  hasNarrationLocks,
  planNarrationEdit,
  refuseNarration,
  rememberNarrationBaseline,
  type NarrationEdit
} from './narration-edit.ts'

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

async function freezeSoundtrack(src: string, dir: string): Promise<{ path: string; sha256: string }> {
  const original = resolve(src)
  try {
    if (!statSync(original).isFile()) throw new Error('not a regular audio file')
    const before = await hashNarrationSource(original)
    const path = join(dir, basename(original))
    copyFileSync(original, path)
    const sha256 = await hashNarrationSource(path)
    if (before !== sha256) throw new Error('source audio changed during preparation')
    const { stdout } = await mustRun(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', path],
      { timeoutMs: 15000 }
    )
    if (!/^\d+$/.test(stdout.trim()) || Number(stdout.trim()) < 1) throw new Error('no readable audio stream')
    return { path, sha256 }
  } catch (cause) {
    throw new Error('E_MEDIA_SOUNDTRACK: ' + src + ': ' + (cause instanceof Error ? cause.message : String(cause)), {
      cause
    })
  }
}

export async function auditPublication(ctx: Omit<GateContext, 'stage' | 'requiredGateIds'>) {
  registerAllGates()
  return runGates('PUB', { ...ctx, requiredGateIds: activeGateIds(), stage: 'PUB' })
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
    narrationEdit?: NarrationEdit
    vehicleClock?: VehicleCaptureClock
  } = {}
) {
  let frames = 0
  let outFile: string | undefined
  let framesDir: string | undefined
  // Resolve identity before trusting a copied wrapper or any author-lock
  // fields on it. Only the current compiler's admitted origin can plan a view.
  admitCapture(compiled.artifact, compiled.plan)
  if (!hasIssuedCaptureCredential(compiled.artifact))
    throw new Error('E_CAPTURE_CREDENTIAL_ORIGIN: use an artifact issued by the current compiler')
  compiled = readCompiledCaptureOrigin(compiled.artifact) ?? compiled
  const original = compiled
  const { quality, root, toolchainRoot, outDir } = compiled
  const {
    format = 'png-sequence',
    workers = 1,
    envDrift = false,
    preflight = false,
    check = false,
    segmentFrames,
    resume,
    totalTimeoutMs,
    stallGapMs,
    narrationEdit,
    vehicleClock,
    ...unknown
  } = options
  let audio: AudioMeasurement | null = null
  const reusedSegments: number[] = []
  const colors: Array<{ key: string; instancePath: string } & ProjectColorResult> = []
  const verdicts: GateVerdict[] = []
  let execution: GateContext | undefined
  let scratch: string | undefined
  let filmStaging: string | undefined
  let pendingFilm:
    | {
        file: string
        hasAudio: boolean
        stages?: { videoReused: boolean; soundtrackSha256: string | null; decoded: boolean; requested: boolean }
      }
    | undefined
  let soundtrackDir: string | undefined
  let frozenSoundtrack: Awaited<ReturnType<typeof freezeSoundtrack>> | undefined
  let edited: Awaited<ReturnType<typeof planNarrationEdit>> | undefined
  let finishedEdit = false
  let baselineMaster: string | undefined
  let preparedAudio: string | undefined
  let preparedEventDigest: string | undefined
  let baselineContact: readonly MixTrackInput[] = []
  let frameHashes: readonly string[] | undefined
  const blocked = () => verdicts.some((v) => v.status === 'block')
  function result() {
    return {
      frames,
      framesDir,
      reusedSegments,
      capture: execution?.capture,
      outFile,
      colors,
      audio,
      verdicts,
      credentialDigest: compiled.credentialDigest,
      exitCode: blocked() ? 10 : 12,
      status: blocked() ? 'blocked' : 'unverified',
      deliverable: false
    }
  }
  try {
    if (Object.keys(unknown).length)
      throw new QualityError(11, 'unsupported option: ' + Object.keys(unknown).join(', '))
    if (format !== 'mp4' && format !== 'png-sequence') throw new QualityError(11, 'invalid format')
    if ([check, preflight, envDrift].some((v) => typeof v !== 'boolean'))
      throw new QualityError(11, 'check, preflight and envDrift must be booleans')
    const clock = vehicleClock === undefined ? undefined : readVehicleCaptureClock(vehicleClock, compiled.plan.fps)
    if (clock) {
      if (preflight || narrationEdit !== undefined || compiled.doc.operations?.some(({ visible }) => visible.length))
        throw new QualityError(
          11,
          'vehicleClock cannot be combined with preflight, narration edits or mandatory camera observations'
        )
      if (
        !compiled.plan.components.some(
          ({ id, instancePath }) => id === 'shot.game-race' && instancePath === clock.instancePath
        )
      )
        throw new QualityError(11, 'vehicleClock requires a declared shot.game-race instance')
    }
    if (quality.audio && format !== 'mp4') throw new QualityError(11, 'audio requires MP4')
    if (quality.isolatePath && format !== 'png-sequence') throw new QualityError(11, 'isolation requires PNG')

    for (const [key, value] of Object.entries({ segmentFrames, totalTimeoutMs, stallGapMs })) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 1))
        throw new QualityError(11, key + ' must be a positive integer')
    }
    if (quality.audio && narrationEdit === undefined) {
      soundtrackDir = mkdtempSync(join(outDir, '.soundtrack-'))
      frozenSoundtrack = await freezeSoundtrack(quality.audio.src, soundtrackDir)
    }
    if (narrationEdit !== undefined) {
      if (preflight || format !== 'mp4' || resume || envDrift)
        refuseNarration('a narration edit needs actual MP4 capture without resume or environment drift')
      scratch = mkdtempSync(join(outDir, '.narration-'))
      const prepared = await planNarrationEdit(
        compiled,
        narrationEdit,
        scratch,
        totalTimeoutMs ?? compiled.plan.thresholds.readinessTimeoutMs
      )
      edited = prepared
      const failures: Array<{ frame: number; problem: string }> = []
      let adopted: AssemblyCompileResult | undefined
      for (const candidate of prepared.candidates) {
        try {
          adopted = await prepareDirectedAssembly(compiled, {
            doc: candidate.doc,
            seams: prepared.seams,
            outputDir: join(scratch, 'camera-' + failures.length),
            carryFraming: prepared.carryFraming
          })
          writeFileSync(
            join(scratch, 'narration-selection.json'),
            JSON.stringify(
              {
                frame: candidate.frame,
                replaced: candidate.replaced ?? null,
                score: candidate.score,
                failures
              },
              null,
              2
            ) + '\n'
          )
          break
        } catch (error) {
          failures.push({ frame: candidate.frame, problem: error instanceof Error ? error.message : String(error) })
        }
      }
      if (!adopted) refuseNarration('no observed feasible camera sequence: ' + JSON.stringify(failures))
      compiled = adopted
    } else if (!preflight) {
      compiled = await prepareDirectedAssembly(compiled)
    }
    const captureOut = scratch ?? outDir
    const segments = segmentFrames ? planSegments(compiled.plan, undefined, { frameBudget: segmentFrames }) : undefined
    if (resume !== undefined && (typeof resume !== 'boolean' || !segments || segments.length < 2))
      throw new QualityError(11, 'resume requires multiple segments')
    const argvOut = buildHyperframesArgv({
      compositionFile: compiled.artifact.entry,
      outDir: join(captureOut, 'frames'),
      fps: compiled.plan.fps,
      compositionWidth: compiled.plan.compositionWidth,
      compositionHeight: compiled.plan.compositionHeight,
      workers: workers,
      envDrift: envDrift
    })
    const context = assemblyContext(compiled, argvOut, envDrift)
    execution = context
    const thresholds = {
      ...compiled.plan.thresholds,
      ...(totalTimeoutMs ? { totalTimeoutMs } : {}),
      ...(stallGapMs ? { stallGapMs } : {})
    }
    context.plan = { ...context.plan, thresholds }
    context.project = {
      ...context.project,
      thresholds,
      ...(edited?.declaredSilence
        ? {
            audio: [
              {
                id: 'replacement-soundtrack',
                src: edited.audio,
                startSeconds: 0,
                durationSeconds: compiled.plan.durationFrames / compiled.plan.fps,
                silentSegments: [edited.declaredSilence]
              }
            ]
          }
        : {})
    }
    context.toolchainRoot = existsSync(join(root, 'node_modules/.bin/hyperframes')) ? root : toolchainRoot
    if (check || preflight) {
      registerAllGates()
      verdicts.push(...(await runGates('A', context)))
    } else {
      verdicts.push(...(await componentIntegrityGate.run(context)).map((v) => applyFailureHint(context, v)))
    }
    if (check && !preflight && !blocked()) {
      verdicts.push(...(await runGates('B', { ...context, stage: 'B' })))
      if (blocked()) {
        if (edited) refuseNarration('edited film did not satisfy capture and audio gates')
        return result()
      }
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
      const soundtrack = edited?.audio ?? frozenSoundtrack?.path
      const events =
        format === 'mp4' && (quality.audio || compiled.plan.assets.some(({ kind }) => kind === 'audio'))
          ? await prepareContactAudio(compiled.artifact, compiled.plan)
          : undefined
      if (events) preparedEventDigest = events.digest
      if (quality.audio && soundtrack && events) {
        try {
          const { prepared, ...analysis } = await prepareFixedAudio(
            [{ src: soundtrack }, ...events.tracks],
            { frames: compiled.plan.durationFrames, fps: compiled.plan.fps },
            quality.audio,
            mkdtempSync(join(scratch ?? soundtrackDir!, '.audio-goal-'))
          )
          preparedAudio = prepared
          writeFileSync(
            join(outDir, 'audio-preanalysis.json'),
            JSON.stringify(
              { stage: 'before-capture', eventCount: events.tracks.length, eventsDigest: events.digest, ...analysis },
              null,
              2
            ) + '\n'
          )
        } catch (error) {
          if (!(error instanceof AudioGoalRefusal)) throw error
          if (edited) refuseNarration(error.message)
          verdicts.push(
            makeVerdict({
              gateId: 'G21',
              stage: 'C',
              ruleId: 'G21/AUD-PREANALYSIS-UNREACHABLE',
              status: 'block',
              objectKind: 'media',
              objectId: compiled.plan.compositionId,
              field: 'quality.audio',
              current: error.message,
              limit: JSON.stringify({
                lufs: quality.audio.lufs,
                toleranceLu: quality.audio.toleranceLu,
                truePeakDbtp: quality.audio.truePeakDbtp
              }),
              remediation: 'adjust the sound source or its explicit audio targets; no dynamics processing was applied',
              inputTrust: ['X'],
              semantic: 'F2'
            })
          )
          return result()
        }
      }
      const rendered = await renderPreparedArtifact(compiled.artifact, compiled.plan, {
        root: context.toolchainRoot,
        outDir: captureOut,
        workers: workers,
        envDrift: envDrift,
        argv: argvOut,
        ...(segments ? { segments, resume: resume ?? false } : {}),
        ...(clock ? { vehicleClock: clock } : {}),
        totalTimeoutMs,
        stallGapMs
      })
      if (preparedEventDigest !== undefined && readCapturedContactDigest(rendered) !== preparedEventDigest)
        throw new Error(
          'E_DOMAIN_CONTACT_AUDIO: production capture disagrees with the identities of prepared mix events'
        )
      reusedSegments.push(...rendered.segments.filter((s) => s.reused).map((s) => s.index))
      frames = rendered.finalFrames.count
      framesDir = rendered.finalFrames.dir
      frameHashes = rendered.finalFrames.frameFileSha256
      if (edited) {
        if (!frameHashes) refuseNarration('capture has no verified frame hash inventory')
        edited.verifyFrameHashes(frameHashes)
      }
      if (frames !== compiled.plan.durationFrames) throw new Error('E_FINAL_FRAME_COUNT')
      const log = rendered.first.renderLog.text!
      const fontError = log.split('\n').find((line) => line.includes('__renderSdk:font-error '))
      if (fontError) context.fontError = fontError
      const modules = loadedModules(log)
      context.loadedModules = modules
      context.frameStage = rendered.first
      const { renderEnv, exitCode, signal, killed, authoringDegraded } = rendered.first
      context.capture = {
        renderEnv,
        exitCode,
        signal,
        killed,
        authoringDegraded,
        frameCount: rendered.first.frames.count,
        variantSelections: compiled.variantSelections
      }
      if (rendered.first.themeViolations) context.themeViolations = rendered.first.themeViolations
      context.renderMeta = rendered.first.metaEvents
      if (log.includes('__renderSdk:seed-channel'))
        context.seedReads = Array.from(log.matchAll(/__renderSdk:seed-read (\{.*?\})/g), (m) => JSON.parse(m[1]!))

      // 编译时尚无执行摘要，捕获后以真实观测完成 组件契约。
      const complete = await componentIntegrityGate.run(context)
      for (let i = verdicts.length - 1; i >= 0; i--) if (verdicts[i]!.gateId === 'G4') verdicts.splice(i, 1)
      verdicts.push(...complete.map((v) => applyFailureHint(context, v)))
      if (blocked()) {
        if (edited) refuseNarration('edited film did not satisfy capture and audio gates')
        return result()
      }
      if (check) verdicts.push(...(await runGates('M', { ...context, stage: 'M', priorVerdicts: verdicts })))
      else
        verdicts.push(
          ...fontFailure(context),
          ...(await frameIntegrityGate.run({ ...context, stage: 'M' })).map((v) => applyFailureHint(context, v))
        )
      if (blocked()) {
        if (edited) refuseNarration('edited film did not satisfy capture and audio gates')
        return result()
      }
      let stats: ReturnType<typeof scanSequence> | undefined
      const projectColors = new Map<string, ProjectColorResult>()
      if (check || quality.colors) {
        const entries = []
        const projectSamples = new Map<string, ProjectColorSample>()
        context.projectSamples = projectSamples
        const regions: RegionSpec[] = []
        for (const c of compiled.plan.components) {
          const id = c.id + '@' + c.version
          for (const r of context.manifestSet.get(id)?.acceptance.colorDeviation?.sampleRegions ?? []) {
            const key = id + '#' + r.id
            const config = quality.colors?.[key]
            if (config) {
              const sample = projectColorSample(
                r,
                compiled.artifact.themeResolved.tokens,
                config,
                c.startFrame,
                c.endFrame
              )
              const sampleKey = regionSampleKey(c.instancePath, r.id)
              projectSamples.set(sampleKey, sample)
              entries.push({ sampleKey, key, instancePath: c.instancePath, config, sample })
              continue
            }
            if (!check) continue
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
        stats = scanSequence(openFrameSource(dir).consume(), {
          projectSamples: [...projectSamples.values()],
          colorsOnly: !check,
          regions,
          ndjsonPath: check ? join(outDir, 'validate-scan.ndjson') : undefined
        })
        context.frameStats = stats.frames
        context.regionStats = stats.regions

        for (const { sampleKey, key, instancePath, config, sample } of entries) {
          const measurement = sample.result()
          projectColors.set(sampleKey, measurement)
          colors.push({ key, instancePath, ...measurement })
          if (!check && measurement.status !== 'pass') {
            verdicts.push(
              applyFailureHint(
                context,
                makeVerdict({
                  gateId: 'G20',
                  stage: 'P',
                  ruleId: 'G20/COL-PROJECT',
                  objectKind: 'component',
                  objectId: instancePath,
                  field: key,
                  current: measurement.detail,
                  status: measurement.status,
                  limit: JSON.stringify(config),
                  evidence: dir,
                  remediation: 'check region colors, axis and captured frames',
                  inputTrust: ['B', 'D']
                })
              )
            )
          }
        }
      }
      if (format === 'mp4' && colors.every((c) => c.status === 'pass')) {
        if (!edited) filmStaging = mkdtempSync(join(outDir, '.delivery-'))
        const targetFile = join(filmStaging ?? captureOut, 'out.mp4')
        const soundtrack = edited?.audio ?? frozenSoundtrack?.path
        if (!edited && !clock && quality.audio && !envDrift && hasNarrationLocks(original))
          baselineMaster = frozenSoundtrack?.sha256
        const contactTracks = rendered.contactAudio
        if (baselineMaster) baselineContact = contactTracks ?? []
        if (contactTracks?.length) {
          context.plan = { ...context.plan, encodeSpec: { ...context.plan.encodeSpec, streamLayout: 'video+audio' } }
        }
        const encoded = await encodeFrames({
          ...(preparedAudio ? { audio: preparedAudio } : contactTracks?.length ? { audioTracks: contactTracks } : {}),
          framesDir,
          outFile: targetFile,
          fps: compiled.plan.fps,
          encodeSpec: context.plan.encodeSpec,
          durationFrames: frames,
          ...(resume && !edited ? { videoCacheDir: join(outDir, '.video-stage') } : {})
        })
        if (!edited) {
          pendingFilm = {
            file: targetFile,
            hasAudio: encoded.probe?.streams.some((stream) => stream.codecType === 'audio') ?? false,
            ...(encoded.videoReused === undefined
              ? {}
              : {
                  stages: {
                    videoReused: encoded.videoReused,
                    soundtrackSha256: frozenSoundtrack?.sha256 ?? null,
                    decoded: encoded.audio?.source === 'decoded-final',
                    requested: Boolean(soundtrack || contactTracks?.length)
                  }
                })
          }
        }
        if (check) {
          const [ffmpegVersion, ffprobeVersion] = await Promise.all([toolVersion('ffmpeg'), toolVersion('ffprobe')])
          if (ffmpegVersion) renderEnv.ffmpegVersion = ffmpegVersion
          if (ffprobeVersion) renderEnv.ffprobeVersion = ffprobeVersion
        }
        if (
          edited &&
          (!encoded.probe?.streams.some((stream) => stream.codecType === 'audio') ||
            encoded.audio?.source !== 'decoded-final')
        )
          refuseNarration('edited film did not produce a verified decoded audio track')
        if (encoded.probe) context.media = { path: targetFile, probe: encoded.probe, audio: encoded.audio ?? null }
        if (quality.audio || contactTracks?.length) {
          audio = encoded.audio ?? null
          if (!check && quality.audio) verdicts.push(...(await audioQualityGate.run({ ...context, stage: 'P' })))
          if (!edited && quality.audio && audio?.source !== 'decoded-final') {
            verdicts.push(
              makeVerdict({
                gateId: 'G21',
                stage: 'P',
                ruleId: 'G21/AUD-DECODE-REQUIRED',
                status: 'block',
                objectKind: 'media',
                objectId: compiled.plan.compositionId,
                field: 'audio.source',
                current: encoded.audioError ?? 'no measured decoded soundtrack',
                limit: 'decoded-final',
                evidence: targetFile,
                remediation: 'verify that the staged film can be decoded and measured',
                inputTrust: ['X'],
                semantic: 'F2'
              })
            )
          }
        }
      }

      if (check) {
        const env = rendered.first.renderEnv
        context.report = validateOutput({
          frames: stats!.frames,
          regions: stats!.regions,
          plan: context.plan,
          manifests: context.manifestSet,
          projectColors,
          ...(context.media ? { media: { ...context.media, encodeSpec: context.plan.encodeSpec } } : {}),
          toolVersions: { node: process.version, chrome: env.chromeVersion, hyperframes: env.hostFramesVersion }
        })
        verdicts.push(...(await runGates('P', { ...context, stage: 'P', priorVerdicts: verdicts })))
      }
    }
    if (edited) {
      const stagedFilm = context.media?.path
      if (blocked() || !stagedFilm)
        refuseNarration(
          'edited film did not satisfy capture and audio gates: ' +
            verdicts
              .filter((v) => v.status === 'block')
              .map((v) => v.ruleId + ' ' + v.current)
              .join('; ')
        )
      const receipt = {
        status: 'verified',
        before: edited.priorCredential,
        after: compiled.credentialDigest,
        range: edited.range,
        seams: edited.seams,
        cues: edited.cues,
        ...(edited.declaredSilence ? { declaredSilence: edited.declaredSilence } : {}),
        audioSource: 'decoded-final',
        streams: await edited.attestFilm(stagedFilm)
      }
      writeFileSync(join(captureOut, 'narration-edit.json'), JSON.stringify(receipt, null, 2) + '\n')
      outFile = (await commitAssemblyFilm(outDir, stagedFilm, { frames, fps: compiled.plan.fps, audio: true })).file
      if (context.media) context.media.path = outFile
      finishedEdit = true
    } else if (pendingFilm && !blocked()) {
      const committed = await commitAssemblyFilm(outDir, pendingFilm.file, {
        frames,
        fps: compiled.plan.fps,
        audio: pendingFilm.hasAudio
      })
      outFile = committed.file
      if (execution?.media) execution.media.path = outFile
      const stages = pendingFilm.stages
      if (stages) {
        const diagnostic = join(filmStaging!, 'stages.json')
        try {
          writeFileSync(
            diagnostic,
            JSON.stringify(
              {
                movieSha256: committed.sha256,
                capture: { credential: compiled.credentialDigest, reusedSegments },
                video: { reused: stages.videoReused },
                audio: { decoded: stages.decoded, requested: stages.requested, masterSha256: stages.soundtrackSha256 }
              },
              null,
              2
            ) + '\n'
          )
          renameSync(diagnostic, join(outDir, 'delivery-stages.json'))
        } catch (error) {
          process.emitWarning('Could not write optional delivery-stage diagnostics: ' + String(error), {
            code: 'FG_DELIVERY_DIAGNOSTIC'
          })
        }
      }
    }
    const response = result()
    if (
      !edited &&
      outFile &&
      !blocked() &&
      frameHashes &&
      baselineMaster &&
      quality.audio &&
      audio?.source === 'decoded-final' &&
      (await hashNarrationSource(quality.audio.src).catch(() => undefined)) === baselineMaster
    )
      if (framesDir)
        try {
          await rememberNarrationBaseline(
            original,
            compiled,
            baselineMaster,
            frameHashes,
            framesDir,
            outFile,
            baselineContact
          )
        } catch (error) {
          writeFileSync(
            join(outDir, 'narration-baseline-unavailable.json'),
            JSON.stringify({
              status: 'unavailable',
              detail: error instanceof Error ? error.message : String(error)
            }) + '\n'
          )
        }
    return response
  } catch (error) {
    if (narrationEdit !== undefined) {
      const detail = error instanceof Error ? error.message : String(error)
      writeFileSync(join(outDir, 'narration-edit-refusal.json'), JSON.stringify({ status: 'blocked', detail }) + '\n')
      if (!detail.startsWith('E_NARRATION_EDIT:')) refuseNarration(detail)
    }
    throw error
  } finally {
    if (filmStaging) rmSync(filmStaging, { recursive: true, force: true })
    if (soundtrackDir) rmSync(soundtrackDir, { recursive: true, force: true })
    if (scratch && !finishedEdit) rmSync(scratch, { recursive: true, force: true })
    // 开发入口只记已发生的运行；捕获失败也要覆盖同一目录里上一次的证据。
    const fingerprint: Partial<RenderFingerprint> = {
      ...(execution ? observedFingerprint(execution) : {}),
      entry: preflight ? 'preflight' : 'render',
      status: 'unverified',
      ...(compiled.fontDigest ? { fontDigest: compiled.fontDigest } : {}),
      gatesExecuted: [...new Set(verdicts.map((v) => v.gateId))],
      forcedGates: [],
      waivers: [],
      envDriftAllowed: envDrift,
      supersample: supersampleEnabled(compiled.plan.components.map((c) => c.modality)),
      authoringVersion: authoring.meta.solverVersion,
      segmentParallelism: 1,
      ...(compiled.plan.reproStrategy === 'none' ? { baselineId: null, baselineSource: null } : {})
    }
    writeFileSync(join(outDir, 'fingerprint.json'), JSON.stringify(fingerprint, null, 2) + '\n')
    writeFileSync(join(outDir, 'verdicts.json'), JSON.stringify(verdicts, null, 2) + '\n')
  }
}
