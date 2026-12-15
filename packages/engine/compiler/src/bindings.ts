import { attachPointSchema, screenProjectionSchema } from '@framegantry/schema/internal/results'
import type { ResultRef, AttachPoint, ScreenProjection } from '@framegantry/schema/internal/results'

type Kind = 'attachPoint' | 'screenProjection'
type Space = 'local' | 'screen'
type Window = { fromSeconds: number; toSeconds: number }
type Producer = {
  ref: ResultRef
  kind: Kind
  space: Space
  window: Window
  dependencies: ResultRef[]
  sample: (seconds: number) => unknown
}
type Consumer = {
  instancePath: string
  name: string
  ref: ResultRef
  kind: Kind
  space: Space
  window: Window
  required: boolean
}
const key = (r: ResultRef) => JSON.stringify([r.instancePath, r.objectId, r.resultName])
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    if (Array.isArray(value)) return Object.freeze(value.map(frozen)) as T
    if (Object.getPrototypeOf(value) !== Object.prototype) throw new Error('E_DOMAIN_HANDLE: non-value result')
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, frozen(v)]))) as T
  }
  return value
}

export function resolveDomainBindings(producers: readonly Producer[], consumers: readonly Consumer[]) {
  const sources = new Map<string, Producer>()
  for (const source of producers) {
    const id = key(source.ref)
    if (
      !['screenProjection', 'attachPoint'].includes(source.kind) ||
      (source.kind === 'screenProjection' && source.space !== 'screen') ||
      (source.kind === 'attachPoint' && source.space !== 'local')
    )
      throw new Error('E_DOMAIN_KIND: ' + id)
    if (
      !Number.isFinite(source.window.fromSeconds) ||
      !Number.isFinite(source.window.toSeconds) ||
      source.window.fromSeconds >= source.window.toSeconds
    )
      throw new Error('E_DOMAIN_TIME: ' + id)
    if (sources.has(id)) throw new Error('E_DOMAIN_DUPLICATE: ' + id)
    sources.set(id, source)
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  function visit(id: string, chain: string[]) {
    if (visiting.has(id)) throw new Error('E_DOMAIN_CYCLE: ' + [...chain, id].join(' -> '))
    if (visited.has(id)) return
    const item = sources.get(id)
    if (!item) throw new Error('E_DOMAIN_MISSING: dependency ' + [...chain, id].join(' -> '))
    visiting.add(id)
    for (const dependency of item.dependencies) visit(key(dependency), [...chain, id])
    visiting.delete(id)
    visited.add(id)
  }
  const selected = new Map<string, { source: Producer | null; consumer: Consumer }>()
  for (const consumer of consumers) {
    const id = JSON.stringify([consumer.instancePath, consumer.name])
    if (
      !Number.isFinite(consumer.window.fromSeconds) ||
      !Number.isFinite(consumer.window.toSeconds) ||
      consumer.window.fromSeconds >= consumer.window.toSeconds
    )
      throw new Error('E_DOMAIN_TIME: ' + id)
    if (selected.has(id)) throw new Error('E_DOMAIN_DUPLICATE: consumer ' + id)
    const source = sources.get(key(consumer.ref))
    if (!source && consumer.required) throw new Error('E_DOMAIN_MISSING: ' + id + ' -> ' + key(consumer.ref))
    if (source && (source.kind !== consumer.kind || source.space !== consumer.space))
      throw new Error('E_DOMAIN_KIND: ' + id + ' -> ' + key(consumer.ref))
    if (
      source &&
      (source.window.fromSeconds > consumer.window.fromSeconds || source.window.toSeconds < consumer.window.toSeconds)
    )
      throw new Error('E_DOMAIN_TIME: ' + id + ' -> ' + key(consumer.ref))
    if (source) visit(key(source.ref), [])
    selected.set(id, { source: source ?? null, consumer })
  }
  return {
    read(
      instancePath: string,
      name: string,
      seconds: number
    ): Readonly<ScreenProjection> | Readonly<AttachPoint> | null {
      const item = selected.get(JSON.stringify([instancePath, name]))
      if (!item) throw new Error('E_DOMAIN_MISSING: consumer ' + instancePath + '/' + name)
      if (!Number.isFinite(seconds)) throw new Error('E_DOMAIN_TIME: ' + instancePath + '/' + name)
      if (!item.source) return null
      if (seconds < item.consumer.window.fromSeconds || seconds >= item.consumer.window.toSeconds)
        throw new Error('E_DOMAIN_TIME: ' + instancePath + '/' + name + ' -> ' + key(item.source.ref))
      const raw = item.source.sample(seconds)
      const result =
        item.source.kind === 'screenProjection' ? screenProjectionSchema.parse(raw) : attachPointSchema.parse(raw)
      if (
        result.objectId !== item.source.ref.objectId ||
        ('seconds' in result && (result.seconds !== seconds || result.resultName !== item.source.ref.resultName))
      )
        throw new Error('E_DOMAIN_IDENTITY: ' + instancePath + '/' + name + ' -> ' + key(item.source.ref))
      return frozen(result)
    }
  }
}
