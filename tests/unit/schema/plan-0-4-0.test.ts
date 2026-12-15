import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { PLAN_VERSION, planSchema, readPlanStrict } from '@framegantry/schema'
import { readContractSnapshot } from '@framegantry/schema/contracts-io'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const component = (over: Record<string, unknown> = {}) => ({
  id: 'shot.a',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  startFrame: 0,
  endFrame: 24,
  parent: null,
  instancePath: 'root/children[0]',
  instanceSeed: 1,
  themeTokensUsed: [],
  manifestDigest: 'm',
  moduleDigest: 'b',
  acceptance: {},
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: false, deterministic: true },
  ...over
})

const plan = (components: unknown[], over: Record<string, unknown> = {}) => ({
  planVersion: PLAN_VERSION,
  sdkVersion: '0.1.1',
  fps: 24,
  compositionId: 'x',
  compositionWidth: 320,
  compositionHeight: 240,
  outputWidth: 320,
  outputHeight: 240,
  reproStrategy: 'none',
  durationFrames: 24,
  seed: 1,
  components,
  cuts: [],
  expectedBlack: [],
  frameAttribution: { kind: 'ranges', ranges: [] },
  thresholds: {},
  assets: [],
  envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
  renderMode: 'standard',
  gates: [],
  encodeSpec: {},
  envDrift: false,
  roundingLog: [],
  ...over
})

test('计划版本 0.4.0 接受可选 rect/nodeId，缺省保持既有布局', () => {
  assert.equal(PLAN_VERSION, '0.4.0')
  const none = planSchema.safeParse(plan([component()]))
  assert.equal(none.success, true, none.success ? '' : JSON.stringify(none.error.issues.slice(0, 3)))
  const withRect = planSchema.safeParse(plan([component({ rect: { x: 10, y: 20, w: 100, h: 50 }, nodeId: 'hero' })]))
  assert.equal(withRect.success, true, withRect.success ? '' : JSON.stringify(withRect.error.issues.slice(0, 3)))
})

test('非法 rect 与非字符串 nodeId 不得静默接受', () => {
  for (const bad of [
    { x: 0, y: 0, w: 0, h: 10 },
    { x: 0, y: 0, w: -5, h: 10 },
    { x: 0, y: 0, w: 10 },
    { x: 0, y: 0, w: 10, h: 10, z: 3 },
    { x: '0', y: 0, w: 10, h: 10 }
  ]) {
    const r = planSchema.safeParse(plan([component({ rect: bad })]))
    assert.equal(r.success, false, JSON.stringify(bad))
  }
  const badNode = planSchema.safeParse(plan([component({ nodeId: 42 })]))
  assert.equal(badNode.success, false)
})

test('非当前计划版本由 schema 和严格读取同时拒绝', () => {
  const wrong = plan([component()], { planVersion: '0.3.0' })
  assert.equal(planSchema.safeParse(wrong).success, false)
  assert.throws(
    () => readPlanStrict(JSON.stringify(wrong)),
    (err: Error & { reason?: string }) => err.reason === 'E_PLAN_VERSION_UNSUPPORTED'
  )
})

test('冻结快照绑定当前版本并登记组件级结果引用', () => {
  const snap = readContractSnapshot(root, 'plan')
  assert.equal(snap.version, PLAN_VERSION)
  assert.equal(snap.fields.includes('rect'), false)
  assert.ok(snap.fields.includes('components'))
  assert.ok(snap.fields.includes('components[].resultRefs{}.resultName'))
})
