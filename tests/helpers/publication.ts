import { digestOf, fingerprintPlanDigest, type RenderPlan, type RenderFingerprint } from '@framegantry/schema'

// 构造完整的发布对照，不从待测门禁读取预期结果。
export function deliveryFixture(plan: RenderPlan, project: unknown) {
  const env = {
    chromeVersion: '152.0.0',
    hostFramesVersion: '0.10.17',
    chromeFlagsBackend: ['--use-gl=angle'],
    hostDerivedFlags: [],
    workers: 1,
    rasterBackend: 'chrome-gpu',
    captureModeActual: 'screenshot'
  } as const
  const fingerprint: RenderFingerprint = {
    ...env,
    chromeFlagsBackend: [...env.chromeFlagsBackend],
    hostDerivedFlags: [],
    projectDigest: digestOf(project),
    planDigest: fingerprintPlanDigest(plan),
    themeDigest: digestOf({}),
    registryDigest: digestOf([]),
    moduleDigest: digestOf([]),
    assetDigest: digestOf([]),
    sdkVersion: plan.sdkVersion,
    ffmpegVersion: '8.0.1',
    ffprobeVersion: '8.0.1',
    machineId: 'test-machine',
    fontDigest: digestOf([]),
    fps: 24,
    width: 320,
    height: 240,
    durationFrames: 24,
    seed: 7,
    renderMode: 'standard',
    thresholds: plan.thresholds,
    baselineId: null,
    baselineSource: 'self-compare',
    entry: 'full',
    status: 'qualified',
    gatesExecuted: plan.gates,
    forcedGates: [],
    waivers: [],
    envDriftAllowed: false,
    supersample: false,
    segmentParallelism: 1,
    variantSelections: {},
    authoringVersion: '0.2.0',
    authoringDegraded: []
  }
  return {
    fingerprint,
    capture: {
      renderEnv: env,
      frameCount: 24,
      exitCode: 0,
      signal: null,
      killed: null,
      authoringDegraded: []
    }
  }
}
