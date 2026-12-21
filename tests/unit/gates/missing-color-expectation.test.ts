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

function runG20(opts: { regions: unknown[]; regionStats?: unknown[] }) {
  const ctx = {
    stage: 'P',
    plan: {
      compositionId: 'x',
      compositionWidth: 320,
      compositionHeight: 240,
      components: [{ instancePath: 'main', id: 'shot.x', version: '1.0.0', startFrame: 0, endFrame: 24 }],
      thresholds: DEFAULT_THRESHOLDS
    },
    project: { id: 'x', theme: { base: 'g20-fixture' }, thresholds: DEFAULT_THRESHOLDS },
    manifestSet: new Map([['shot.x@1.0.0', manifestOf(opts.regions)]]),
    root,
    packagedComponentRoot: colorThemeRoot,
    workDir: root,
    overrides: { forced: [], waivers: [], envDrift: false },
    regionStats: opts.regionStats,
    frameStats: [],
    artifact: { themeResolved: { id: 'g20-fixture', tokens: {} } },
    componentDirs: {}
  } as never
  return regionColorsGate.run(ctx) as Array<{ ruleId: string; status: string; current?: string }>
}

/**
 * 所有区域都标 notJudged 时 checked=0，判据没有输入。
 * 「什么都没判」不得以「判了 0 个区」的形式通过——那正是空判据。
 */
test('GT-G20-JUDGE-01 所有区域都 notJudged → 不得 pass（至少一个可判区）', () => {
  const vs = runG20({
    regions: [
      region({ id: 'a', expect: { kind: 'notJudged', reason: 'font metrics differ' } }),
      region({ id: 'b', expect: { kind: 'notJudged', reason: 'sparse overlay' } })
    ],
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

test('GR-G20-JUDGE-02 一个 notJudged + 一个已判区 → 通过，理由进留痕', () => {
  const vs = runG20({
    regions: [region({ id: 'a', expect: { kind: 'notJudged', reason: 'font metrics differ' } }), region({ id: 'b' })],
    regionStats: [
      {
        key: JSON.stringify(['main', 'b']),
        worstFrame: 0,
        worstRatio: 0,
        worstMeanDelta: 0,
        framesJudged: 24,
        minMeanLuma: 0,
        framesWithContent: 2,
        maxPixelLuma: 30
      }
    ]
  })
  const ok = vs.find((v) => v.ruleId === 'G20/COL-OK')
  assert.ok(ok, JSON.stringify(vs))
  assert.match(String(ok?.current), /1 regions judged/)
  assert.match(String(ok?.current), /font metrics differ/)
})

test('GR-G20-JUDGE-03 组件没有声明任何采样区 → 不放宽也不误伤（无输入仍通过）', () => {
  const vs = runG20({ regions: [], regionStats: [] })
  assert.ok(
    vs.some((v) => v.ruleId === 'G20/COL-OK'),
    JSON.stringify(vs)
  )
})
