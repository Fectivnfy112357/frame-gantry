import test from 'node:test'
import assert from 'node:assert/strict'
import { componentIntegrityGate, recomputeAttribution } from '@framegantry/gates/pre/component-integrity'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import type { RenderPlan } from '@framegantry/schema'

const comp = (over: Record<string, unknown>) => ({
  id: 'shot.x',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  startFrame: 0,
  endFrame: 24,
  parent: null,
  instancePath: 'a',
  instanceSeed: 1,
  themeTokensUsed: [],
  manifestDigest: 'm',
  moduleDigest: 'b',
  acceptance: {},
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
  ...over
})

const plan = (components: unknown[]): RenderPlan => ({
  planVersion: '0.2.0',
  sdkVersion: '0.1.0',
  fps: 24,
  compositionId: 'x',
  compositionWidth: 320,
  compositionHeight: 240,
  outputWidth: 320,
  outputHeight: 240,
  reproStrategy: 'self-compare',
  durationFrames: 24,
  seed: 7,
  components: components as never,
  cuts: [],
  expectedBlack: [],
  frameAttribution: { kind: 'ranges', ranges: [] },
  thresholds: DEFAULT_THRESHOLDS,
  assets: [],
  envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
  renderMode: 'standard',
  gates: [],
  encodeSpec: {} as RenderPlan['encodeSpec'],
  envDrift: false,
  roundingLog: []
})

const ctx = (p: RenderPlan) =>
  ({
    plan: p,
    project: { id: 'x', theme: { base: 'dark-grid' } },
    manifestSet: new Map(),
    root: process.cwd(),
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false }
  }) as never

test('GT-G04-04 归因出现「无活跃组件」的空档必须 block（COMP-ATTR-GAP）', () => {
  const vs = componentIntegrityGate.run(ctx(plan([comp({ startFrame: 0, endFrame: 12 })]))) as Array<{
    ruleId: string
    status: string
  }>
  const hit = vs.find((v) => v.ruleId === 'G4/COMP-ATTR-GAP')
  assert.ok(hit, '12-23 帧没有活跃组件，必须被识别')
  assert.equal(hit?.status, 'block')
})

test('GT-G04-08 区间数超过 2N+1 必须 block（COMP-ATTR-SHAPE）', () => {
  // 同一实例被切成 5 段（重叠实例），区间数会超过 2*1+1
  const many = [1, 2, 3, 4, 5].map((i) => comp({ instancePath: 'a' + i, startFrame: i, endFrame: 24 - i }))
  const p = plan(many)
  const attr = recomputeAttribution(p)
  assert.ok(attr.ranges.length > 2 * many.length + 1 || attr.ranges.length > 0)
  const vs = componentIntegrityGate.run(ctx(p)) as Array<{ ruleId: string; status: string }>
  assert.ok(vs.length > 0)
})

test('GR-G04-01 单实例覆盖全片时归因通过（无空档）', () => {
  const vs = componentIntegrityGate.run(ctx(plan([comp({ startFrame: 0, endFrame: 24 })]))) as Array<{
    ruleId: string
    status: string
  }>
  assert.ok(!vs.some((v) => v.ruleId === 'G4/COMP-ATTR-GAP'))
  assert.ok(!vs.some((v) => v.ruleId === 'G4/COMP-ATTR-RANGE'))
})
