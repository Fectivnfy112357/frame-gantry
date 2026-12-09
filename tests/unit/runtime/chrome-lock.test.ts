import test from 'node:test'
import assert from 'node:assert/strict'
import { LOCKED_VERSIONS } from '../../../packages/engine/runtime/src/chrome-lock.ts'
import { CAPTURE_BROWSER } from '../../../packages/engine/runtime/src/render-env.ts'

test('P3-4 LOCKED_VERSIONS.chrome 必须等于实际捕获浏览器版本（防止再锁成系统 Chrome）', () => {
  assert.equal(LOCKED_VERSIONS.chrome, CAPTURE_BROWSER.version)
})
