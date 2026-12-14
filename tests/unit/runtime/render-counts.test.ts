import test from 'node:test'
import assert from 'node:assert/strict'
import { parseRenderCounts } from '@framegantry/runtime'

/**
 * UT-RT-03：DET-007 的调用计数通道。
 * 判据：没有哨兵行 = 没有观测通道（null），不得当成 0 次；同一实例按绝对帧计数。
 */
test('UT-RT-03 解析 __renderSdk:render-count：无通道返回 null，多行按帧合并', () => {
  const log = [
    '[INFO] Browser launched (HeadlessChrome/158.0.8127.88, screenshot)',
    '__renderSdk:render-count {"instance":"main","frame":0,"draws":1,"renders":1}',
    'noise',
    '__renderSdk:render-count {"instance":"main","frame":1,"draws":2,"renders":2}',
    '__renderSdk:render-count {"instance":"overlay","frame":0,"draws":2,"renders":1}'
  ].join('\n')
  const parsed = parseRenderCounts(log)
  assert.ok(parsed, 'channel present')
  assert.deepEqual(parsed!['main'], { instance: 'main', frames: [0, 1], draws: 2, renders: 2 })
  assert.deepEqual(parsed!['overlay'], { instance: 'overlay', frames: [0], mismatchFrame: 0, draws: 1, renders: 0 })

  assert.equal(parseRenderCounts('no channel here'), null)
  assert.equal(parseRenderCounts(''), null)
  assert.deepEqual(parseRenderCounts('__renderSdk:render-count {"instance":"b","draws":1,"renders":1}'), {})
  // 通道在但全是坏行：返回空表（通道缺失才是 null）。两种都不会让门禁判 pass。
  const truncated = '__renderSdk:render-count {"instance":"main","dra'
  assert.deepEqual(parseRenderCounts(truncated), {})
  const mixed = truncated + '\n__renderSdk:render-count {"instance":"b","frame":1,"draws":1,"renders":1}'
  assert.deepEqual(parseRenderCounts(mixed)!['b'], { instance: 'b', frames: [1], draws: 1, renders: 1 })
})
