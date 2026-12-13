import test from 'node:test'
import assert from 'node:assert/strict'
import { assertPageReady } from '../../../packages/engine/runtime/src/page-failure.ts'

test('只在宿主明确记录就绪失败时拒绝捕获，保留完整或截断的失败原因', () => {
  const path = 'render.log'
  assert.doesNotThrow(() =>
    assertPageReady('[Browser:INFO] demo __renderSdk:ready-failed []\n[Browser:ERROR] mount failed', path)
  )
  const prefix = '[Browser:ERROR] __renderSdk:ready-failed '
  assert.throws(() => assertPageReady(prefix + '["asset failed"]', path), {
    code: 'E_PAGE_READY',
    cause: ['asset failed'],
    logPath: path
  })
  assert.throws(() => assertPageReady(prefix + '["asset', path), { code: 'E_PAGE_READY', cause: '["asset' })
})
