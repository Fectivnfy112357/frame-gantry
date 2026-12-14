import test from 'node:test'
import assert from 'node:assert/strict'
import { componentPublicationGate } from '@framegantry/gates/publish/component-publication'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const region = (id: string, expect: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  id,
  frames: 'all',
  rect: { x: 10, y: 10, width: 40, height: 40 },
  expect,
  ...over
})

const manifestOf = (regions: unknown[], over: Record<string, unknown> = {}) => ({
  manifestVersion: '1.2.0',
  id: 'shot.x',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'three',
  inputs: [],
  children: null,
  themeTokens: { consumes: [], optional: [] },
  assets: [],
  license: null,
  timing: {},
  randomness: { usesSeed: false },
  acceptance: { colorDeviation: { space: 'srgb', metric: 'maxChannelDelta', sampleRegions: regions } },
  capabilities: { requiresWebGL: true, requiresThree: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {},
  ...over
})

const plan = {
  compositionId: 'x',
  compositionWidth: 320,
  compositionHeight: 240,
  components: [{ id: 'shot.x', version: '1.0.0', startFrame: 0, endFrame: 24 }],
  thresholds: DEFAULT_THRESHOLDS
}

const acceptanceVerdicts = (regions: unknown[]) => {
  const m = manifestOf(regions)
  const vs = componentPublicationGate.run({
    stage: 'PUB',
    plan,
    project: { id: 'x', theme: { base: 'dark-grid' } },
    manifestSet: new Map([['shot.x@1.0.0', m]]),
    root: '/nonexistent-root',
    workDir: '/nonexistent-root',
    overrides: { forced: [], waivers: [], envDrift: false },
    componentDirs: {},
    artifact: { themeResolved: { id: 'dark-grid', tokens: {} } },
    publish: { baseline: { available: false }, contractTests: [], bundleInputs: {} }
  } as never) as Array<{ ruleId: string; status: string; current?: string; field?: string }>
  // 只关心验收类型这一族裁决：其它子判据（索引/基准/契约报告）不参与本文件断言
  return vs.filter((v) => v.ruleId === 'G25/PUB-ACCEPTANCE' || v.ruleId === 'G25/PUB-MANIFEST')
}

/**
 *组件入库的验收类型从「只认纯色区」扩到 纯色 / 效果 / 不判 三种。
 * 判据：effect 与 notJudged 不再被记 needs-threshold（它们不需要色差阈值）；
 * ramp / palette 仍缺数值 → 仍 needs-threshold（不得趁机放行）。
 */
test('GR-G25-ACCEPTANCE effect 区不再走 needs-threshold', () => {
  const vs = acceptanceVerdicts([region('glow', { kind: 'effect' })])
  assert.deepEqual(vs, [], JSON.stringify(vs))
})

test('GR-G25-ACCEPTANCE notJudged 区（带理由）不再走 needs-threshold', () => {
  const vs = acceptanceVerdicts([region('hud', { kind: 'notJudged', reason: 'font rendering differs per platform' })])
  assert.deepEqual(vs, [], JSON.stringify(vs))
})

test('GN-G25-ACCEPTANCE notJudged 无理由 → 仍然阻断', () => {
  const vs = acceptanceVerdicts([region('hud', { kind: 'notJudged' })])
  assert.ok(
    vs.some((v) => v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GN-G25-ACCEPTANCE ramp / palette 仍然 needs-threshold（色差未裁）', () => {
  for (const expect of [
    { kind: 'ramp', from: 'color.surface', to: 'color.accent' },
    { kind: 'palette', tokens: ['color.surface', 'color.accent'] }
  ]) {
    const vs = acceptanceVerdicts([region('grad', expect)])
    assert.ok(
      vs.some((v) => v.status === 'needs-threshold'),
      JSON.stringify(vs)
    )
  }
})

test('GR-G25-ACCEPTANCE solid 与 effect 混排：只判各自需要的阈值', () => {
  const vs = acceptanceVerdicts([
    region('field', { kind: 'solid', token: 'color.surface' }),
    region('glow', { kind: 'effect' })
  ])
  assert.deepEqual(vs, [], JSON.stringify(vs))
})
