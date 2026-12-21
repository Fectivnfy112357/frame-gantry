import { z } from 'zod'
import { preparePlayback } from '@framegantry/det'
import { canonicalPaths, type AssemblyDoc, type RenderPlan } from '@framegantry/schema'
import type { Instance } from '@framegantry/registry'
import { freezeWorld, worldSurfaceSchema } from './world-timeline.ts'

export const compiledWorld = Symbol('compiled-world')

const id = z.string().refine((s) => !!s.trim(), 'expected nonempty identifier')
const scalar = z.number().finite()
const endpoint = z.object({ instance: id, key: id }).strict()
const source = z
  .object({
    object: id,
    entity: id.optional(),
    producer: endpoint,
    readers: z.array(endpoint.extend({ playbackId: id.optional(), support: z.literal(true).optional() })),
    stepsPerSecond: scalar.positive(),
    sourceSeconds: z.tuple([scalar.nonnegative(), scalar.positive()]),
    surfaceIds: z.array(id),
    requireReplay: z.array(z.enum(['time', 'state', 'events']))
  })
  .strict()
const segment = z
  .object({
    outputFrames: z.tuple([scalar.int(), scalar.int()]),
    sourceStartSeconds: scalar.nonnegative(),
    rate: scalar,
    reverseEvents: z.enum(['mute', 'source']).optional()
  })
  .strict()
const worldSchema = z
  .object({
    id,
    surfaces: z.array(worldSurfaceSchema),
    sources: z.array(source).min(1),
    plays: z
      .array(z.object({ object: id, clip: id, playbackId: id, segments: z.array(segment).min(1) }).strict())
      .min(1),
    sounds: z
      .array(z.object({ track: id, object: id, surfaceId: id, asset: id, gain: scalar.nonnegative() }).strict())
      .optional()
  })
  .strict()
export type WorldDefinition = z.infer<typeof worldSchema>
type Endpoint = { instancePath: string; key: string }
export type CompiledSource = Omit<WorldDefinition['sources'][number], 'producer' | 'readers'> & {
  producer: Endpoint
  readers: (Endpoint & { playbackId?: string; support?: true })[]
}
export type CompiledWorld = Omit<WorldDefinition, 'sources' | 'sounds'> & {
  sources: CompiledSource[]
  sounds: NonNullable<WorldDefinition['sounds']>
}

function refuse(reason: string): never {
  throw Error('E_WORLD_DEFINITION: ' + reason)
}
function unique(label: string) {
  const names = new Set<string>()
  return (...identity: string[]) => {
    const key = JSON.stringify(identity)
    if (names.has(key)) refuse('duplicate ' + label + ' ' + key)
    names.add(key)
  }
}

/** 只在装配解释完成后把本地名称换成实际实例地址。显示窗口不改变源时间。 */
export function compileWorld(
  value: unknown,
  doc: AssemblyDoc,
  instances: readonly Instance[],
  plan: RenderPlan,
  owners: readonly { instancePath: string; ownerKey: string }[]
): CompiledWorld {
  const parsed = worldSchema.safeParse(value)
  if (!parsed.success) refuse(parsed.error.message)
  const { id, surfaces, sources, plays, sounds = [] } = parsed.data
  const paths = canonicalPaths(doc)
  const live = new Map(instances.map((i) => [i.instancePath, i]))
  const resolve = ({ instance, key }: z.infer<typeof endpoint>) => {
    const instancePath = paths.get(instance)
    if (instancePath === undefined || !live.has(instancePath)) refuse('unbound instance ' + instance + '/' + key)
    return { instancePath, key }
  }
  const surfaceId = unique('surface')
  for (const s of surfaces) {
    surfaceId(s.id)
    if (s.min.some((v, i) => v >= s.max[i]!)) refuse('collapsed surface ' + s.id)
  }
  const playback = unique('playback')
  for (const p of plays) {
    playback(p.object, p.playbackId)
    const s = sources.find((source) => source.object === p.object)
    if (!s) refuse('unknown object ' + p.object)
    try {
      preparePlayback(p.segments, s.sourceSeconds, s.stepsPerSecond, plan.fps, plan.durationFrames)
    } catch (error) {
      refuse(p.object + '/' + p.playbackId + ' ' + String(error))
    }
  }
  const objectId = unique('object'),
    producerId = unique('producer'),
    readerId = unique('reader'),
    association = unique('entity')
  const compiled = sources.map((s) => {
    objectId(s.object)
    const producer = resolve(s.producer)
    producerId(producer.instancePath, producer.key)
    if (s.entity !== undefined) {
      association(s.entity)
      if (
        !doc.entities?.some((e) => e.name === s.entity && e.instance === s.producer.instance) ||
        !owners.some((o) => o.instancePath === producer.instancePath && o.ownerKey === s.entity)
      )
        refuse('expected unique primary entity ' + s.entity + ' for ' + s.object)
    }
    if (new Set(s.requireReplay).size !== s.requireReplay.length) refuse('duplicate replay condition ' + s.object)
    if (!plays.some((p) => p.object === s.object)) refuse('no playback for ' + s.object)
    const selected = unique('surface selection')
    for (const name of s.surfaceIds) {
      selected(s.object, name)
      if (!surfaces.some((surface) => surface.id === name)) refuse('unknown surface ' + s.object + '/' + name)
    }
    const readers = s.readers.map((r) => {
      const reader = resolve(r)
      readerId(reader.instancePath, r.key)
      const inst = live.get(reader.instancePath)!
      if (
        !plays.some(
          (p) =>
            p.object === s.object &&
            (r.playbackId === undefined || p.playbackId === r.playbackId) &&
            p.segments.some(({ outputFrames: [a, b] }) => a < inst.endFrame && inst.startFrame < b)
        )
      )
        refuse('no active playback for ' + s.object + '/' + r.instance + '/' + r.key)
      if (r.support && !s.readers.some((other) => other.instance === s.producer.instance))
        refuse('missing support writer ' + s.object)
      return {
        ...reader,
        ...(r.playbackId === undefined ? {} : { playbackId: r.playbackId }),
        ...(r.support ? { support: r.support } : {})
      }
    })
    return { ...s, producer, readers }
  })
  const rule = unique('track rule')
  for (const { track, object, surfaceId, asset } of sounds) {
    rule(track, object, surfaceId)
    const source = compiled.find((s) => s.object === object)
    if (!source?.surfaceIds.includes(surfaceId)) refuse('unknown sound source ' + object + '/' + surfaceId)
    const componentId = live.get(source.producer.instancePath)!.id
    if (!plan.assets.some((a) => a.componentId === componentId && a.logicalPath === asset && a.kind === 'audio'))
      refuse('missing audio asset ' + componentId + '/' + asset)
  }
  return freezeWorld({ id, surfaces, sources: compiled, plays, sounds })
}
