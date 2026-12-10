import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { PLAN_VERSION, migratePlan, planSchema, readPlanStrict, findPlanMigrationPath } from '@framegantry/schema'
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
  planVersion: '0.2.0',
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

test('UT-SCHEMA-PLAN13-01 planVersion 0.3.0；rect/nodeId 可选，缺省即「整帧 + 无按节点寻址」', () => {
  assert.equal(PLAN_VERSION, '0.3.0')
  const none = planSchema.safeParse(plan([component()]))
  assert.equal(none.success, true, none.success ? '' : JSON.stringify(none.error.issues.slice(0, 3)))
  const withRect = planSchema.safeParse(plan([component({ rect: { x: 10, y: 20, w: 100, h: 50 }, nodeId: 'hero' })]))
  assert.equal(withRect.success, true, withRect.success ? '' : JSON.stringify(withRect.error.issues.slice(0, 3)))
})

test('GT-SCHEMA-PLAN13-01 反例：rect 形态非法、nodeId 非字符串一律拒绝（不得静默当整帧）', () => {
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

test('CT-SCHEMA-PLAN13-01 0.2.0 → 0.3.0 迁移：整份升版本，组件不补 rect（缺省语义）', () => {
  const out = migratePlan(plan([component()]))
  assert.equal(out.plan.planVersion, PLAN_VERSION)
  assert.deepEqual(
    out.migrations.map((m) => m.from + '->' + m.to),
    ['0.2.0->0.3.0']
  )
  const comps = out.plan.components as Array<Record<string, unknown>>
  assert.equal(comps[0]?.rect, undefined, '缺省不写字段：语义是整帧，写 {0,0,w,h} 会把缺省固化成值')
  assert.equal(comps[0]?.nodeId, undefined)
  assert.equal(planSchema.safeParse(out.plan).success, true)
})

test('CT-SCHEMA-PLAN13-02 0.1.0 旧 plan 两跳迁到 0.3.0（迁移链不因新增一跳而断）', () => {
  const path = findPlanMigrationPath('0.1.0')
  assert.deepEqual(
    path?.map((m) => m.from + '->' + m.to),
    ['0.1.0->0.2.0', '0.2.0->0.3.0']
  )
})

test('GT-SCHEMA-PLAN13-02 反例：0.2.0 的 plan 直接严格读仍被拒（必须显式迁移）', () => {
  assert.throws(
    () => readPlanStrict(JSON.stringify(plan([component()]))),
    (err: Error & { reason?: string }) => err.reason === 'E_PLAN_VERSION_REQUIRES_MIGRATION'
  )
})

test('UT-SCHEMA-PLAN13-02 冻结快照：版本 0.3.0，顶层字段集合不变（rect/nodeId 在组件级）', () => {
  const snap = readContractSnapshot(root, 'plan')
  assert.equal(snap.version, PLAN_VERSION)
  assert.equal(snap.fields.includes('rect'), false)
  assert.ok(snap.fields.includes('components'))
})
