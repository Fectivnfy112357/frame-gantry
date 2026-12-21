import type { WorldRayRecord, WorldView } from '@framegantry/scene3d/internal/world-motion'
import type { CompiledWorld } from './world-definition.ts'
import type { HostInstance } from './host-template.ts'
import {
  freezeWorld,
  prepareWorldTimeline,
  worldInput,
  type WorldMotionInput,
  type WorldObservation
} from './world-timeline.ts'

type OldTrack = {
  worldOwner: string | null
  rows: { subject: string; part: string; surface: string; crossing: number }[]
}

function refuse(reason: string, ...where: string[]): never {
  throw Error('E_WORLD_MOUNT: ' + reason + ' ' + JSON.stringify(where))
}

/** 组件只收到该实例和该代次的能力。物理值不依赖挂载顺序，只有成功绘制才允许收取观测。 */
export function mountWorld(declaration: CompiledWorld, fps: number, seed: number) {
  const world = freezeWorld(declaration)
  const registered = new Map<string, WorldMotionInput>()
  const bound = new Set<object>()
  const closed = new Set<string>()
  const readers = world.sources.flatMap(({ object, readers }) => readers.map((r) => ({ ...r, object })))
  let sealed = false,
    disposed = false,
    reported = false
  let timeline: ReturnType<typeof prepareWorldTimeline> | undefined
  let pending: WorldObservation | undefined, submitted: WorldObservation | undefined
  let active: string | undefined
  function hasReader(path: string) {
    return readers.some((r) => r.instancePath === path)
  }
  function mayRegister(instancePath: string, key: string, object: string) {
    if (sealed || disposed || closed.has(instancePath)) refuse('late registration', instancePath, key, object)
  }
  function mount(instancePath: string) {
    return Object.freeze({
      motion(key: string, value: unknown) {
        const source = world.sources.find((s) => s.producer.instancePath === instancePath && s.producer.key === key)
        if (!source) refuse('unknown writer', instancePath, key)
        mayRegister(instancePath, key, source.object)
        if (registered.has(source.object)) refuse('duplicate writer', instancePath, key, source.object)
        try {
          registered.set(source.object, worldInput(world, source, seed, value))
        } catch (error) {
          refuse('invalid motion ' + String(error), instancePath, key, source.object)
        }
      },
      bind(key: string) {
        const reader = readers.find((r) => r.instancePath === instancePath && r.key === key)
        if (!reader) refuse('unknown reader', instancePath, key)
        mayRegister(instancePath, key, reader.object)
        if (bound.has(reader)) refuse('duplicate reader', instancePath, key, reader.object)
        bound.add(reader)
      }
    })
  }
  function prepare(legacy: ReadonlyMap<string, OldTrack>) {
    if (disposed || sealed) refuse('invalid prepare')
    sealed = true
    const inputs = world.sources.map(({ object, producer, entity }) => {
      const input = registered.get(object)
      if (!input) refuse('missing writer', producer.instancePath, producer.key, object)
      for (const [path, track] of legacy) {
        const surfaces = world.sounds.filter((s) => s.object === object)
        if (
          track.rows.some(
            (row) =>
              surfaces.some((s) => s.surfaceId === row.surface) &&
              row.part === input.partId &&
              (row.subject === object || (entity && entity === track.worldOwner) || path === producer.instancePath)
          )
        )
          refuse('legacy contact sound conflict', path, producer.key, object)
      }
      return input
    })
    for (const reader of readers)
      if (!bound.has(reader)) refuse('missing reader', reader.instancePath, reader.key, reader.object)
    timeline = prepareWorldTimeline(world, inputs, fps, seed)
  }
  function sample(frame: number) {
    if (!timeline || disposed || pending) refuse('invalid or reentrant sample')
    submitted = undefined
    pending = { states: timeline.statesAt(frame), reads: [] }
    return [...new Set(pending.states.map((state) => state.particles))].reduce((n, p) => n + p.length, 0)
  }
  function reader(instancePath: string) {
    const request = pending
    if (!request || active !== undefined) refuse('invalid draw', instancePath)
    active = instancePath
    return Object.freeze({
      read(key: string) {
        const spec = readers.find((r) => r.instancePath === instancePath && r.key === key)
        if (!spec) refuse('undeclared read', instancePath, key)
        if (pending !== request || active !== instancePath) refuse('stale read', instancePath, key, spec.object)
        const indices = request.states.flatMap((s, i) =>
          s.object === spec.object && (spec.playbackId === undefined || spec.playbackId === s.playbackId) ? [i] : []
        )
        request.reads.push({ instancePath, key, indices })
        return Object.freeze(indices.map((i) => request.states[i]!))
      }
    })
  }
  const support = new Map<object, NonNullable<WorldRayRecord['support']>>()
  const checks: { instancePath: string; verify: () => void }[] = []
  function readAt(instancePath: string, key: string) {
    const read = pending?.reads.find((r) => r.instancePath === instancePath && r.key === key)
    if (active !== instancePath || read?.indices.length !== 1)
      refuse('expected one playback read before ray', instancePath, key)
    return { read, sample: pending!.states[read.indices[0]!]! }
  }
  function readSupport(instancePath: string, key: string, state: unknown, verify?: () => void) {
    const { sample, read } = readAt(instancePath, key)
    if (!readers.some((r) => r.instancePath === instancePath && r.key === key && r.support))
      refuse('undeclared support read', instancePath, key)
    if (sample !== state || !support.has(sample)) refuse('missing or stale support', instancePath, key)
    if (verify) checks.push({ instancePath, verify })
    read.support = support.get(sample)!
    return support.get(sample)!
  }
  function recordRay(instancePath: string, record: WorldRayRecord, state?: unknown, verify?: () => void) {
    const { read, sample } = readAt(instancePath, record.reader)
    if (
      (state !== undefined || record.support || record.surfaces?.some((s) => s.mode === 'deformed')) &&
      state !== sample
    )
      refuse('wrong state', instancePath, record.reader)
    if (record.support) {
      const source = world.sources.find((s) => s.object === sample.object)!
      if (!record.complete || support.has(sample) || source.producer.instancePath !== instancePath)
        refuse('invalid support writer', instancePath, record.reader)
      support.set(sample, freezeWorld(structuredClone(record.support)))
    }
    if (verify) checks.push({ instancePath, verify })
    ;(read.rays ??= []).push(structuredClone(record))
  }
  function recordView(instancePath: string, view: WorldView | null, layout?: HostInstance['layout']) {
    for (const r of pending?.reads ?? [])
      if (r.instancePath === instancePath) r.view = structuredClone(view && layout ? { ...view, layout } : view)
  }
  function finish(success: boolean, onFailure?: (instancePath: string, error: unknown) => void) {
    active = undefined
    try {
      if (success)
        for (const { instancePath, verify } of checks) {
          try {
            verify()
          } catch (error) {
            onFailure?.(instancePath, error)
            throw error
          }
        }
      submitted = success ? pending : undefined
    } finally {
      pending = undefined
      checks.length = 0
      support.clear()
    }
  }
  function collect() {
    if (!submitted || !timeline || disposed) refuse('no completed sample')
    if (!reported) submitted.manifest = timeline.manifest
    const result = freezeWorld(submitted)
    reported = true
    submitted = undefined
    return result
  }
  function dispose() {
    disposed = true
    finish(false)
    registered.clear()
    bound.clear()
    timeline = undefined
  }
  return {
    mount,
    closeMount: (path: string) => closed.add(path),
    prepare,
    sample,
    reader,
    hasReader,
    dependencies: world.sources.flatMap(({ producer, object, readers }) =>
      readers
        .filter((r) => r.support)
        .map((r) => ({
          instancePath: r.instancePath,
          name: r.key,
          ref: { instancePath: producer.instancePath, objectId: object, resultName: producer.key }
        }))
    ),
    recordRay,
    readSupport,
    recordView,
    closeRead: () => {
      active = undefined
    },
    finish,
    collect,
    dispose
  }
}
