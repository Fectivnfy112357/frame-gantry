import { createChannelLedger } from './channel-ledger.ts'

type Extent = Readonly<{ width: number; height: number }>
type Target = { texture: unknown; depthTexture?: unknown; dispose(): void }
type Pair<T> = { a: T; b: T }

/** Render targets owned by the post consumers, not by individual passes. */
export function bindPostTargets<T extends Target>(input: {
  instance: string
  size: Extent
  bloomSize?: Extent
  allocate(size: Extent, depth: boolean): T
  needsDepth: boolean
  drawScene(target: T): void
  drawBloom(scene: T, pair: Pair<T>): void
}) {
  const { instance, size, bloomSize, allocate, needsDepth, drawScene, drawBloom } = input
  const ledger = createChannelLedger()
  let attempt = 0
  const mainId = instance + '/scene-color'
  ledger.register(mainId, {
    channels: ['post.target'],
    order: 'before-main',
    create(request) {
      const target = allocate(request.size!, needsDepth)
      return { draw: () => drawScene(target), value: () => target, dispose: () => target.dispose() }
    }
  })
  const reserve = (id: string, reader: string, extent: Extent, order: 'before-main' | 'after-main') =>
    ledger.request({
      id,
      channel: 'post.target',
      reader: instance + '/' + reader,
      size: { ...extent, pixelRatio: 1 },
      colorSpace: 'linear-bt709',
      order,
      lifetime: 'instance'
    })

  const composite = reserve(mainId, 'composite', size, 'before-main')
  const bloomSource = bloomSize ? reserve(mainId, 'bloom-extraction', size, 'before-main') : undefined
  let blurred: ReturnType<typeof reserve> | undefined
  if (bloomSize && bloomSource) {
    const id = instance + '/bloom-targets'
    ledger.register(id, {
      channels: ['post.target'],
      order: 'after-main',
      create(request) {
        const a = allocate(request.size!, false)
        let b: T
        try {
          b = allocate(request.size!, false)
        } catch (e) {
          a.dispose()
          throw e
        }
        const pair = { a, b }
        return {
          draw: () => drawBloom(bloomSource.read() as T, pair),
          value: () => a,
          dispose() {
            try {
              b.dispose()
            } finally {
              a.dispose()
            }
          }
        }
      }
    })
    blurred = reserve(id, 'composite-bloom', bloomSize, 'after-main')
  }
  return {
    draw() {
      // An invocation can target an arbitrary fractional source frame, or
      // repeat an identical frame. Its resource readiness is never reused.
      ledger.beginFrame(attempt++)
      ledger.draw('before-main')
      ledger.draw('after-main')
      return { scene: composite.read() as T, bloom: blurred?.read() as T | undefined }
    },
    dispose: () => ledger.dispose(),
    report: () => ledger.report()
  }
}
