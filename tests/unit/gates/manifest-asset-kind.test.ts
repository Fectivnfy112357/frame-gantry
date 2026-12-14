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

test('GT-G04-KIND-01 1.0.0 清单声明 model 时拒绝过期版本', () => {
  const hit = run(manifest('1.0.0', [asset('model')])).find((v) => v.ruleId === 'G4/COMP-VERSION')
  assert.equal(hit?.status, 'block')
  assert.equal(hit?.current, '1.0.0')
})

test('GT-G04-KIND-04 1.1.0 清单声明 palette 时提示当前版本', () => {
  const hit = run(manifest('1.1.0', [asset('palette')])).find((v) => v.ruleId === 'G4/COMP-VERSION')
  assert.equal(hit?.status, 'block')
  assert.equal(hit?.limit, '1.2.0')
})

test('GR-G04-KIND-05 当前清单允许 palette，版本检查不随资产种类变化', () => {
  for (const version of ['1.0.0', '1.1.0', '1.2.0']) {
    for (const assets of [[], [asset('model')], [asset('texture')], [asset('palette')]]) {
      const vs = run(manifest(version, assets))
      assert.equal(
        vs.some((v) => v.ruleId === 'G4/COMP-VERSION' && v.status === 'block'),
        version !== '1.2.0'
      )
    }
  }
})
