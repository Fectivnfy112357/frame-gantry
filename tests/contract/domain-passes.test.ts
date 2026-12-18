import test from 'node:test'
import assert from 'node:assert/strict'
import { createChannelLedger, type ChannelRequest } from '../../packages/engine/compiler/src/adapters/channel-ledger.ts'

const request: ChannelRequest = {
  channel: 'pass.color',
  id: 'mirror',
  reader: 'left/deck/uReflection',
  size: { width: 640, height: 360, pixelRatio: 1 },
  colorSpace: 'linear-bt709',
  order: 'before-main',
  lifetime: 'instance'
}

function ledger() {
  const l = createChannelLedger()
  let attempts = 0
  let released = 0
  const target = { kind: 'mirror-target' }
  l.register('mirror', {
    channels: ['pass.color', 'pass.viewProjection'],
    order: 'before-main',
    create: () => ({
      draw() {
        attempts++
      },
      value(channel) {
        return channel === 'pass.color' ? target : 'committed-view-matrix'
      },
      dispose() {
        released++
      }
    })
  })
  return { l, target, stats: () => ({ attempts, released }) }
}

test('disabled producer creates nothing, actual consumers share one target until final release', () => {
  const { l, target, stats } = ledger()
  l.beginFrame(0)
  l.draw('before-main')
  assert.deepEqual(stats(), { attempts: 0, released: 0 })
  assert.equal(l.report()[0]?.creations, 0)
  const a = l.request(request)
  const b = l.request({ ...request, reader: 'right/deck/uReflection' })
  const m = l.request({ ...request, channel: 'pass.viewProjection' })
  l.beginFrame(1)
  assert.throws(() => a.read(), /before-main completed/)
  l.draw('before-main')
  assert.equal(a.read(), target)
  assert.equal(b.read(), target)
  assert.equal(m.read(), 'committed-view-matrix')
  assert.deepEqual(stats(), { attempts: 1, released: 0 })
  assert.equal(l.report()[0]?.creations, 1)
  l.release(request.reader)
  assert.throws(() => a.read(), /read after release/)
  assert.throws(() => m.read(), /read after release/)
  assert.equal(b.read(), target)
  l.release('right/deck/uReflection')
  assert.deepEqual(stats(), { attempts: 1, released: 1 })
  assert.throws(() => b.read(), /read after release/)
  assert.equal(l.report()[0]?.created, false)
  assert.equal(l.report()[0]?.releases, 1)
})

test('conflicting order and dimensions name both readers; refraction without publisher is rejected', () => {
  const { l } = ledger()
  l.request(request)
  assert.throws(
    () => l.request({ ...request, reader: 'other/uR', order: 'after-main' }),
    /other\/uR.*after-main.*left\/deck\/uReflection.*before-main/
  )
  assert.throws(
    () => l.request({ ...request, reader: 'other/uR', size: { width: 2, height: 2, pixelRatio: 1 } }),
    /other\/uR.*left\/deck\/uReflection/
  )
  assert.throws(() => l.request({ ...request, channel: 'pass.refraction' }), /no producer for pass.refraction/)
})

test('frame-owned target releases at the next frame and fault skips readiness', () => {
  const l = createChannelLedger()
  let drop = 0
  l.register('target', {
    channels: ['post.target'],
    order: 'after-main',
    create() {
      return {
        draw(frame) {
          if (frame === 2) throw new Error('allocator witness')
        },
        value: () => 42,
        dispose() {
          drop++
        }
      }
    }
  })
  const target = l.request({ ...request, id: 'target', channel: 'post.target', order: 'after-main', lifetime: 'frame' })
  l.beginFrame(1)
  assert.throws(() => l.draw('after-main'), /invalid or duplicate draw phase/)
  l.draw('before-main')
  l.draw('after-main')
  assert.equal(target.read(), 42)
  l.beginFrame(2)
  assert.equal(drop, 1)
  l.draw('before-main')
  assert.throws(() => l.draw('after-main'), /allocator witness/)
  assert.throws(() => target.read(), /before after-main completed/)
  l.dispose()
  assert.equal(drop, 2)
})

test('a retained publisher only exposes channels drawn and still leased in this sample', () => {
  const { l, target } = ledger()
  const matrix = l.request({ ...request, reader: 'matrix', channel: 'pass.viewProjection' })
  l.beginFrame(0)
  l.draw('before-main')
  const late = l.request(request)
  assert.throws(() => late.read(), /not ready in this draw/)
  assert.equal(matrix.read(), 'committed-view-matrix')
  l.beginFrame(1)
  l.draw('before-main')
  assert.equal(late.read(), target)
  l.release(request.reader)
  const renewed = l.request(request)
  assert.throws(() => renewed.read(), /not ready in this draw/)
  assert.equal(matrix.read(), 'committed-view-matrix')
  l.beginFrame(2)
  l.draw('before-main')
  assert.equal(renewed.read(), target)
})
