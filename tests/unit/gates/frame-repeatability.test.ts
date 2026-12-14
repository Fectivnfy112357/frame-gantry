import test from 'node:test'
import assert from 'node:assert/strict'
import { runGates } from '@framegantry/gates'
import { registerAllGates } from '@framegantry/gates/all'
import { parseRenderCounts } from '@framegantry/runtime'
import type { GateContext } from '@framegantry/gates'

/**
 * DET-007：three 组件的每帧显式 render 是 0 差异的根因（架构 5.8）。
 * 判据只对 drawContract.perFrameRender === true 的实例生效；
 * 通道缺失 → needs-evidence（不得 pass），draws != renders → block。
 */

registerAllGates()

test('交错页面的重复 seek 不得填补缺帧或覆盖其他页面的绘制失败', async () => {
  for (const [frames, expected] of [
    [[0, 2, 0, 3, 1], null],
    [[0, 2, 0, 3, 4], 'missingFrame=1'],
    [[0, 2, 0, 3, 1, 2], 'mismatchFrame=2']
  ] as const) {
    const log = frames
      .map(
        (frame, i) =>
          '[Browser] __renderSdk:render-count ' +
          JSON.stringify({ instance: 'main', frame, draws: 1, renders: i === 1 && frames.length === 6 ? 0 : 1 })
      )
      .join('\n')
    const counts = parseRenderCounts(log)
    const vs = await runGates('M', ctxFor(counts, true))
    const hit = vs.find((v) => v.ruleId === 'G14/DET-007-PER-FRAME-RENDER')
    if (expected === null) {
      assert.equal(counts!.main!.renders, 4)
      assert.equal(hit, undefined)
    } else {
      assert.equal(hit?.status, 'block')
      assert.ok(hit?.current?.includes(expected))
    }
  }
})

function ctxFor(renderCounts: unknown, perFrameRender: boolean): GateContext {
  const plan = {
    planVersion: '1.0.0',
    sdkVersion: '0.1.1',
    fps: 24,
    compositionId: 'frame-integrity',
    compositionWidth: 64,
    compositionHeight: 64,
    outputWidth: 64,
    outputHeight: 64,
    reproStrategy: 'none',
    durationFrames: 4,
    seed: 1,
    components: [
      {
        id: 'shot.orbit',
        version: '1.0.0',
        granularity: 'shot',
        modality: 'three',
        startFrame: 0,
        endFrame: 4,
        parent: null,
        instancePath: 'main',
        instanceSeed: 1,
        themeTokensUsed: [],
        manifestDigest: 'x',
        moduleDigest: 'y',
        acceptance: {},
        capabilities: { requiresWebGL: true, requiresThree: true, requiresPixi: false, perFrameRender: true },
        drawContract: { perFrameRender, awaitReady: true, deterministic: true }
      }
    ],
    cuts: [],
    expectedBlack: [],
    frameAttribution: [],
    thresholds: {},
    assets: [],
    envRequirement: { requiresWebGL: true, requiresThree: true, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: ['G14'],
    encodeSpec: {},
    envDrift: false,
    roundingLog: []
  }
  const frameStage = {
    frames: {
      dir: 'out/frames',
      count: 4,
      sizes: [0, 1, 2, 3].map((f) => ({ frame: f, width: 64, height: 64 })),
      naming: { pattern: 'frame_%06d.png', first: 0, last: 3, gaps: [] },
      frameFileSha256: ['a', 'b', 'c', 'd']
    },
    renderEnv: {
      chromeVersion: '158.0.8127.88',
      chromeFlagsBackend: ['--use-gl=angle', '--use-angle=swiftshader'],
      flagsSource: 'host-log',
      gpuModeObserved: 'software',
      hostDerivedFlags: [],
      fixedHostFlags: [],
      captureModeRequested: 'screenshot',
      captureModeActual: 'screenshot',
      browserPathVar: 'none',
      browserPath: '/bin/chrome',
      workers: 1,
      rasterBackend: 'chrome-swiftshader',
      hostFramesVersion: '0.10.17'
    },
    renderLog: { path: 'out/hyperframes.log', patterns: [] },
    requests: [],
    requestsAvailable: false,
    exitCode: 0,
    signal: null,
    durationMs: 1000,
    killed: null,
    metaEvents: [],
    themeViolations: [],
    ...(renderCounts === undefined ? {} : { renderCounts })
  }
  return {
    stage: 'M',
    plan,
    project: {
      id: 'frame-integrity',
      fps: 24,
      width: 64,
      height: 64,
      durationFrames: 4,
      seed: 1,
      theme: { base: 'dark-grid' },
      timeline: []
    },
    manifestSet: new Map(),
    frameStage,
    root: '.',
    workDir: 'out',
    overrides: { forced: [], waivers: [], envDrift: false }
  } as unknown as GateContext
}

test('GT-G14-07 draws 与 renders 不等 → G14/DET-007 block', async () => {
  const vs = await runGates(
    'M',
    ctxFor({ main: { instance: 'main', frames: [0, 1, 2, 3], draws: 4, renders: 3 } }, true)
  )
  const hit = vs.find((v) => v.ruleId === 'G14/DET-007-PER-FRAME-RENDER')
  assert.ok(hit, JSON.stringify(vs.map((v) => v.ruleId)))
  assert.equal(hit!.status, 'block')
  assert.match(hit!.remediation ?? '', /render/)
})

test('GR-G14-07 每帧各渲染一次 → 不报 DET-007', async () => {
  const vs = await runGates(
    'M',
    ctxFor({ main: { instance: 'main', frames: [0, 1, 2, 3], draws: 5, renders: 5 } }, true)
  )
  assert.equal(
    vs.some((v) => v.ruleId === 'G14/DET-007-PER-FRAME-RENDER'),
    false
  )
})

test('GN-G14-07 无观测通道 → needs-evidence（不得当 0 判 pass）', async () => {
  const vs = await runGates('M', ctxFor(null, true))
  const hit = vs.find((v) => v.ruleId === 'G14/DET-007-UNOBSERVED')
  assert.ok(hit, JSON.stringify(vs.map((v) => v.ruleId)))
  assert.equal(hit!.status, 'needs-evidence')
})

test('GR-G14-08 perFrameRender=false 的实例不参与 DET-007（纯函数原子不渲染不该被误伤）', async () => {
  const vs = await runGates(
    'M',
    ctxFor({ main: { instance: 'main', frames: [0, 1, 2, 3], draws: 4, renders: 0 } }, false)
  )
  assert.equal(
    vs.some((v) => v.ruleId.startsWith('G14/DET-007')),
    false
  )
})
