import test from 'node:test'
import assert from 'node:assert/strict'
import { componentIntegrityGate } from '@framegantry/gates/pre/component-integrity'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import type { RenderPlan } from '@framegantry/schema'

const asset = (kind: string) => ({
  path: 'assets/x.glb',
  sha256: 'a'.repeat(64),
  bytes: 1,
  required: true,
  kind
})

const manifest = (manifestVersion: string, assets: unknown[]) => ({
  manifestVersion,
  id: 'shot.x',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'three',
  inputs: [],
  children: null,
  themeTokens: { consumes: [], optional: [] },
  assets,
  license: null,
  timing: {},
  randomness: { usesSeed: false },
  acceptance: {},
  capabilities: { requiresWebGL: true, requiresThree: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {}
})

const comp = {
  id: 'shot.x',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'three',
  startFrame: 0,
  endFrame: 24,
  parent: null,
  instancePath: 'a',
  instanceSeed: 1,
  themeTokensUsed: [],
  manifestDigest: 'm',
  moduleDigest: 'b',
  acceptance: {},
  capabilities: { requiresWebGL: true, requiresThree: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true }
}

const plan: RenderPlan = {
  planVersion: '0.2.0',
  sdkVersion: '0.1.0',
  fps: 24,
  compositionId: 'x',
  compositionWidth: 320,
  compositionHeight: 240,
  outputWidth: 320,
  outputHeight: 240,
  reproStrategy: 'none',
  durationFrames: 24,
  seed: 7,
  components: [comp] as never,
  cuts: [],
  expectedBlack: [],
  frameAttribution: { kind: 'ranges', ranges: [] },
  thresholds: DEFAULT_THRESHOLDS,
  assets: [],
  envRequirement: { requiresWebGL: true, requiresThree: true, requiresPixi: false, browserPathVar: 'none' },
  renderMode: 'standard',
  gates: ['G4'],
  encodeSpec: {} as RenderPlan['encodeSpec'],
  envDrift: false,
  roundingLog: []
}

const run = (m: ReturnType<typeof manifest>) =>
  componentIntegrityGate.run({
    plan,
    project: { id: 'x', theme: { base: 'dark-grid' } },
    manifestSet: new Map([['shot.x@1.0.0', m]]),
    root: process.cwd(),
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false }
  } as never) as Array<{ ruleId: string; status: string; current?: string; limit?: string }>

/**
 *「拒绝：旧版本清单声明新类型 → 拒绝（不能静默当其它）」。
 * kind 是 1.1.0 引入的字段：1.0.0 的清单里出现 kind 必须阻断，而不是当作兼容。
 */
test('GT-G04-KIND-01 1.0.0 清单声明 kind → 阻断', () => {
  const vs = run(manifest('1.0.0', [asset('model')]))
  const hit = vs.find((v) => v.ruleId === 'G4/COMP-VERSION-NEWTYPE')
  assert.ok(hit, JSON.stringify(vs))
  assert.equal(hit?.status, 'block')
  assert.match(String(hit?.current), /1\.0\.0/)
})

test('GR-G04-KIND-02 1.1.0 清单声明 kind → 不触发新判据', () => {
  const vs = run(manifest('1.1.0', [asset('model')]))
  assert.deepEqual(
    vs.filter((v) => v.ruleId === 'G4/COMP-VERSION-NEWTYPE'),
    [],
    JSON.stringify(vs)
  )
})

/** 新 kind 的版本栅栏：1.1.0 清单声明 1.2.0 才引入的 kind 必须阻断，不得静默复用旧清单。 */
test('GT-G04-KIND-04 1.1.0 清单声明 palette（1.2.0 引入）→ 阻断，且消息写出该 kind 的引入版本', () => {
  const vs = run(manifest('1.1.0', [asset('palette')]))
  const hit = vs.find((v) => v.ruleId === 'G4/COMP-VERSION-NEWTYPE')
  assert.ok(hit, JSON.stringify(vs))
  assert.equal(hit?.status, 'block')
  assert.match(String(hit?.current), /palette/)
  assert.match(String(hit?.limit), /1\.2\.0/)
})

test('GR-G04-KIND-05 1.2.0 清单声明 palette → 不触发（版本到位）', () => {
  const vs = run(manifest('1.2.0', [asset('palette')]))
  assert.deepEqual(
    vs.filter((v) => v.ruleId === 'G4/COMP-VERSION-NEWTYPE'),
    [],
    JSON.stringify(vs)
  )
})

test('GR-G04-KIND-06 栅栏不是一刀切：1.1.0 清单声明旧 kind（texture）仍不触发', () => {
  const vs = run(manifest('1.1.0', [asset('texture')]))
  assert.deepEqual(
    vs.filter((v) => v.ruleId === 'G4/COMP-VERSION-NEWTYPE'),
    [],
    JSON.stringify(vs)
  )
})

test('GR-G04-KIND-03 1.0.0 清单没有资产 → 不触发（没有声明新类型）', () => {
  const vs = run(manifest('1.0.0', []))
  assert.deepEqual(
    vs.filter((v) => v.ruleId === 'G4/COMP-VERSION-NEWTYPE'),
    [],
    JSON.stringify(vs)
  )
})
