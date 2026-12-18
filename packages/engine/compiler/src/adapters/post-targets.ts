import type { createChannelLedger } from './channel-ledger.ts'

type Extent = Readonly<{ width: number; height: number }>
type Target = { texture: unknown; depthTexture?: unknown; dispose(): void }
type Pair<T> = { a: T; b: T }

/** Render targets owned by the post consumers, not by individual passes. */
export function bindPostTargets<T extends Target>(input: {
  ledger: ReturnType<typeof createChannelLedger>
  instance: string
  size: Extent
  bloomSize?: Extent
  allocate(size: Extent, depth: boolean): T
  needsDepth: boolean
  drawScene(target: T): void
  hasBloomSource(): boolean
  drawBloom(pair: Pair<T>): void
}) {
  const { ledger, instance, size, bloomSize, allocate, needsDepth, drawScene, hasBloomSource, drawBloom } = input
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
  const bloomId = instance + '/bloom-targets'
  let blurred: ReturnType<typeof reserve> | undefined
  if (bloomSize) {
    ledger.register(bloomId, {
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
          draw: () => drawBloom(pair),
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
  }
  return {
    draw() {
      ledger.draw('before-main')
      if (bloomSize && hasBloomSource()) {
        blurred ??= reserve(bloomId, 'composite-bloom', bloomSize, 'after-main')
        ledger.draw('after-main')
      } else if (blurred) {
        blurred = undefined
        ledger.release(instance + '/composite-bloom')
      }
      return { scene: composite.read() as T, bloom: blurred ? (blurred.read() as T) : undefined }
    }
  }
}
