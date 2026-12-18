import test from 'node:test'
import assert from 'node:assert/strict'
import { createChannelLedger } from '../../packages/engine/compiler/src/adapters/channel-ledger.ts'
import { bindPostTargets } from '../../packages/engine/compiler/src/adapters/post-targets.ts'

test('失败的半分辨率分配释放已创建成员，原尺寸主目标仍可完成下次真实绘制', () => {
  const events: string[] = []
  const main = { width: 13, height: 11 }
  const bloom = { width: 6, height: 5 }
  let count = 0
  let injected = false
  let emits = true
  const ledger = createChannelLedger()
  const chain = bindPostTargets({
    ledger,
    instance: '/shot',
    size: main,
    bloomSize: bloom,
    needsDepth: true,
    allocate(size, depth) {
      const id = String(++count)
      if (id === '3' && !injected) {
        injected = true
        throw new Error('attachment allocation failed')
      }
      events.push('allocate:' + id + ':' + size.width + 'x' + size.height + ':' + depth)
      return {
        texture: id,
        depthTexture: depth ? 'depth:' + id : undefined,
        dispose() {
          events.push('dispose:' + id)
        }
      }
    },
    drawScene(target) {
      events.push('scene:' + target.texture)
    },
    hasBloomSource: () => emits,
    drawBloom({ a, b }) {
      events.push('bloom:' + [a.texture, b.texture].join('/'))
    }
  })
  assert.deepEqual(events, [])
  const mainReport = () => ledger.report().find(({ id }) => id === '/shot/scene-color')!
  assert.deepEqual(mainReport().readers, ['/shot/composite'])
  assert.equal(mainReport().creations, 0)
  ledger.beginFrame(0)
  assert.throws(() => chain.draw(), /attachment allocation failed/)
  assert.deepEqual(events, ['allocate:1:13x11:true', 'scene:1', 'allocate:2:6x5:false', 'dispose:2'])
  ledger.beginFrame(1)
  const adopted = chain.draw()
  assert.equal(adopted.scene.texture, '1')
  assert.equal(adopted.scene.depthTexture, 'depth:1')
  assert.equal(adopted.bloom?.texture, '4')
  assert.equal(mainReport().creations, 1)
  assert.equal(mainReport().draws, 2)
  assert.deepEqual(events.slice(-4), ['scene:1', 'allocate:4:6x5:false', 'allocate:5:6x5:false', 'bloom:4/5'])
  emits = false
  ledger.beginFrame(2)
  assert.equal(chain.draw().bloom, undefined)
  assert.deepEqual(events.slice(-3), ['scene:1', 'dispose:5', 'dispose:4'])
  emits = true
  ledger.beginFrame(3)
  assert.equal(chain.draw().bloom?.texture, '6')
  ledger.dispose()
  ledger.dispose()
  assert.deepEqual(events.slice(-3), ['dispose:1', 'dispose:7', 'dispose:6'])
  assert.equal(mainReport().releases, 1)
})
