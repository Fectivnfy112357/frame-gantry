import test from 'node:test'
import assert from 'node:assert/strict'
import { parseRenderCounts } from '@framegantry/runtime'

/**
 * UT-RT-03（Phase D 的首个红测）：DET-007 的调用计数通道。
 * 判据：没有哨兵行 = 没有观测通道（null），不得当成 0 次；同一实例多行取最后一条。
 */
test('UT-RT-03 解析 __renderSdk:render-count：无通道返回 null，多行取最后一条', () => {
  const log = [
    '[INFO] Browser launched (HeadlessChrome/158.0.8127.88, screenshot)',
    '__renderSdk:render-count {"instance":"main","draws":1,"renders":1}',
    'noise',
    '__renderSdk:render-count {"instance":"main","draws":2,"renders":2}',
    '__renderSdk:render-count {"instance":"overlay","draws":2,"renders":1}'
  ].join('\n')
  const parsed = parseRenderCounts(log)
  assert.ok(parsed, 'channel present')
  assert.deepEqual(parsed!['main'], { instance: 'main', draws: 2, renders: 2 })
  assert.deepEqual(parsed!['overlay'], { instance: 'overlay', draws: 2, renders: 1 })

  assert.equal(parseRenderCounts('no channel here'), null)
  assert.equal(parseRenderCounts(''), null)
  // 通道在但全是坏行：返回空表（通道缺失才是 null）。两种都不会让门禁判 pass。
  const truncated = '__renderSdk:render-count {"instance":"main","dra'
  assert.deepEqual(parseRenderCounts(truncated), {})
  const mixed = truncated + '\n__renderSdk:render-count {"instance":"b","draws":1,"renders":1}'
  assert.deepEqual(parseRenderCounts(mixed)!['b'], { instance: 'b', draws: 1, renders: 1 })
})
