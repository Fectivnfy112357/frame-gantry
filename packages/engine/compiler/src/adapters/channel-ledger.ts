export type ChannelKind =
  | 'pass.color'
  | 'pass.depth'
  | 'pass.viewProjection'
  | 'pass.refraction'
  | 'post.target'
  | 'entity.data'
  | 'asset.texture'
export type ChannelOrder = 'entity' | 'reflection' | 'before-main' | 'after-main'
const orders: readonly ChannelOrder[] = ['entity', 'reflection', 'before-main', 'after-main']
type ChannelSize = Readonly<{ width: number; height: number; pixelRatio: number }>

export type ChannelRequest = Readonly<{
  channel: ChannelKind
  id: string
  reader: string
  size?: ChannelSize
  colorSpace?: 'linear-bt709' | 'srgb'
  order: ChannelOrder
  lifetime: 'frame' | 'instance'
}>

type ChannelProducer = Readonly<{
  channels: readonly ChannelKind[]
  order: ChannelOrder
  create(request: ChannelRequest): {
    draw(frame: number, demand: ReadonlySet<ChannelKind>): void
    releaseChannels?(remaining: ReadonlySet<ChannelKind>): void
    value(channel: ChannelKind): unknown
    dispose(): void
  }
}>

type Entry = {
  id: string
  producer: ChannelProducer
  configuration: ChannelRequest
  readers: Map<string, Set<ChannelKind>>
  resource?: ReturnType<ChannelProducer['create']>
  frame?: number
  drawnChannels?: ReadonlySet<ChannelKind>
}

function reject(reader: string, id: string, why: string): never {
  throw Object.assign(new Error(reader + ' ' + id + ': ' + why), { code: 'E_SHADER_BINDING' })
}

function shape(request: ChannelRequest) {
  const s = request.size
  return JSON.stringify([
    s ? [s.width, s.height, s.pixelRatio] : null,
    request.colorSpace,
    request.order,
    request.lifetime
  ])
}

function validSize(s: ChannelSize) {
  return (
    Number.isSafeInteger(s.width) &&
    Number.isSafeInteger(s.height) &&
    s.width > 0 &&
    s.height > 0 &&
    Number.isFinite(s.pixelRatio) &&
    s.pixelRatio > 0
  )
}

export function createChannelLedger() {
  const producers = new Map<string, ChannelProducer>()
  const live = new Map<string, Entry>()
  const totals = new Map<
    string,
    { channels: ChannelKind[]; order: ChannelOrder; creations: number; releases: number; draws: number }
  >()
  let disposed = false
  let frame: number | undefined
  let hasReflection = false
  let hasEntity = false
  const done = new Set<ChannelOrder>()
  function register(id: string, producer: ChannelProducer) {
    if (
      disposed ||
      !id ||
      producers.has(id) ||
      !producer.channels.length ||
      new Set(producer.channels).size !== producer.channels.length ||
      !orders.includes(producer.order)
    )
      reject('producer', id, 'invalid or duplicate producer')
    producers.set(id, { ...producer, channels: [...producer.channels] })
    if (producer.order === 'reflection') hasReflection = true
    if (producer.order === 'entity') hasEntity = true
    totals.set(id, { channels: [...producer.channels], order: producer.order, creations: 0, releases: 0, draws: 0 })
  }
  function request(config: ChannelRequest) {
    const { id, reader, channel, order, size, colorSpace, lifetime } = config
    const producer = producers.get(id)
    if (!id || !reader || !producer?.channels.includes(channel)) return reject(reader, id, 'no producer for ' + channel)
    if (
      (size !== undefined && !validSize(size)) ||
      (colorSpace !== undefined && !['linear-bt709', 'srgb'].includes(colorSpace)) ||
      !['frame', 'instance'].includes(lifetime) ||
      !orders.includes(order)
    )
      return reject(reader, id, 'invalid size, encoding, order, or lifetime')
    if (['pass.color', 'post.target', 'pass.refraction'].includes(channel) && (!size || !colorSpace))
      return reject(reader, id, channel + ' requires explicit dimensions and encoding')
    let entry = live.get(id)
    if (entry && shape(config) !== shape(entry.configuration))
      return reject(
        reader,
        id,
        'configuration ' +
          shape(config) +
          ' conflicts with ' +
          [...entry.readers.keys()].join(', ') +
          ' ' +
          shape(entry.configuration)
      )
    if (producer.order !== order)
      return reject(reader, id, 'requested ' + order + ' but producer runs ' + producer.order)
    if (!entry) {
      entry = {
        id,
        producer,
        configuration: { ...config, ...(size ? { size: { ...size } } : {}) },
        readers: new Map()
      }
      live.set(id, entry)
    }
    let claims = entry.readers.get(reader)
    if (!claims) {
      claims = new Set()
      entry.readers.set(reader, claims)
    }
    if (claims.has(channel)) return reject(reader, id, 'duplicate request for ' + channel)
    claims.add(channel)
    const allocation = entry
    const token = claims
    return {
      read() {
        const found = live.get(id)
        if (found !== allocation || found.readers.get(reader) !== token)
          return reject(reader, id, 'read after release for ' + channel)
        if (
          !found.resource ||
          frame === undefined ||
          found.frame !== frame ||
          !done.has(order) ||
          !found.drawnChannels?.has(channel)
        )
          return reject(reader, id, channel + ' not ready in this draw: read before ' + order + ' completed')
        const value = found.resource.value(channel)
        if (value === undefined || value === null) reject(reader, id, 'missing produced value for ' + channel)
        return value
      }
    }
  }
  function disposeResource(entry: Entry) {
    const resource = entry.resource
    if (!resource) return
    delete entry.resource
    delete entry.frame
    delete entry.drawnChannels
    totals.get(entry.id)!.releases++
    resource.dispose()
  }
  function beginFrame(next: number) {
    if (disposed || !Number.isSafeInteger(next) || next < 0) reject('host', '', 'invalid frame')
    frame = undefined
    done.clear()
    const expired: Entry[] = []
    for (const entry of live.values()) {
      if (entry.configuration.lifetime === 'frame') expired.push(entry)
      delete entry.frame
      delete entry.drawnChannels
    }
    disposeEntries(expired)
    frame = next
  }
  function demand(id: string): ReadonlySet<ChannelKind> {
    const readers = live.get(id)?.readers
    return new Set([...(readers?.values() ?? [])].flatMap((set) => [...set]))
  }
  function endFrame() {
    frame = undefined
    done.clear()
  }
  function draw(order: ChannelOrder) {
    if (
      frame === undefined ||
      done.has(order) ||
      !orders.includes(order) ||
      (order === 'entity' && done.size > 0) ||
      (order === 'reflection' && (done.has('before-main') || (hasEntity && !done.has('entity')))) ||
      (order === 'before-main' && ((hasEntity && !done.has('entity')) || (hasReflection && !done.has('reflection')))) ||
      (order === 'after-main' && !done.has('before-main'))
    )
      return reject('host', order, 'invalid or duplicate draw phase')
    for (const entry of live.values()) {
      if (entry.producer.order !== order || !entry.readers.size) continue
      if (!entry.resource) {
        entry.resource = entry.producer.create(entry.configuration)
        totals.get(entry.id)!.creations++
      }
      const channels = demand(entry.id)
      entry.resource.draw(frame, channels)
      entry.drawnChannels = channels
      totals.get(entry.id)!.draws++
      entry.frame = frame
    }
    done.add(order)
  }
  function disposeEntries(entries: readonly Entry[]) {
    const errors: unknown[] = []
    for (const entry of entries)
      try {
        disposeResource(entry)
      } catch (error) {
        errors.push(error)
      }
    if (errors.length === 1) throw errors[0]
    if (errors.length) throw new AggregateError(errors, 'channel resource disposal failed')
  }
  function release(reader: string) {
    const released: Entry[] = []
    const errors: unknown[] = []
    for (const entry of live.values()) {
      if (!entry.readers.delete(reader)) continue
      if (!entry.readers.size) {
        live.delete(entry.id)
        released.push(entry)
      } else
        try {
          const remaining = demand(entry.id)
          if (entry.drawnChannels)
            entry.drawnChannels = new Set([...entry.drawnChannels].filter((channel) => remaining.has(channel)))
          entry.resource?.releaseChannels?.(remaining)
        } catch (error) {
          errors.push(error)
        }
    }
    try {
      disposeEntries(released)
    } catch (error) {
      errors.push(error)
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length) throw new AggregateError(errors, 'channel reader disposal failed')
  }
  function dispose() {
    if (disposed) return
    disposed = true
    const entries = [...live.values()]
    live.clear()
    producers.clear()
    endFrame()
    disposeEntries(entries)
  }
  return {
    register,
    request,
    beginFrame,
    endFrame,
    demand,
    draw,
    release,
    dispose,
    report: () =>
      [...totals.entries()].map(([id, info]) => {
        const entry = live.get(id)
        return {
          ...info,
          id,
          channels: [...info.channels],
          readers: [...(entry?.readers.keys() ?? [])],
          created: !!entry?.resource
        }
      })
  }
}
