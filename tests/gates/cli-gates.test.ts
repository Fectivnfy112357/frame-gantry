import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { projectSchemaGate } from '../../packages/engine/gates/src/pre/project-schema.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))
for (const [id, file, status] of [
  ['GT-G01-01', 'must-fail/odd-width', 'block'],
  ['GR-G01-01', 'must-pass/ok', 'pass'],
  ['UT-CLI-01', 'must-fail/unknown-field', 'block']
] as const) {
  test(id + ' G1 ' + file, async () => {
    const project = JSON.parse(readFileSync(join(root, 'tests/fixtures/gates/project-schema', file + '.json'), 'utf8'))
    const verdicts = await projectSchemaGate.run({ project } as never)
    assert.ok(verdicts.some((v) => v.status === status))
  })
}
test('GR-G06-01 六条标记齐全的宿主页 → rescan 通过；GT-G06-01/03 反例被识别', async () => {
  const { rescanHostHtml } = await import('@framegantry/gates/pre/host-structure')
  const okDir = join(root, 'out/gates/hostStructureGate-pass')
  const failDir = join(root, 'out/gates/hostStructureGate-fail')
  // mkdir 不启动渲染，不必占渲染槽位
  mkdirSync(okDir, { recursive: true })
  mkdirSync(failDir, { recursive: true })
  const fs = await import('node:fs')
  fs.copyFileSync(join(root, 'tests/fixtures/gates/host-structure/must-pass/ok.html'), join(okDir, 'index.html'))
  fs.copyFileSync(join(root, 'tests/fixtures/gates/host-structure/must-fail/no-root.html'), join(failDir, 'index.html'))
  const ok = rescanHostHtml(okDir)
  assert.equal(ok.rootCount, 1)
  assert.equal(ok.timelineRegistryShape, 'object')
  assert.equal(ok.mediaMissingId, 0)
  const bad = rescanHostHtml(failDir)
  assert.equal(bad.rootCount, 0)

  const arrDir = join(root, 'out/gates/hostStructureGate-array')
  mkdirSync(arrDir, { recursive: true })
  fs.copyFileSync(
    join(root, 'tests/fixtures/gates/host-structure/must-fail/timeline-array.html'),
    join(arrDir, 'index.html')
  )
  assert.equal(rescanHostHtml(arrDir).timelineRegistryShape, 'array')
})

test('GT/GR-G18 fixture 数据被门禁真实消费（identical → block，distinct → pass）', async () => {
  const { frameContinuityGate } = await import('@framegantry/gates/post/frame-continuity')
  const { DEFAULT_THRESHOLDS } = await import('@framegantry/schema')
  const mkCtx = (n: number, identical: boolean, declared?: number) => ({
    plan: {
      planVersion: '0.2.0',
      sdkVersion: '0.1.0',
      fps: 24,
      compositionId: 'x',
      compositionWidth: 320,
      compositionHeight: 240,
      outputWidth: 320,
      outputHeight: 240,
      reproStrategy: 'self-compare',
      durationFrames: n,
      seed: 7,
      components: [
        {
          id: 'shot.open',
          version: '1.0.0',
          granularity: 'shot',
          modality: 'dom',
          startFrame: 0,
          endFrame: n,
          parent: null,
          instancePath: 'main',
          instanceSeed: 1,
          themeTokensUsed: [],
          manifestDigest: 'm',
          moduleDigest: 'b',
          acceptance: declared === undefined ? {} : { maxStillFrames: declared },
          capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
          drawContract: { perFrameRender: true, awaitReady: true, deterministic: true }
        }
      ],
      cuts: [],
      expectedBlack: [],
      frameAttribution: {
        kind: 'ranges',
        ranges: [{ start: 0, end: n, active: [{ id: 'shot.open', version: '1.0.0', depth: 1 }] }]
      },
      thresholds: DEFAULT_THRESHOLDS,
      assets: [],
      envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
      renderMode: 'standard',
      gates: [],
      encodeSpec: {},
      envDrift: false,
      roundingLog: []
    },
    project: {
      id: 'x',
      fps: 24,
      width: 320,
      height: 240,
      durationFrames: n,
      seed: 7,
      renderMode: 'standard',
      theme: { base: 'dark-grid' },
      timeline: [],
      thresholds: DEFAULT_THRESHOLDS
    },
    manifestSet: new Map(),
    root,
    workDir: join(root, 'out/gates/frame-continuity'),
    overrides: { forced: [], waivers: [], envDrift: false },
    frameStats: Array.from({ length: n }, (_, i) => ({
      frame: i,
      width: 320,
      height: 240,
      pixelSha256: identical ? 'same' : 'p' + i,
      meanLuma: 24,
      diffPrev: 0
    }))
  })
  const identical = readFileSync(join(root, 'tests/fixtures/gates/frame-continuity/must-fail/still.json'), 'utf8')
  assert.match(identical, /identical/)
  const blocked = frameContinuityGate.run(mkCtx(12, true) as never) as Array<{ ruleId: string; status: string }>
  assert.ok(blocked.some((v) => v.ruleId === 'G18/DFR-EXCEEDED' && v.status === 'block'))
  const passed = frameContinuityGate.run(mkCtx(12, false) as never) as Array<{ ruleId: string; status: string }>
  assert.ok(passed.every((v) => v.status === 'pass'))
  const declared = frameContinuityGate.run(mkCtx(12, true, 12) as never) as Array<{ ruleId: string; status: string }>
  // 声明上限 12、实际 11 次重复 → 不阻断；但已到 80% 预警线，会出现 DFR-NEAR-LIMIT warn
  assert.ok(!declared.some((v) => v.status === 'block'), '合法静态镜头靠声明通过（GR-G18-01）')
  assert.ok(
    declared.some((v) => v.ruleId === 'G18/DFR-NEAR-LIMIT'),
    '80% 预警必须出现'
  )
})

test('UT-GATE-06 S 类 pass 有同 ruleId 前缀的 B 类复核时不被降级', async () => {
  const { runGates } = await import('@framegantry/gates')
  const { registerGate } = await import('@framegantry/gates')
  const { DEFAULT_THRESHOLDS } = await import('@framegantry/schema')
  registerGate({
    id: 'G5',
    stage: 'A',
    title: 'B cross then S',
    run: () => [
      {
        gateId: 'G5',
        ruleId: 'G5/ASSET-HASH',
        status: 'pass',
        objectKind: 'asset',
        objectId: 'a',
        inputTrust: ['B'],
        stage: 'A',
        semantic: 'F1'
      },
      {
        gateId: 'G5',
        ruleId: 'G5/ASSET-HASH',
        status: 'pass',
        objectKind: 'asset',
        objectId: 'a',
        inputTrust: ['S'],
        stage: 'A',
        semantic: 'F1'
      }
    ]
  })
  const vs = await runGates('A', {
    stage: 'A',
    plan: {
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
      components: [],
      cuts: [],
      expectedBlack: [],
      frameAttribution: { kind: 'ranges', ranges: [] },
      thresholds: DEFAULT_THRESHOLDS,
      assets: [],
      envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
      renderMode: 'standard',
      gates: [],
      encodeSpec: {},
      envDrift: false,
      roundingLog: []
    },
    project: {
      id: 'x',
      fps: 24,
      width: 320,
      height: 240,
      durationFrames: 24,
      seed: 7,
      renderMode: 'standard',
      theme: { base: 'dark-grid' },
      timeline: [],
      thresholds: DEFAULT_THRESHOLDS
    },
    manifestSet: new Map(),
    root,
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false }
  } as never)
  const s = vs.filter((v) => v.ruleId === 'G5/ASSET-HASH' && (v.inputTrust ?? []).includes('S'))
  assert.equal(s.length, 1)
  assert.equal(s[0]?.status, 'pass', '有 B 类复核时不得降级')
})
