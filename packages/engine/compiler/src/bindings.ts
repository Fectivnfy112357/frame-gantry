import { RefuseError } from '@framegantry/schema/internal/errors'
import { attachPointSchema, screenProjectionSchema } from '@framegantry/schema/internal/results'
import type { ResultRef, AttachPoint, ScreenProjection } from '@framegantry/schema/internal/results'

type Kind = 'attachPoint' | 'screenProjection'
type Space = 'local' | 'screen'
type Window = { fromSeconds: number; toSeconds: number }
export type Producer = {
  ref: ResultRef
  kind: Kind
  space: Space
  window: Window
  instanceStartSeconds: number
  dependencies: ResultRef[]
  /** Internal ownership proof; checked even when this sample is already cached. */
  checkLifetime?: () => void
  sample: (seconds: number) => unknown
}
export type Consumer = {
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

/** 编译期只能证明显式来源路径和实例间依赖。具体成员及缺席语义由挂载声明。 */
export function orderReferences(
  paths: readonly string[],
  edges: readonly Pick<Consumer, 'instancePath' | 'name' | 'ref'>[]
) {
  const pending = new Set(paths)
  if (pending.size !== paths.length) throw new Error('E_DOMAIN_DUPLICATE: instance paths')
  const dependencies = new Map(paths.map((path) => [path, new Set<string>()]))
  const describe = (edge: (typeof edges)[number]) => edge.instancePath + '/' + edge.name + ' -> ' + key(edge.ref)
  for (const edge of edges) {
    const into = dependencies.get(edge.instancePath)
    if (!into || !pending.has(edge.ref.instancePath)) throw new Error('E_DOMAIN_MISSING: ' + describe(edge))
    if (edge.instancePath !== edge.ref.instancePath) into.add(edge.ref.instancePath)
  }
  const result: string[] = []
  while (pending.size) {
    const ready = [...pending].filter((path) => [...dependencies.get(path)!].every((dep) => !pending.has(dep))).sort()
    if (!ready.length)
      throw new Error(
        'E_DOMAIN_CYCLE: ' +
          edges
            .filter((e) => pending.has(e.instancePath) && pending.has(e.ref.instancePath))
            .map(describe)
            .sort()
            .join(' | ')
      )
    for (const path of ready) {
      pending.delete(path)
      result.push(path)
    }
  }
  return result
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
      !Number.isFinite(source.instanceStartSeconds) ||
      source.instanceStartSeconds < 0 ||
      source.instanceStartSeconds > source.window.fromSeconds ||
      !Number.isFinite(source.window.fromSeconds) ||
      !Number.isFinite(source.window.toSeconds) ||
      source.window.fromSeconds >= source.window.toSeconds
    )
      throw new Error('E_DOMAIN_TIME: ' + id)
    if (sources.has(id))
      throw new Error(
        'E_DOMAIN_DUPLICATE: ' +
          consumers
            .filter((c) => key(c.ref) === id)
            .map((c) => c.instancePath + '/' + c.name)
            .join(',') +
          ' -> ' +
          id
      )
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
    for (const dependency of item.dependencies) {
      const depId = key(dependency)
      visit(depId, [...chain, id])
      const source = sources.get(depId)!
      if (source.window.fromSeconds > item.window.fromSeconds || source.window.toSeconds < item.window.toSeconds)
        throw new Error(
          'E_DOMAIN_TIME: dependency ' + [...chain, id, depId].join(' -> ') + ' does not cover its reader'
        )
    }
    visiting.delete(id)
    visited.add(id)
  }
  const selected = new Map<string, { source: Producer; consumer: Consumer }>()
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
    // 可选输入未提供时宿主不会登记引用。显式提供的来源即使允许暂时缺席也必须存在。
    if (!source) throw new Error('E_DOMAIN_MISSING: ' + id + ' -> ' + key(consumer.ref))
    if (source.kind !== consumer.kind || source.space !== consumer.space)
      throw new Error('E_DOMAIN_KIND: ' + id + ' -> ' + key(consumer.ref))
    if (
      consumer.required &&
      (source.window.fromSeconds > consumer.window.fromSeconds || source.window.toSeconds < consumer.window.toSeconds)
    )
      throw new Error(
        'E_DOMAIN_TIME: ' +
          id +
          ' -> ' +
          key(consumer.ref) +
          ' at ' +
          (source.window.fromSeconds > consumer.window.fromSeconds
            ? consumer.window.fromSeconds
            : source.window.toSeconds)
      )
    visit(key(source.ref), [id])
    selected.set(id, { source, consumer })
  }
  function assertProducerLive(source: Producer) {
    const seen = new Set<Producer>()
    const pending = [source]
    while (pending.length) {
      const item = pending.pop()!
      if (seen.has(item)) continue
      seen.add(item)
      item.checkLifetime?.()
      for (const dependency of item.dependencies) pending.push(sources.get(key(dependency))!)
    }
  }
  const samples = new Map<Producer, { value: Readonly<ScreenProjection> | Readonly<AttachPoint>; raw: unknown }>()
  let sampleTime = NaN
  return {
    beginSample() {
      samples.clear()
    },
    order(paths: readonly string[], extra: Parameters<typeof orderReferences>[1] = []): string[] {
      const edges: Pick<Consumer, 'instancePath' | 'name' | 'ref'>[] = [...extra]
      for (const { consumer } of selected.values()) edges.push(consumer)
      for (const { ref, dependencies } of sources.values())
        for (const dependency of dependencies)
          edges.push({ instancePath: ref.instancePath, name: ref.resultName, ref: dependency })
      return orderReferences(paths, edges)
    },
    read(
      instancePath: string,
      name: string,
      seconds: number,
      certify?: (result: unknown) => boolean
    ): Readonly<ScreenProjection> | Readonly<AttachPoint> | null {
      const item = selected.get(JSON.stringify([instancePath, name]))
      const refuse = (code: string, why: string, alternative: string, cause?: unknown): never => {
        const source = item ? ' -> ' + key(item.source.ref) : ''
        throw Object.assign(
          new RefuseError(code, {
            what: instancePath + '/' + name + source + ' at ' + seconds + 's',
            why,
            alternatives: [alternative]
          }),
          { code, cause }
        )
      }
      if (!item) return refuse('E_DOMAIN_MISSING', 'consumer has no bound result', 'declare a valid result reference')
      if (
        !Number.isFinite(seconds) ||
        seconds < item.consumer.window.fromSeconds ||
        seconds >= item.consumer.window.toSeconds
      )
        return refuse('E_DOMAIN_TIME', 'sample outside the consumer window', 'seek within the consumer window')
      if (seconds < item.source.window.fromSeconds || seconds >= item.source.window.toSeconds) return null
      if (seconds !== sampleTime) {
        samples.clear()
        sampleTime = seconds
      }
      const cached = samples.get(item.source)
      // 活动窗口可以晚于实例首帧。跨实例同步用全片秒，结果时间属于来源实例。
      const localSeconds = seconds - item.source.instanceStartSeconds
      let result: ScreenProjection | AttachPoint
      let raw: unknown
      try {
        assertProducerLive(item.source)
        if (cached) return !certify || certify(cached.raw) ? cached.value : null
        raw = item.source.sample(localSeconds)
        assertProducerLive(item.source)
        result =
          item.source.kind === 'screenProjection' ? screenProjectionSchema.parse(raw) : attachPointSchema.parse(raw)
      } catch (cause) {
        return refuse('E_DOMAIN_SAMPLE', String(cause), 'check the producer and its result schema', cause)
      }
      if (
        result.objectId !== item.source.ref.objectId ||
        ('seconds' in result && (result.seconds !== localSeconds || result.resultName !== item.source.ref.resultName))
      )
        return refuse(
          'E_DOMAIN_IDENTITY',
          'producer returned a different result identity or time',
          'check the source identity and local clock'
        )
      const value = frozen(result)
      samples.set(item.source, { value, raw })
      return !certify || certify(raw) ? value : null
    }
  }
}
