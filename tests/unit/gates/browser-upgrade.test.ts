import { EXPECTED_GL_FLAGS } from '@framegantry/runtime'
import test from 'node:test'
import assert from 'node:assert/strict'
import { runGates } from '@framegantry/gates'
import { registerAllGates } from '@framegantry/gates/all'
import type { GateContext } from '@framegantry/gates'

/**
 * G28 的触发条件是「修改锁定版本」这件事，不是每次渲染（架构 7.7）。
 * 因此：没有候选流程 → 不阻断（GT-G28-03 证明无循环）；候选流程缺硬证据 → 阻断。
 */

function ctx(over: { candidateProbe?: unknown; regressionReport?: unknown } = {}): GateContext {
  const candidateProbe = over.candidateProbe === undefined ? undefined : over.candidateProbe
  return {
    stage: 'PUB',
    plan: {
      planVersion: '1.0.0',
      sdkVersion: '0.1.1',
      fps: 24,
      compositionId: 'browser-upgrade',
      compositionWidth: 64,
      compositionHeight: 64,
      outputWidth: 64,
      outputHeight: 64,
      reproStrategy: 'none',
      durationFrames: 4,
      seed: 1,
      components: [],
      cuts: [],
      expectedBlack: [],
      frameAttribution: [],
      thresholds: {},
      assets: [],
      envRequirement: { requiresWebGL: true, requiresThree: true, requiresPixi: false, browserPathVar: 'none' },
      renderMode: 'standard',
      gates: ['G28'],
      encodeSpec: {},
      envDrift: false,
      roundingLog: []
    },
    project: {
      id: 'browser-upgrade',
      fps: 24,
      width: 64,
      height: 64,
      durationFrames: 4,
      seed: 1,
      theme: { base: 'dark-grid' },
      timeline: []
    },
    manifestSet: new Map(),
    root: '.',
    workDir: 'out',
    overrides: { forced: [], waivers: [], envDrift: false },
    ...(candidateProbe === undefined ? {} : { candidateProbe }),
    publish: {
      baseline: { available: true, ref: 'main', diffFiles: [] },
      ...(over.regressionReport === undefined ? {} : { regressionReport: over.regressionReport })
    }
  } as unknown as GateContext
}

const goodProbe = {
  candidateVersion: '160.0.9000.1',
  probeAvailable: true,
  flagsSource: 'host-log',
  gpuModeObserved: 'hardware',
  graphics: [{ instance: 'a', renderer: 'ANGLE Intel Iris Xe', vendor: 'Intel', version: 'WebGL2' }],
  chromeVersion: '160.0.9000.1',
  webglContextCreated: true,
  chromeFlagsBackend: [...EXPECTED_GL_FLAGS],
  captureModeActual: 'screenshot'
}
const goodReport = {
  status: 'pass',
  sequentialRerender: { status: 'pass' },
  seek: { status: 'pass' },
  spec: { status: 'pass' },
  validator: { status: 'pass' },
  hostChains: ['3d']
}

registerAllGates()

test('候选浏览器回归报告总状态通过时，各项必须齐全、有效且全部通过', async () => {
  for (const item of ['sequentialRerender', 'seek', 'spec', 'validator']) {
    for (const value of [{ status: 'fail' }, { status: 'unknown' }, undefined]) {
      const regressionReport = { ...goodReport, [item]: value }
      const vs = await runGates('PUB', ctx({ candidateProbe: goodProbe, regressionReport }))
      const rule = value ? 'G28/REPORT-FAILED' : 'G28/REPORT-INCOMPLETE'
      const hit = vs.find((v) => v.ruleId === rule)
      assert.equal(hit?.status, 'block', JSON.stringify(regressionReport))
      assert.ok(hit?.current?.includes(item))
      assert.ok(!vs.some((v) => v.ruleId === 'G28/CANDIDATE-OK'))
    }
  }
})

test('候选浏览器启动参数正确时仍须核验实际设备', async () => {
  for (const [graphics, status] of [
    [[], 'needs-evidence'],
    [[{ ...goodProbe.graphics[0], renderer: 'Mesa llvmpipe' }], 'block']
  ] as const) {
    const vs = await runGates('PUB', ctx({ candidateProbe: { ...goodProbe, graphics }, regressionReport: goodReport }))
    assert.ok(vs.some((v) => v.field === 'graphics' && v.status === status))
  }
})

test('GT-G28-01 候选版本上 WebGL context 创建失败 → G28/ENV-CANDIDATE-PROBE block', async () => {
  const vs = await runGates(
    'PUB',
    ctx({ candidateProbe: { ...goodProbe, webglContextCreated: false }, regressionReport: goodReport })
  )
  const hit = vs.find((v) => v.ruleId === 'G28/ENV-CANDIDATE-PROBE')
  assert.ok(hit, JSON.stringify(vs.map((v) => v.ruleId)))
  assert.equal(hit!.status, 'block')
  assert.match(hit!.current ?? '', /webglContextCreated=false/)
})

test('GT-G28-02 缺回归报告 → G28/REPORT-MISSING block', async () => {
  const vs = await runGates('PUB', ctx({ candidateProbe: goodProbe }))
  const hit = vs.find((v) => v.ruleId === 'G28/REPORT-MISSING')
  assert.ok(hit, JSON.stringify(vs.map((v) => v.ruleId)))
  assert.equal(hit!.status, 'block')
})

test('GT-G28-03 没有候选流程 → 不阻断（证明「锁定值未改」不构成循环）', async () => {
  const vs = await runGates('PUB', ctx())
  const hit = vs.find((v) => v.ruleId === 'G28/NOT-TRIGGERED')
  assert.ok(hit, JSON.stringify(vs.map((v) => v.ruleId)))
  assert.equal(hit!.status, 'pass')
  assert.equal(
    vs.some((v) => v.gateId === 'G28' && v.status === 'block'),
    false
  )
})

test('GR-G28-01 候选版本全通过 + 四类回归 + 3D 链路 → pass', async () => {
  const vs = await runGates('PUB', ctx({ candidateProbe: goodProbe, regressionReport: goodReport }))
  const browserUpgradeGate = vs.filter((v) => v.gateId === 'G28')
  assert.equal(
    browserUpgradeGate.some((v) => v.status === 'block'),
    false,
    JSON.stringify(browserUpgradeGate)
  )
  assert.ok(
    browserUpgradeGate.some((v) => v.ruleId === 'G28/CANDIDATE-OK' && v.status === 'pass'),
    JSON.stringify(browserUpgradeGate)
  )
})

test('GT-G28-04 候选版本与锁定值不符（探针跑的不是候选版本）→ block', async () => {
  const vs = await runGates(
    'PUB',
    ctx({ candidateProbe: { ...goodProbe, chromeVersion: '158.0.8127.88' }, regressionReport: goodReport })
  )
  const hit = vs.find((v) => v.ruleId === 'G28/ENV-CANDIDATE-VERSION')
  assert.ok(hit, JSON.stringify(vs.map((v) => v.ruleId)))
  assert.equal(hit!.status, 'block')
})

test('GT-G28-05 候选版本跑成了 beginframe 捕获 → block（G11b 子判据同样适用）', async () => {
  const vs = await runGates(
    'PUB',
    ctx({ candidateProbe: { ...goodProbe, captureModeActual: 'beginframe' }, regressionReport: goodReport })
  )
  const hit = vs.find((v) => v.ruleId === 'G28/ENV-CANDIDATE-CAPTURE')
  assert.ok(hit, JSON.stringify(vs.map((v) => v.ruleId)))
  assert.equal(hit!.status, 'block')
})

test('GT-G28-06 候选探针没跑起来 → needs-evidence（不得当 webglContextCreated=false 判）', async () => {
  const vs = await runGates(
    'PUB',
    ctx({
      candidateProbe: { ...goodProbe, probeAvailable: false, webglContextCreated: false },
      regressionReport: goodReport
    })
  )
  const browserUpgradeGate = vs.filter((v) => v.gateId === 'G28')
  assert.equal(
    browserUpgradeGate.some((v) => v.status === 'block'),
    false,
    JSON.stringify(browserUpgradeGate)
  )
  const hit = browserUpgradeGate.find((v) => v.ruleId === 'G28/ENV-CANDIDATE-PROBE')
  assert.ok(hit, JSON.stringify(browserUpgradeGate.map((v) => v.ruleId)))
  assert.equal(hit!.status, 'needs-evidence')
})
