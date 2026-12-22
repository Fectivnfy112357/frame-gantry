import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  prepareWorldTimeline,
  readWorldManifest,
  readWorldSources,
  type WorldManifest,
  type WorldObservation
} from '@framegantry/compiler'
import { identifyFile, selectAudioWindow } from '@framegantry/postprocess'
import {
  digestOf,
  fingerprintPlanDigest,
  sha256Hex,
  OUTPUT_SAMPLE_RATE,
  type BuildArtifact,
  type RenderPlan,
  type FrameSet
} from '@framegantry/schema'
import { admitCapture } from './credential.ts'
import { validArchive, type CaptureArchive } from './capture-archive.ts'
import { readContactCaptureBatch } from './contact-audio.ts'
import type { FrameStageResult } from './index.ts'
import { selectSequence, type SequenceSelection } from './sequence.ts'
import type { SegmentRenderOutput } from './render-segments.ts'

function requireMatch(actual: unknown, expected: unknown, field: string) {
  if (digestOf(actual) !== digestOf(expected)) throw Error('E_WORLD_CAPTURE: ' + field)
}

export function readSubmission(commit: CaptureArchive['commits'][number]) {
  const bytes = readFileSync(commit.file.path)
  if (sha256Hex(bytes) !== commit.file.sha256) throw Error('E_WORLD_CAPTURE: damaged ' + commit.file.path)
  const result = JSON.parse(bytes.toString('utf8'))
  if (result.frame !== commit.frame || result.seconds !== commit.seconds)
    throw Error('E_WORLD_CAPTURE: invalid time ' + commit.file.path)
  return result.observation as WorldObservation | null
}

/** 解析运动的恢复依据。按粒子索引随机访问，不存在可伪造的累加 RNG 游标。
 * 交付前缀按绝对输出窗统计，不能用最后一张图的事件代替跨帧穿越。
 */
export function worldCursor(archive: CaptureArchive) {
  const manifest = readSubmission(archive.commits[0]!)?.manifest
  if (!manifest) return null
  const next = archive.binding.end
  const last = readSubmission(archive.commits.at(-1)!)!
  return {
    next,
    method: 'analytic/1',
    inputs: digestOf([manifest.world, manifest.records.map((r) => [r.input, r.versions])]),
    state: digestOf(last.states),
    outputs: manifest.cues.flatMap((cue, index) => (cue.outputSeconds < next / archive.fps ? [index] : [])),
    active: last.states.map((state) => {
      const { input, events } = manifest.records.find((r) => r.object === state.object)!
      const prefix = events.filter((e) => e.seconds <= state.sourceSeconds)
      const open = new Map<string, number>()
      for (const e of prefix) {
        if (e.kind === 'enter') open.set(e.surfaceId, e.crossingIndex)
        else if (e.kind === 'exit') open.delete(e.surfaceId)
      }
      return {
        object: state.object,
        playbackId: state.playbackId,
        step: state.step,
        offsetSeconds: state.offsetSeconds,
        random: input.spray
          ? {
              seed: input.seed,
              partId: input.partId,
              indices: state.particles.map((p) => [p.surfaceId, p.crossingIndex, p.index])
            }
          : null,
        events: { count: prefix.length, digest: digestOf(prefix), open: [...open] }
      }
    })
  }
}

// 只承认已签发选项下与准备、逐样本求值相符的现场读取。复算结果不能补齐漏掉的提交或事件。
export function validateWorldPass(artifact: BuildArtifact, plan: RenderPlan, archive: CaptureArchive) {
  const declaration = readWorldManifest(artifact)
  let timeline: ReturnType<typeof prepareWorldTimeline> | undefined
  for (const commit of archive.commits) {
    const { frame, file } = commit
    const observation = readSubmission(commit)
    if (!declaration && observation === null) continue
    if (!declaration || !observation || !Array.isArray(observation.reads))
      throw Error('E_WORLD_CAPTURE: observation ' + file.path)
    if (!timeline) {
      if (!observation.manifest) throw Error('E_WORLD_CAPTURE: missing first manifest ' + file.path)
      timeline = prepareWorldTimeline(
        declaration,
        observation.manifest.records.map((r) => r.input),
        plan.fps,
        plan.seed
      )
    }
    if (observation.manifest) requireMatch(observation.manifest, timeline.manifest, 'manifest ' + file.path)
    requireMatch(observation.states, timeline.statesAt(frame), 'states ' + file.path)
    const supported = new Set<number>()
    for (const read of observation.reads) {
      const { instancePath, key, indices } = read
      const source = declaration.sources.find((s) =>
        s.readers.some((r) => r.key === key && r.instancePath === instancePath)
      )
      const target = source?.readers.find((r) => r.key === key && r.instancePath === instancePath)
      const active = plan.components.some(
        (c) => c.instancePath === instancePath && frame >= c.startFrame && frame < c.endFrame
      )
      if (!source || !target || !active) throw Error('E_WORLD_CAPTURE: unbound reader ' + instancePath + '/' + key)
      requireMatch(
        indices,
        observation.states.flatMap((s, i) =>
          s.object === source.object && (!target.playbackId || s.playbackId === target.playbackId) ? [i] : []
        ),
        'indices ' + file.path
      )
      for (const ray of read.rays ?? []) {
        if (
          indices.length !== 1 ||
          ray.reader !== key ||
          ray.operation !== 'ray' ||
          (ray.complete && !Array.isArray(ray.hits))
        )
          throw Error('E_WORLD_CAPTURE: ray ' + file.path)
        if (ray.support) {
          if (!ray.complete || source.producer.instancePath !== instancePath || supported.has(indices[0]!))
            throw Error('E_WORLD_CAPTURE: duplicate or unowned support ' + file.path)
          supported.add(indices[0]!)
        }
      }
    }
  }
  if (declaration && !timeline) throw Error('E_WORLD_CAPTURE: missing world')
  return timeline?.manifest
}

function selectSounds(
  artifact: BuildArtifact,
  plan: RenderPlan,
  manifest: WorldManifest | undefined,
  archives: CaptureArchive[],
  start: number,
  end: number
) {
  const legacy = readContactCaptureBatch(
    archives.map((a) => readFileSync(a.trace.path, 'utf8')),
    plan,
    artifact
  )
  const cues = (manifest?.cues ?? []).map((cue) => {
    const component = plan.components.find((c) => c.instancePath === cue.instancePath)
    const asset = plan.assets.find(
      (a) => a.kind === 'audio' && a.logicalPath === cue.asset && a.componentId === component?.id
    )
    const src = artifact.assetFiles.find((f) => f.sha256 === asset?.sha256)?.diskPath
    if (
      !asset ||
      !src ||
      sha256Hex(readFileSync(src)) !== asset.sha256 ||
      cue.outputSeconds < 0 ||
      cue.outputSeconds >= plan.durationFrames / plan.fps
    )
      throw Error('E_WORLD_CAPTURE: invalid sound ' + cue.track)
    return { ...cue, src, sha256: asset.sha256, absoluteSample: Math.round(cue.outputSeconds * OUTPUT_SAMPLE_RATE) }
  })
  const tracks = [
    ...legacy.tracks,
    ...cues.map((c) => ({
      src: c.src,
      gain: c.gain,
      startSeconds: c.outputSeconds,
      durationSeconds: plan.durationFrames / plan.fps - c.outputSeconds
    }))
  ]
  const { tracks: audioTracks, ...window } = selectAudioWindow(tracks, plan.fps, start, end)
  const files = new Map(artifact.assetFiles.map((f) => [f.diskPath, f.sha256]))
  const sources = audioTracks.map((track) => {
    const actual = identifyFile(track.src)
    if (actual.sha256 !== files.get(track.src)) throw Error('E_WORLD_CAPTURE: audio source changed ' + track.src)
    return actual
  })
  return {
    legacy: legacy.digest,
    window,
    sources,
    audioTracks,
    cues: cues.map((cue) => ({
      ...cue,
      localSample:
        cue.absoluteSample >= window.from && cue.absoluteSample < window.to ? cue.absoluteSample - window.from : null,
      decoded: 'unknown' as const
    }))
  }
}

function archiveFrames(frames: FrameSet, start: number) {
  return frames.frameFileSha256!.map((sha256, i) => ({
    frame: start + i,
    sha256,
    path: join(frames.dir, 'frame_' + String(i + 1).padStart(6, '0') + '.png')
  }))
}

function createRun(artifact: BuildArtifact, plan: RenderPlan, stage: FrameStageResult, revision?: string) {
  const credential = admitCapture(artifact, plan)
  const archives = stage.archives!
  const start = archives[0]!.binding.start
  let end = start
  let manifest: WorldManifest | undefined
  for (const archive of archives) {
    if (archive.binding.start !== end || !validArchive(archive, artifact.hostHtmlDigest, archive.job))
      throw Error('E_WORLD_CAPTURE: coverage ' + archive.dir)
    end = archive.binding.end
    const current = validateWorldPass(artifact, plan, archive)
    if (manifest) requireMatch(current, manifest, 'different segments')
    manifest = current
  }
  if (end - start !== stage.frames.count || stage.frames.frameFileSha256?.length !== stage.frames.count)
    throw Error('E_WORLD_CAPTURE: frame count')
  const frames = archives.flatMap((a) =>
    archiveFrames({ ...stage.frames, dir: a.framesDir, frameFileSha256: a.frameHashes }, a.binding.start)
  )
  requireMatch(
    stage.frames.frameFileSha256,
    frames.map((f) => f.sha256),
    'assembled frame order'
  )
  const audio = selectSounds(artifact, plan, manifest, archives, start, end)
  const identity = {
    world: manifest ? digestOf(manifest.world) : null,
    inputs: manifest ? digestOf(manifest.records.map(({ input, versions }) => ({ input, versions }))) : null,
    credential: credential.digest,
    source: artifact.hostHtmlDigest,
    assembly: credential.sealed.assemblyDigest,
    plan: fingerprintPlanDigest(plan),
    theme: digestOf(artifact.themeResolved),
    assets: digestOf(plan.assets),
    registry: digestOf(plan.components.map((c) => [c.instancePath, c.manifestDigest])),
    modules: digestOf(plan.components.map((c) => [c.instancePath, c.moduleDigest])),
    audio: digestOf({ legacy: audio.legacy, cues: manifest?.cues ?? [], window: audio.window }),
    environment: digestOf(stage.renderEnv)
  }
  const buildDigest = digestOf({
    assembly: identity.assembly,
    plan: identity.plan,
    theme: identity.theme,
    modules: identity.modules,
    registry: identity.registry,
    assets: identity.assets,
    world: identity.world,
    source: identity.source
  })
  return {
    version: 2,
    revision: revision ?? buildDigest,
    buildDigest,
    nonce: randomUUID(),
    identity,
    fps: plan.fps,
    viewport: { x: 0, y: 0, w: plan.compositionWidth, h: plan.compositionHeight },
    seed: plan.seed,
    durationFrames: plan.durationFrames,
    start,
    end,
    components: plan.components,
    provenance: readWorldSources(artifact),
    assets: plan.assets,
    environment: stage.renderEnv,
    archives,
    cursors: archives.map(worldCursor),
    frames,
    audio,
    manifest
  }
}

export type CaptureRun = ReturnType<typeof createRun> & { selection: SequenceSelection }
export function publishRun(
  outDir: string,
  artifact: BuildArtifact,
  plan: RenderPlan,
  render: SegmentRenderOutput,
  revision?: string
) {
  const run = createRun(artifact, plan, render.first, revision)
  // 每次运行都有自己的原帧。即使后续捕获覆盖标准目录，历史运行仍可只读核对。
  const dir = join(outDir, 'runs')
  mkdirSync(dir, { recursive: true })
  const owned = join(dir, run.nonce)
  mkdirSync(owned)
  const selection = selectSequence(artifact, render, owned, plan.fps)
  const json = JSON.stringify({ ...run, selection })
  const runId = sha256Hex(json)
  const temp = join(owned, 'pending.json')
  writeFileSync(temp, json, { flag: 'wx' })
  renameSync(temp, join(dir, runId + '.json'))
  return { runId, audioTracks: run.audio.audioTracks, selection }
}

export function loadRun(outDir: string, runId: string) {
  if (!/^[a-f0-9]{64}$/.test(runId)) throw Error('E_WORLD_QUERY: invalid runId')
  const file = join(outDir, 'runs', runId + '.json')
  const text = readFileSync(file, 'utf8')
  if (sha256Hex(text) !== runId) throw Error('E_WORLD_QUERY: damaged index ' + file)
  const run: CaptureRun = JSON.parse(text)
  if (run.version !== 1 && run.version !== 2) throw Error('E_WORLD_QUERY: unsupported version ' + file)
  if (!run.archives?.length || (run.version === 2 && !run.selection?.archives))
    throw Error('E_WORLD_QUERY: incomplete index ' + file)
  for (const archive of [...run.archives, ...(run.selection?.archives ?? [])]) {
    if (!validArchive(archive, run.identity.source, archive.job, run.version === 1))
      throw Error('E_WORLD_QUERY: damaged archive ' + archive.dir)
  }
  return run
}
