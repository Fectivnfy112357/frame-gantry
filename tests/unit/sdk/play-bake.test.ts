import test from 'node:test'
import assert from 'node:assert/strict'
import type { PlayDoc } from '@framegantry/schema'
import { compilePlayDocuments } from '@framegantry/scene3d'

const playDoc = (id: string, particleBudget = 4): PlayDoc => ({
  kind: 'play',
  id,
  schemaVersion: '1.0.0',
  variants: {},
  durationFrames: 24,
  fps: 24,
  rules: { gravity: 9.8, speed: 4 },
  spawn: { anchor: 'feet', count: 2, at: [1, 2, 3] },
  budget: { particles: particleBudget, entities: 2 }
})

test('UT-SDK-PLAY-01 PlayDoc 按 id 装配并把调用方粒子请求计入预算', () => {
  const doc = playDoc('play-a')
  const result = compilePlayDocuments(
    [doc],
    [
      { playDocId: 'play-a', id: 'dust', count: 2 },
      { playDocId: 'play-a', id: 'spark', count: 2 }
    ]
  )
  assert.equal(result.length, 1)
  assert.equal(result[0]?.particleCount, 4)
  assert.equal(result[0]?.spawns.length, 2)
  assert.deepEqual(compilePlayDocuments([doc], [{ playDocId: 'play-a', count: 4 }]), result)
})

test('UT-SDK-PLAY-02 多个 PlayDoc 独立核对各自预算', () => {
  const docs = [playDoc('play-a', 2), playDoc('play-b', 0)]
  const result = compilePlayDocuments(docs, [{ playDocId: 'play-a', count: 2 }])
  assert.deepEqual(
    result.map((item) => item.particleCount),
    [2, 0]
  )
})

test('UT-SDK-PLAY-03 粒子请求超出其 PlayDoc 预算时具名阻断', () => {
  assert.throws(
    () => compilePlayDocuments([playDoc('play-a')], [{ playDocId: 'play-a', count: 5 }]),
    (error: unknown) => (error as { code?: string }).code === 'E_GAME_BUDGET'
  )
})

test('UT-SDK-PLAY-04 未知 PlayDoc 引用与无效 PlayDoc 均 fail-closed', () => {
  assert.throws(
    () => compilePlayDocuments([playDoc('play-a')], [{ playDocId: 'missing', count: 1 }]),
    (error: unknown) => (error as { code?: string }).code === 'E_GAME_PARTICLE_DOC_REF'
  )
  const invalid = { ...playDoc('play-invalid'), budget: { entities: 2 } }
  assert.throws(
    () => compilePlayDocuments([invalid]),
    (error: unknown) => (error as { code?: string }).code === 'E_GAME_PLAY_DOC_SHAPE'
  )
})

test('UT-SDK-PLAY-05 粒子请求输入不是数组时 fail-closed', () => {
  assert.throws(
    () => compilePlayDocuments([playDoc('play-a')], null as never),
    (error: unknown) => (error as { code?: string }).code === 'E_GAME_PARTICLE_REQUESTS_SHAPE'
  )
})
