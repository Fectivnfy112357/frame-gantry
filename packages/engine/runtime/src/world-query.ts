import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { digestOf, sha256Hex, OUTPUT_SAMPLE_RATE } from '@framegantry/schema'
import { preparePlayback } from '@framegantry/det'
import { frameBoundary, mediaRate } from '@framegantry/postprocess'
import type { WorldState, WorldRead } from '@framegantry/compiler'
import { loadRun, readSubmission, type CaptureRun } from './world-run.ts'
import { readArray, type ArrayRef } from './surface-data.ts'
import type { Vec3 } from '@framegantry/schema'
import type { ArchivedSurface } from '@framegantry/scene3d/internal/archived-ray'

export interface WorldQuery {
  runId: string
  revision?: string
  object?: string
  playbackId?: string
  clip?: string
  instancePath?: string
  view?: string
  frame?: number
  sampleIndex?: number | 'display'
  sourceSeconds?: number
  sourceRange?: readonly [number, number]
  rayKey?: string
  region?: { x: number; y: number; w: number; h: number }
}

type StoredSurface = Omit<ArchivedSurface, 'position' | 'normal' | 'index'> & {
  position: ArrayRef
  normal: ArrayRef
  index: ArrayRef | null
}
type CapturedRay<T = NonNullable<WorldRead['rays']>[number]> = T extends unknown
  ? Omit<T, 'surfaces'> & { surfaces?: StoredSurface[] }
  : never

/** 显式按一条已记录的请求复算。原始查询与新射线分开返回，不推进任何工程时钟。 */
export async function queryArchivedRay(
  outDir: string,
  options: WorldQuery & {
    rayKey: string
    request: { origin: Vec3; direction: Vec3; maxDistance: number; surfaceId?: string }
  }
) {
  const { request, ...where } = options
  if (
    !where.rayKey ||
    !request ||
    Object.keys(request).some((key) => !['origin', 'direction', 'maxDistance', 'surfaceId'].includes(key))
  )
    throw Error('E_WORLD_QUERY: expected rayKey and request')
  const result = queryWorld(outDir, where)
  const ray = result.rays[0]
  if (!ray?.complete || !ray.surfaces?.length) throw Error('E_WORLD_QUERY: surface snapshot not recorded')
  const surfaces = ray.surfaces
  const path = result.samples.find((s) => s.frame === ray.frame)!.evidence.file.path
  if (
    digestOf(surfaces.map(({ surfaceId, revision, worldMatrix }) => ({ surfaceId, revision, worldMatrix }))) !==
    digestOf(ray.targets)
  )
    throw Error('E_WORLD_QUERY: stale ray targets')
  const arrays = (ref: ArrayRef) => Uint8Array.from(readArray(path, ref)).buffer
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw Error('E_WORLD_QUERY: unsupported byte order')
  const restored = surfaces.map((s) => ({
    ...s,
    position: new Float32Array(arrays(s.position)),
    normal: new Float32Array(arrays(s.normal)),
    index: s.index === null ? null : new Uint32Array(arrays(s.index))
  }))
  const { queryArchivedSurface } = await import('@framegantry/scene3d/internal/archived-ray')
  if (digestOf(queryArchivedSurface(restored, ray)) !== digestOf(ray.hits))
    throw Error('E_WORLD_QUERY: recorded ray does not match snapshot')
  const hits = queryArchivedSurface(restored, request)
  return {
    stage: 'recomputed' as const,
    rayKey: where.rayKey,
    frame: ray.frame,
    sampleFrame: ray.sampleFrame,
    request,
    hits
  }
}

function project(state: WorldState, view: NonNullable<WorldRead['view']>, rect: CaptureRun['viewport']) {
  const m = view.viewProjection
  const [x, y, z] = state.position
  const clip = [0, 1, 2, 3].map((i) => m[i]! * x + m[i + 4]! * y + m[i + 8]! * z + m[i + 12]!)
  const w = clip[3]!
  const inside = w > 0 && clip.slice(0, 3).every((n) => Math.abs(n) <= w)
  const pixel = w > 0 ? [((1 + clip[0]! / w) * view.width) / 2, ((1 - clip[1]! / w) * view.height) / 2] : null
  const design = view.layout ?? { designWidth: rect?.w, designHeight: rect?.h, origin: 'top-left' }
  const center = design.origin === 'center'
  // 与宿主 transform-origin 和设计空间缩放一致。缺少尺寸依据时只给局部点。
  const offset = (size: number, actual: number) => (center ? (size - actual) / 2 : 0)
  const compositionPixel =
    pixel && rect && design.designWidth === view.width && design.designHeight === view.height
      ? [
          rect.x + offset(view.width, rect.w) + (pixel[0]! * rect.w) / view.width,
          rect.y + offset(view.height, rect.h) + (pixel[1]! * rect.h) / view.height
        ]
      : null
  return {
    object: state.object,
    playbackId: state.playbackId,
    clip,
    inside,
    pixel,
    compositionPixel,
    occlusion: 'unknown',
    contribution: 'unknown'
  }
}

function sampleFrames(run: CaptureRun, query: WorldQuery, matches: (s: WorldState) => boolean) {
  const { frame, object, instancePath, playbackId, clip, view, runId, sourceRange, sourceSeconds } = query
  const rate = mediaRate(run.fps)
  const entries = run.frames.filter((f) => frame === undefined || f.frame === frame)
  if (!entries.length) throw Error('E_WORLD_QUERY: frame outside [' + run.start + ',' + run.end + ')')
  const byFrame = new Map(
    run.archives.flatMap((a) => a.commits.map((c) => [c.frame, { request: c, archive: a }] as const))
  )
  const selection = run.selection?.kind === 'exposure' ? run.selection : null
  const byOutput = new Map(selection?.plans.map((p) => [p.frame, p]))
  return entries.map((reference) => {
    const { frame: f } = reference
    const { sampleIndex } = query
    const plan = byOutput.get(f)
    let { request, archive } = byFrame.get(f)!
    let image = reference
    let weight: number | null = null
    if (sampleIndex !== undefined) {
      if (!selection || !plan) throw Error('E_WORLD_QUERY: missing exposure at frame ' + f)
      const chosen = selection.archives.filter((a) => a.binding.outputFrame === f)
      const inputs = chosen.filter((a) => a.binding.displayReference === false)
      const displays = chosen.filter((a) => a.binding.displayReference === true)
      if (
        inputs.length !== plan.times.length ||
        displays.length > 1 ||
        inputs.some((a, i) => a.binding.sample !== plan.times[i])
      )
        throw Error('E_WORLD_QUERY: exposure coverage ' + f)
      const exact = sampleIndex === 'display' ? displays[0] : inputs[sampleIndex]
      if (!exact) throw Error('E_WORLD_QUERY: unavailable sampleIndex ' + sampleIndex + ' at ' + f)
      archive = exact
      request = exact.commits.at(-1)!
      if (request.frame !== exact.binding.sample || (sampleIndex === 'display' && request.frame !== f))
        throw Error('E_WORLD_QUERY: incorrect sample time')
      weight = sampleIndex === 'display' ? null : plan.weights[sampleIndex]!
      image = { frame: f, path: join(exact.framesDir, 'frame_000001.png'), sha256: exact.frameHashes[0]! }
    }
    const sampleFrame = request.frame
    const seconds = sampleIndex === undefined ? request.seconds : sampleFrame / run.fps
    if (sha256Hex(readFileSync(image.path)) !== image.sha256)
      throw Error('E_WORLD_QUERY: changed frame ' + f + ' ' + image.path)
    const observation = readSubmission(request)!
    if (!observation || (sampleIndex !== undefined && digestOf(observation.manifest) !== digestOf(run.manifest)))
      throw Error('E_WORLD_QUERY: sample manifest mismatch')
    const states: WorldState[] = []
    const remap = new Map<number, number>()
    for (const [i, state] of observation.states.entries()) {
      if (
        matches(state) &&
        (!sourceRange || (state.sourceSeconds >= sourceRange[0] && state.sourceSeconds < sourceRange[1])) &&
        (sourceSeconds === undefined || state.sourceSeconds === sourceSeconds)
      ) {
        remap.set(i, states.length)
        states.push(state)
      }
    }
    const reads = observation.reads.flatMap((r, readIndex) => {
      if ((view && r.instancePath !== view) || (instancePath && r.instancePath !== instancePath)) return []
      const indices = r.indices.filter((i) => remap.has(i)).map((i) => remap.get(i)!)
      if (!indices.length && (object || playbackId || clip || sourceRange || sourceSeconds !== undefined)) return []
      const component = run.components.find((c) => c.instancePath === r.instancePath)!
      const projections = r.view ? indices.map((i) => project(states[i]!, r.view!, component.rect ?? run.viewport)) : []
      return [
        {
          ...r,
          rays: r.rays as unknown as CapturedRay[] | undefined,
          indices,
          projections,
          readIndex,
          localFrame: sampleFrame - component.startFrame
        }
      ]
    })
    const rays = reads.flatMap((read) =>
      (read.rays ?? []).map((ray, j) => ({
        ...ray,
        instancePath: read.instancePath,
        frame: f,
        sampleFrame,
        rayKey: digestOf([runId, archive.page, request.ordinal, read.instancePath, read.key, read.readIndex, j, ray])
      }))
    )
    return {
      frame: f,
      sampleFrame,
      sampleIndex,
      weight,
      exposurePlan: plan,
      seconds,
      absoluteSample: Number.isSafeInteger(sampleFrame)
        ? frameBoundary(sampleFrame, rate, OUTPUT_SAMPLE_RATE)
        : Math.round(seconds * OUTPUT_SAMPLE_RATE),
      states,
      reads,
      rays,
      supports: reads.flatMap((read) =>
        (read.rays ?? []).flatMap((ray) => {
          if (!ray.support) return []
          const active = states[read.indices[0]!]
          if (!active || read.indices.length !== 1 || !ray.complete)
            throw Error('E_WORLD_QUERY: support has no active object')
          return [
            { object: active.object, playbackId: active.playbackId, instancePath: read.instancePath, ...ray.support }
          ]
        })
      ),
      evidence: {
        stage: 'captured',
        purpose:
          sampleIndex === 'display'
            ? 'display'
            : sampleIndex !== undefined
              ? 'exposure'
              : selection
                ? 'integer-reference'
                : 'ordinary',
        pageSeconds: request.seconds,
        file: request.file,
        image,
        launch: archive.binding.launch,
        page: archive.page,
        ordinal: request.ordinal
      }
    }
  })
}

/** 只读已发布索引与已录请求。反查源时刻只做时钟换算，绝不补求尚未提交的状态。 */
export function queryWorld(outDir: string, query: WorldQuery) {
  for (const [key, value] of Object.entries(query)) {
    if (
      ![
        'runId',
        'revision',
        'object',
        'instancePath',
        'view',
        'clip',
        'playbackId',
        'frame',
        'sampleIndex',
        'sourceSeconds',
        'sourceRange',
        'region',
        'rayKey'
      ].includes(key)
    )
      throw Error('E_WORLD_QUERY: unsupported ' + key)
    if (value === undefined) continue
    if (key === 'region') {
      const box = query.region
      if (
        !box ||
        Object.keys(box).some((k) => !['x', 'y', 'w', 'h'].includes(k)) ||
        ![box.x, box.y, box.w, box.h].every(Number.isFinite) ||
        box.x < 0 ||
        box.y < 0 ||
        box.w <= 0 ||
        box.h <= 0 ||
        query.frame === undefined
      )
        throw Error('E_WORLD_QUERY: expected frame and finite positive region')
    } else if (key === 'sampleIndex') {
      if (query.frame === undefined || (value !== 'display' && (!Number.isSafeInteger(value) || Number(value) < 0)))
        throw Error('E_WORLD_QUERY: expected frame and nonnegative sampleIndex or display')
    } else if (key === 'frame') {
      if (!Number.isSafeInteger(value)) throw Error('E_WORLD_QUERY: frame must be an integer')
    } else if (key === 'sourceRange') {
      if (
        !Array.isArray(value) ||
        value.length !== 2 ||
        !Number.isFinite(value[0]) ||
        !Number.isFinite(value[1]) ||
        value[0] >= value[1]
      )
        throw Error('E_WORLD_QUERY: invalid sourceRange')
    } else if (key === 'sourceSeconds') {
      if (!Number.isFinite(value)) throw Error('E_WORLD_QUERY: invalid sourceSeconds')
    } else if (typeof value !== 'string' || !value.trim()) throw Error('E_WORLD_QUERY: invalid ' + key)
  }
  const { runId, revision, object, instancePath, view, clip, playbackId, sourceSeconds, sourceRange, rayKey } = query
  const run = loadRun(outDir, runId)
  if (revision !== undefined && revision !== run.revision) throw Error('E_WORLD_QUERY: stale revision ' + run.revision)
  const { manifest } = run
  if (!manifest) throw Error('E_WORLD_QUERY: world disabled')
  const { world } = manifest
  if (instancePath && view && instancePath !== view) throw Error('E_WORLD_QUERY: conflicting instancePath and view')
  const path = view ?? instancePath
  const matches = (p: { object: string; playbackId: string; clip: string }) =>
    (!object || object === p.object) &&
    (!playbackId || p.playbackId === playbackId) &&
    (!clip || p.clip === clip) &&
    world.sources.some(
      (s) =>
        s.object === p.object &&
        (!path ||
          (!view && s.producer.instancePath === path) ||
          s.readers.some((r) => r.instancePath === path && (!r.playbackId || r.playbackId === p.playbackId)))
    )
  const plays = world.plays.filter(matches)
  const sources = world.sources.filter((s) => plays.some((p) => p.object === s.object))
  if (!plays.length)
    throw Error(
      'E_WORLD_QUERY: object, instancePath, view, playbackId or clip mismatch, available ' + JSON.stringify(world)
    )
  if (sourceRange && sourceSeconds !== undefined) throw Error('E_WORLD_QUERY: choose sourceSeconds or sourceRange')
  for (const s of sources)
    if (sourceRange && (sourceRange[0] < s.sourceSeconds[0] || sourceRange[1] > s.sourceSeconds[1]))
      throw Error('E_WORLD_QUERY: sourceRange outside ' + s.object + ' ' + s.sourceSeconds.join('..'))
  const outputs =
    sourceSeconds === undefined
      ? []
      : plays.flatMap((p) => {
          const source = sources.find((s) => s.object === p.object)!
          if (
            !Number.isFinite(sourceSeconds) ||
            sourceSeconds < source.sourceSeconds[0] ||
            sourceSeconds >= source.sourceSeconds[1]
          )
            throw Error('E_WORLD_QUERY: sourceSeconds outside ' + source.sourceSeconds.join('..'))
          const clock = preparePlayback(
            p.segments,
            source.sourceSeconds,
            source.stepsPerSecond,
            run.fps,
            run.durationFrames
          )
          return clock
            .outputsAt(sourceSeconds)
            .map((o) => ({ ...o, object: p.object, playbackId: p.playbackId, clip: p.clip }))
        })
  const samples = sampleFrames(run, query, matches)
  const { region } = query
  if (
    region &&
    (!run.provenance || !run.viewport || region.x + region.w > run.viewport.w || region.y + region.h > run.viewport.h)
  )
    throw Error('E_WORLD_QUERY: region outside composition or source mapping missing')
  // 布局盒只限定候选来源。即使只命中一个实例也不能据此推断遮挡、实际像素或写入权。
  const regionCandidates = region
    ? run.provenance!.instances.flatMap((s) => {
        const rect = s.rect ?? run.viewport
        if (
          s.startFrame > query.frame! ||
          s.endFrame <= query.frame! ||
          rect.x >= region.x + region.w ||
          rect.x + rect.w <= region.x ||
          rect.y >= region.y + region.h ||
          rect.y + rect.h <= region.y
        )
          return []
        const component = run.components.find((c) => c.instancePath === s.instancePath)!
        const reads = samples[0]!.reads.filter((r) => r.instancePath === s.instancePath)
        return [
          {
            ...s,
            rect,
            modality: component.modality,
            resultRefs: component.resultRefs,
            actualReads: reads,
            contribution: 'unknown',
            evidence: samples[0]!.evidence
          }
        ]
      })
    : undefined
  if (query.frame !== undefined && !samples[0]?.states.length)
    throw Error('E_WORLD_QUERY: no matching playback at frame ' + query.frame)
  if (
    instancePath &&
    !sources.some((s) => s.producer.instancePath === instancePath) &&
    !samples.some((s) => s.reads.length)
  )
    throw Error('E_WORLD_QUERY: instancePath has no matching read ' + instancePath)
  if (view && !samples.some((s) => s.reads.some((r) => r.view))) throw Error('E_WORLD_QUERY: no recorded view ' + view)
  const rays = samples.flatMap((s) => s.rays).filter((r) => !rayKey || r.rayKey === rayKey)
  if (rayKey && !rays.length) throw Error('E_WORLD_QUERY: ray not recorded ' + rayKey)
  const events = manifest.records.flatMap((record) =>
    sources.some((s) => s.object === record.object)
      ? record.events.flatMap((event, eventIndex) =>
          sourceRange && (event.seconds < sourceRange[0] || event.seconds >= sourceRange[1])
            ? []
            : [{ ...event, object: record.object, eventIndex }]
        )
      : []
  )
  const cues = run.audio.cues.filter(
    (c) => matches(c) && events.some((e) => e.object === c.object && e.eventIndex === c.eventIndex)
  )
  return {
    runId,
    revision: run.revision,
    buildDigest: run.buildDigest,
    identity: run.identity,
    cursors: run.cursors,
    coverage: [run.start, run.end],
    fps: run.fps,
    evidence: {
      samples: 'captured',
      outputs: 'clock mapping',
      events: 'source record',
      cues: 'scheduled',
      rays: rays.length ? 'recorded' : 'not recorded',
      views: samples.some((s) => s.reads.some((r) => r.view)) ? 'recorded' : 'not recorded'
    },
    space: 'world',
    units: { position: 'm', velocity: 'm/s', time: 's', audioHz: OUTPUT_SAMPLE_RATE },
    manifest,
    sources,
    plays,
    samples,
    events,
    rays,
    cues,
    outputs,
    audioTracks: run.audio.audioTracks,
    window: run.audio.window,
    components: run.components,
    provenance: run.provenance,
    regionCandidates,
    assets: run.assets,
    constraints: { stage: 'admitted', durationFrames: run.durationFrames, seed: run.seed },
    limitations: { decoded: 'unknown', finalPixels: 'unknown', solverHistory: 'not recorded' }
  }
}
