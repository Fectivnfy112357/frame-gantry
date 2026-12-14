import test from 'node:test'
import assert from 'node:assert/strict'
import { segmentReuseVerdict } from '@framegantry/runtime'

const device = { chromeVersion: '158', browserPath: '/chrome', renderer: 'test-gpu' }
const facts = {
  layerPlanDigest: null,
  renderer: device.renderer,
  env: {
    gpuModeObserved: 'hardware',
    chromeVersion: device.chromeVersion,
    browserPath: device.browserPath,
    captureModeActual: 'screenshot'
  }
}
const base = { device, layerPlanDigest: null, planDigest: 'plan-a', credentialDigest: 'cred-a', frames: 4, present: 4 }

test('UT 分片续用判据：凭据摘要不同即不续用，缺凭据摘要不续用（旧段元数据）', () => {
  assert.deepEqual(
    segmentReuseVerdict({ ...base, meta: { planDigest: 'plan-a', credentialDigest: 'cred-a', frames: 4, ...facts } }),
    {
      reuse: true,
      reason: 'fresh'
    }
  )

  for (const overrides of [
    { env: {} },
    { renderer: 'other' },
    { env: { ...facts.env, gpuModeObserved: 'software' } },
    { layerPlanDigest: 'mismatch' }
  ]) {
    assert.equal(segmentReuseVerdict({ ...base, meta: { ...base, ...facts, ...overrides } }).reuse, false)
  }
  // 换了编译产物：计划摘要相同但凭据不同 → 不续用（这不是「同一份捕获」）
  assert.deepEqual(
    segmentReuseVerdict({ ...base, meta: { planDigest: 'plan-a', credentialDigest: 'cred-b', frames: 4, ...facts } }),
    { reuse: false, reason: 'credential' }
  )

  // 旧版段元数据没有凭据摘要：不续用，重渲而不是把来历不明的帧当成功
  assert.deepEqual(segmentReuseVerdict({ ...base, meta: { planDigest: 'plan-a', frames: 4, ...facts } }), {
    reuse: false,
    reason: 'credential'
  })

  assert.deepEqual(segmentReuseVerdict({ ...base, meta: null }), { reuse: false, reason: 'no-meta' })
  assert.deepEqual(
    segmentReuseVerdict({ ...base, meta: { planDigest: 'other', credentialDigest: 'cred-a', frames: 4, ...facts } }),
    {
      reuse: false,
      reason: 'plan-digest'
    }
  )
  assert.deepEqual(
    segmentReuseVerdict({
      ...base,
      present: 3,
      meta: { planDigest: 'plan-a', credentialDigest: 'cred-a', frames: 4, ...facts }
    }),
    { reuse: false, reason: 'frames' }
  )
  assert.deepEqual(
    segmentReuseVerdict({ ...base, meta: { planDigest: 'plan-a', credentialDigest: 'cred-a', frames: 4 } }),
    { reuse: false, reason: 'env' }
  )
})
