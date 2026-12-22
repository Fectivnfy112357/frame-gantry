import { preparePlayback } from '@framegantry/det'
import { PARTICLE_BUDGET } from '@framegantry/game'
import {
  prepareWorldMotion,
  type WorldMotionInput,
  type WorldMotionSample,
  type WorldRayRecord,
  type WorldView
} from '@framegantry/scene3d/internal/world-motion'
import { z } from 'zod'
import type { CompiledWorld, CompiledSource } from './world-definition.ts'
import type { HostInstance } from './host-template.ts'

export type { WorldMotionInput }
export type WorldState = WorldMotionSample & {
  object: string
  playbackId: string
  clip: string
  segment: number
  sourceSeconds: number
  step: number
  offsetSeconds: number
  events: number[]
}
export type WorldRead = {
  instancePath: string
  key: string
  indices: number[]
  rays?: WorldRayRecord[]
  support?: WorldRayRecord['support']
  view?: (WorldView & { layout?: HostInstance['layout'] }) | null
}
export type WorldObservation = { manifest?: WorldManifest; states: WorldState[]; reads: WorldRead[] }
export type WorldManifest = ReturnType<typeof prepareWorldTimeline>['manifest']

// 跨页传值后不再保留冻结属性。每次接纳或生成新样本时重新保护整棵值树。
export function freezeWorld<T>(value: T): T {
  // recordRay 已深拷贝归档缓冲。非空 TypedArray 不能 freeze，仅宿主收集回执时可见。
  if (ArrayBuffer.isView(value)) return value
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeWorld(child)
    Object.freeze(value)
  }
  return value
}

const number = z.number().finite()
const vector = z.tuple([number, number, number])
export const worldSurfaceSchema = z
  .object({
    id: z.string().refine((s) => !!s.trim()),
    min: vector,
    max: vector,
    velocity: vector,
    support: z.literal(true).optional(),
    water: z
      .object({
        wakeSeconds: number.positive(),
        decaySeconds: number.positive(),
        shoreSlopeX: number.nonnegative(),
        levels: z
          .array(z.tuple([number, number]))
          .min(2)
          .optional()
      })
      .strict()
      .optional()
  })
  .strict()
  .refine((s) => !(s.support && s.water), 'conflicting surface modes')
const wind = z
  .object({
    id: z.string().min(1),
    space: z.literal('world'),
    basis: z.tuple([vector, vector, vector]),
    origin: vector,
    spacing: vector,
    size: vector,
    location: z.enum(['center', 'vertex']),
    interpolation: z.literal('linear'),
    outside: z.enum(['reject', 'clamp']),
    encoding: z.literal('float32'),
    times: z.array(number),
    values: z.array(number),
    components: z.literal(3),
    unit: z.literal('m/s')
  })
  .strict()
const motionSchema = z
  .object({
    partId: z.string().min(1),
    keys: z.array(z.object({ frame: number, position: vector }).strict()),
    spray: z
      .object({
        ratePerSecond: number,
        windowSeconds: number,
        lifeSeconds: number,
        acceleration: vector,
        wind: wind.optional()
      })
      .strict()
      .optional()
  })
  .strict()
const inputSchema = motionSchema.extend({
  object: z.string(),
  stepsPerSecond: number,
  sourceSeconds: z.tuple([number, number]),
  seed: number,
  surfaces: z.array(worldSurfaceSchema)
})

export function worldInput(
  world: CompiledWorld,
  source: CompiledSource,
  seed: number,
  request: unknown
): WorldMotionInput {
  const motion = motionSchema.parse(request)
  const { object, stepsPerSecond, sourceSeconds } = source
  const surfaces = source.surfaceIds.map((id) => world.surfaces.find((s) => s.id === id)!)
  return { object, stepsPerSecond, sourceSeconds, surfaces, seed, ...motion }
}

// 使用无歧义的规范元组作为等值键。没有采用的表面、实例地址、机位、播放和混音都不参与源版本。
function sourceRecord(world: CompiledWorld, source: CompiledSource, value: WorldMotionInput, seed: number) {
  const parsed = inputSchema.parse(value)
  const { partId, keys, spray } = parsed
  const input = worldInput(world, source, seed, { partId, keys, ...(spray ? { spray } : {}) })
  if (JSON.stringify(inputSchema.parse(input)) !== JSON.stringify(parsed))
    throw Error('E_WORLD_INPUT: mismatched ' + source.object)
  const solver = prepareWorldMotion(input)
  const trajectory = JSON.stringify(['linear/1', input.stepsPerSecond, input.sourceSeconds, keys])
  const events = JSON.stringify([
    input.surfaces.some((s) => s.support || s.water) ? 'interval/1' : 'affine/1',
    trajectory,
    source.object,
    partId,
    input.surfaces
  ])
  const particles = JSON.stringify([spray?.wind ? 'wind/1' : 'flow/1', events, spray, spray ? seed : null])
  return {
    record: freezeWorld({
      object: source.object,
      input,
      events: solver.events,
      intervals: solver.intervals,
      wakes: solver.wakes,
      version: particles,
      versions: { trajectory, events, particles }
    }),
    sampleAt: solver.sampleAt
  }
}

/** 页内和运行端共享纯求值。重算可以核对传输的一致性，不能证明真实绘制或读取消费。 */
export function prepareWorldTimeline(
  declaration: CompiledWorld,
  inputs: readonly WorldMotionInput[],
  fps: number,
  seed: number
) {
  const world = freezeWorld(structuredClone(declaration))
  if (inputs.length !== world.sources.length) throw Error('E_WORLD_INPUT: wrong source count')
  const sources = world.sources.map((s, i) => {
    try {
      return sourceRecord(world, s, inputs[i]!, seed)
    } catch (error) {
      throw Error(
        'E_WORLD_PREPARE: ' + JSON.stringify([s.object, s.producer.instancePath, s.producer.key]) + ' ' + String(error),
        { cause: error }
      )
    }
  })
  const plays = world.plays.map(({ object, playbackId, clip, segments }) => {
    const index = world.sources.findIndex((s) => s.object === object)
    const { record, sampleAt } = sources[index]!
    const { stepsPerSecond, sourceSeconds, producer } = world.sources[index]!
    const clock = preparePlayback(segments, sourceSeconds, stepsPerSecond, fps, Number.MAX_SAFE_INTEGER, record.events)
    const cues = clock.journal.flatMap(({ id, outputSeconds, segment }) => {
      const eventIndex = Number(id)
      const event = record.events[eventIndex]!
      if (event.kind !== 'enter' || event.isInitialOverlap) return []
      return world.sounds
        .filter((c) => c.object === object && c.surfaceId === event.surfaceId)
        .map(({ track, asset, gain }) => ({
          track,
          object,
          clip,
          playbackId,
          segment,
          eventIndex,
          outputSeconds,
          asset,
          gain,
          instancePath: producer.instancePath
        }))
    })
    return { object, playbackId, clip, clock, cues, record, sampleAt }
  })
  const cues = plays.flatMap((p) => p.cues).sort((a, b) => a.outputSeconds - b.outputSeconds)
  const manifest = freezeWorld({ world, records: sources.map((s) => s.record), cues })
  return {
    manifest,
    statesAt(frame: number) {
      const cache = new Map<string, WorldMotionSample>()
      const states: WorldState[] = []
      for (const { object, playbackId, clip, clock, record, sampleAt } of plays) {
        const instant = clock.at(frame)
        if (!instant) continue
        const key = JSON.stringify([object, instant.sourceSeconds])
        const sample = cache.get(key) ?? sampleAt(instant.sourceSeconds)
        cache.set(key, sample)
        const events = record.events.flatMap((event, i) => (event.seconds === instant.sourceSeconds ? [i] : []))
        states.push({ object, playbackId, clip, ...instant, ...sample, events })
      }
      if ([...cache.values()].reduce((n, s) => n + s.particles.length, 0) > PARTICLE_BUDGET)
        throw Error('E_GAME_PARTICLE_BUDGET: active world emissions')
      return freezeWorld(states)
    },
    outputsAt(object: string, seconds: number) {
      const matching = plays.filter((p) => p.object === object)
      if (!matching.length) throw Error('E_WORLD_INPUT: unknown object ' + object)
      return freezeWorld(
        matching.flatMap((p) =>
          p.clock.outputsAt(seconds).map((output) => ({ clip: p.clip, playbackId: p.playbackId, ...output }))
        )
      )
    }
  }
}

export function prepareWorldRecords(
  world: CompiledWorld,
  inputs: readonly WorldMotionInput[],
  fps: number,
  seed: number
): WorldManifest {
  return prepareWorldTimeline(world, inputs, fps, seed).manifest
}
