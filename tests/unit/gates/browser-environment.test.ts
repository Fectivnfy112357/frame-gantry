import test from 'node:test'
import assert from 'node:assert/strict'
import { capturedBackendGate } from '@framegantry/gates/mid/captured-backend'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const ctx = (env: Record<string, unknown>) =>
  ({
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
    root: process.cwd(),
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false },
    frameStage: {
      frames: { dir: '/tmp', count: 1, sizes: [], naming: {} },
      renderLog: { path: '/tmp/log', patterns: [] },
      metaEvents: [],
      renderEnv: {
        chromeVersion: '158.0.8127.88',
        hostFramesVersion: '0.10.17',
        chromeFlagsBackend: [],
        flagsSource: 'none',
        gpuModeObserved: 'unknown',
        captureModeActual: 'unknown',
        ...env
      }
    }
  }) as never

test('GT-G11-04 观测到的 gl flags 与期望不符 → block（真实观测通道）', () => {
  const vs = capturedBackendGate.run(
    ctx({
      chromeFlagsBackend: ['--use-gl=angle'],
      flagsSource: 'host-log',
      gpuModeObserved: 'software',
      captureModeActual: 'screenshot'
    })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(vs.some((v) => v.ruleId === 'G11/ENV-FLAG-MISMATCH' && v.status === 'block'))
})

test('GT-G11-06 捕获模式回落到 beginframe → block', () => {
  const vs = capturedBackendGate.run(
    ctx({
      chromeFlagsBackend: ['--use-gl=angle', '--use-angle=swiftshader'],
      flagsSource: 'host-log',
      gpuModeObserved: 'software',
      captureModeActual: 'beginframe'
    })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(vs.some((v) => v.ruleId === 'G11/ENV-CAPTURE-MODE' && v.status === 'block'))
})

test('GR-G11-04 SwiftShader 两件套 + screenshot → pass', () => {
  const vs = capturedBackendGate.run(
    ctx({
      chromeFlagsBackend: ['--use-angle=swiftshader', '--use-gl=angle'],
      flagsSource: 'host-log',
      gpuModeObserved: 'software',
      captureModeActual: 'screenshot'
    })
  ) as Array<{ status: string }>
  assert.ok(
    vs.every((v) => v.status === 'pass'),
    JSON.stringify(vs)
  )
})

test('GT-G11-13 宿主自报 hardware GPU → block（不是「未观测到」）', () => {
  const vs = capturedBackendGate.run(
    ctx({ chromeFlagsBackend: [], flagsSource: 'none', gpuModeObserved: 'hardware', captureModeActual: 'screenshot' })
  ) as Array<{ ruleId: string; status: string }>
  const hit = vs.find((v) => v.ruleId === 'G11/ENV-HARDWARE-GPU')
  assert.ok(hit, '硬件 GPU 必须单独报')
  assert.equal(hit?.status, 'block')
})

test('GN-G11-14 完全没有 gl 观测 → needs-evidence（不得 pass）', () => {
  const vs = capturedBackendGate.run(
    ctx({ chromeFlagsBackend: [], flagsSource: 'none', gpuModeObserved: 'unknown', captureModeActual: 'screenshot' })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(vs.some((v) => v.ruleId === 'G11/ENV-FLAGS-UNOBSERVED' && v.status === 'needs-evidence'))
})

test('GN-G11-15 捕获模式未观测 → needs-evidence（不得用 argv 冒充）', () => {
  const vs = capturedBackendGate.run(
    ctx({
      chromeFlagsBackend: ['--use-gl=angle', '--use-angle=swiftshader'],
      flagsSource: 'host-log',
      gpuModeObserved: 'software',
      captureModeActual: 'unknown'
    })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(vs.some((v) => v.ruleId === 'G11/ENV-CAPTURE-UNOBSERVED' && v.status === 'needs-evidence'))
})

test('GN-G11-11 auto 模式观测到的光栅参数不匹配时拒绝', async () => {
  const vs = await capturedBackendGate.run(
    ctx({
      chromeFlagsBackend: ['--use-gl=angle', '--use-angle=default'],
      flagsSource: 'host-log',
      gpuModeObserved: 'auto',
      captureModeActual: 'screenshot'
    })
  )
  assert.ok(vs.some((v) => v.ruleId === 'G11/ENV-FLAG-MISMATCH' && v.status === 'block'))
})
