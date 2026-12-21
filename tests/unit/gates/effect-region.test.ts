import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { regionColorsGate } from '@framegantry/gates/post/region-colors'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const colorThemeRoot = fileURLToPath(new URL('../../fixtures/gates/region-colors/theme-root/', import.meta.url))

const root = fileURLToPath(new URL('../../../', import.meta.url))

const manifestOf = (sampleRegions: unknown[]) => ({
  manifestVersion: '1.2.0',
  id: 'shot.x',
  version: '1.0.0',
  acceptance: { colorDeviation: { space: 'srgb', metric: 'maxChannelDelta', sampleRegions } }
})

const region = (over: Record<string, unknown> = {}) => ({
  id: 'glow',
  frames: 'all',
  rect: { x: 40, y: 30, width: 80, height: 60 },
  expect: { kind: 'effect' },
  ...over
})

function runG20(opts: {
  regions: unknown[]
  regionStats?: unknown[]
  frameStats?: unknown[]
  compositionWidth?: number
  compositionHeight?: number
}) {
  const plan = {
    compositionId: 'x',
    compositionWidth: opts.compositionWidth ?? 320,
    compositionHeight: opts.compositionHeight ?? 240,
    components: [{ instancePath: 'main', id: 'shot.x', version: '1.0.0', startFrame: 0, endFrame: 24 }],
    thresholds: DEFAULT_THRESHOLDS
  }
  const ctx = {
    stage: 'P',
    plan,
    project: { id: 'x', theme: { base: 'g20-fixture' }, thresholds: DEFAULT_THRESHOLDS },
    manifestSet: new Map([['shot.x@1.0.0', manifestOf(opts.regions)]]),
    root,
    packagedComponentRoot: colorThemeRoot,
    workDir: root,
    overrides: { forced: [], waivers: [], envDrift: false },
    regionStats: opts.regionStats,
    frameStats: opts.frameStats ?? [],
    artifact: { themeResolved: { id: 'g20-fixture', tokens: {} } },
    componentDirs: {}
  } as never
  return regionColorsGate.run(ctx) as Array<{ ruleId: string; status: string; current?: string; limit?: string }>
}

const agg = (over: Record<string, unknown> = {}) => ({
  key: JSON.stringify(['main', 'glow']),
  worstFrame: 0,
  worstRatio: 0,
  worstMeanDelta: 0,
  framesJudged: 24,
  minMeanLuma: 0,
  framesWithContent: 0,
  maxPixelLuma: 0,
  ...over
})

/**
 *效果区四条语义：
 *  ①「至少一帧」不收紧成「每一帧」（淡入 / 闪白合法）；
 *  ② 存在非黑像素，不用区域平均亮度（稀疏粒子不被误判为空）；
 *  ③ 区域必须完全落在合成内，采样帧集合必须非空；
 *  ④ 逐像素亮度阈值复用既有黑场亮度默认值（不新增常量）。
 */
test('GT-G20-EFFECT-01 GT-G20-04 采样帧内区域始终纯黑 → 阻断', () => {
  const vs = runG20({ regions: [region()], regionStats: [agg({ framesWithContent: 0, maxPixelLuma: 0 })] })
  assert.ok(
    vs.some((v) => v.ruleId === 'G20/COL-EFFECT-EMPTY' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GR-G20-EFFECT-02 只有一帧有非黑像素（淡入）→ 通过', () => {
  const vs = runG20({ regions: [region()], regionStats: [agg({ framesWithContent: 1, maxPixelLuma: 40 })] })
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
})

test('GR-G20-EFFECT-03 稀疏效果：平均亮度低但存在非黑像素 → 通过（不按均值判）', () => {
  const vs = runG20({
    regions: [region()],
    regionStats: [agg({ framesWithContent: 3, maxPixelLuma: 12, minMeanLuma: 0.2 })]
  })
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
})

test('GT-G20-EFFECT-04 区域越出合成边界 → 阻断（不得夹到边缘再判）', () => {
  const vs = runG20({
    regions: [region({ rect: { x: 300, y: 30, width: 80, height: 60 } })],
    regionStats: [agg({ framesWithContent: 2, maxPixelLuma: 30 })]
  })
  assert.ok(
    vs.some((v) => v.ruleId === 'G20/COL-EFFECT-BOUNDS' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G20-EFFECT-05 采样帧集合为空 → 无证据（不得默认通过，也不是阻断）', () => {
  const vs = runG20({ regions: [region({ frames: [] })], regionStats: [] })
  assert.ok(
    vs.some((v) => v.ruleId === 'G20/COL-NO-EVIDENCE' && v.status === 'needs-evidence'),
    JSON.stringify(vs)
  )
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
})

test('GN-G20-EFFECT-06 没有区域统计 → 无证据（不得当「没有内容」判死）', () => {
  const vs = runG20({ regions: [region()], regionStats: [] })
  assert.ok(
    vs.some((v) => v.ruleId === 'G20/COL-NO-EVIDENCE' && v.status === 'needs-evidence'),
    JSON.stringify(vs)
  )
})

test('GR-G20-EFFECT-07 极小区域 + 一点亮点 → 通过，但登记为已知盲区（现状如此）', () => {
  const vs = runG20({
    regions: [region({ rect: { x: 10, y: 10, width: 1, height: 1 } })],
    regionStats: [agg({ framesWithContent: 1, maxPixelLuma: 200 })]
  })
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
})

test('GT-G20-EFFECT-08 notJudged 的理由进留痕（不是静默跳过）', () => {
  // 至少一个可判区（新增判据）：全不判的形态见 missing-color-expectation.test.ts
  const vs = runG20({
    regions: [
      region({ id: 'hud', expect: { kind: 'notJudged', reason: 'platform font metrics differ' } }),
      region({ id: 'glow' })
    ],
    regionStats: [agg({ framesWithContent: 1, maxPixelLuma: 24 })]
  })
  const ok = vs.find((v) => v.ruleId === 'G20/COL-OK')
  assert.ok(ok, JSON.stringify(vs))
  assert.match(String(ok!.current ?? ''), /platform font metrics differ/)
})

test('GT-G20-EFFECT-09 全部区域 notJudged → 阻断（至少一个可判区）', () => {
  const vs = runG20({
    regions: [region({ id: 'hud', expect: { kind: 'notJudged', reason: 'platform font metrics differ' } })],
    regionStats: []
  })
  assert.ok(
    vs.some((v) => v.ruleId === 'G20/COL-NO-JUDGEABLE' && v.status === 'block'),
    JSON.stringify(vs)
  )
  assert.deepEqual(
    vs.filter((v) => v.ruleId === 'G20/COL-OK'),
    [],
    JSON.stringify(vs)
  )
})

test('GN-G20-03 未配置 palette 色差阈值时报 needs-threshold', () => {
  const vs = runG20({
    regions: [region({ expect: { kind: 'palette', tokens: ['raster.shadow', 'raster.mid', 'raster.light'] } })]
  })
  const candidate = vs.find((v) => v.ruleId === 'G20/COL-KIND-UNSUPPORTED')
  assert.equal(candidate?.status, 'needs-threshold', JSON.stringify(vs))
})

/** 夹具两侧：tests/fixtures/gates/region-colors/must-fail 必须被拦，must-pass 必须放行（数据不是装饰）。 */
test('GR/GT-G20-FIXTURES 效果区两侧夹具检查', async () => {
  const { readFileSync, readdirSync } = await import('node:fs')
  const { join } = await import('node:path')
  const fx = (p: string) => JSON.parse(readFileSync(join(root, 'tests/fixtures/gates/region-colors', p), 'utf8'))
  const runOne = (spec: {
    region: unknown
    regionStat: Record<string, unknown>
    composition: { width: number; height: number }
  }) =>
    runG20({
      regions: [spec.region],
      regionStats: [agg(spec.regionStat)],
      compositionWidth: spec.composition.width,
      compositionHeight: spec.composition.height
    })

  // 只取本设计新增的效果区夹具（同目录里还有 G20 早期的 region+token 形态，由 tests/gates 驱动）
  const effectFixtures = (sub: string) =>
    readdirSync(join(root, 'tests/fixtures/gates/region-colors', sub)).filter((n) => n.includes('effect'))
  for (const name of effectFixtures('must-fail')) {
    const vs = runOne(fx('must-fail/' + name))
    assert.ok(
      vs.some((v) => v.status === 'block'),
      'must-fail ' + name + ' 必须被拦: ' + JSON.stringify(vs)
    )
  }
  for (const name of effectFixtures('must-pass')) {
    const vs = runOne(fx('must-pass/' + name))
    assert.deepEqual(
      vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
      [],
      'must-pass ' + name + ' 不得被拦'
    )
  }
})
