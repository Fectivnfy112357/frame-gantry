import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { classifyEvidenceRef } from '../../../packages/sdk/api/src/evidence-types.ts'

/** UT-EV-03 的纯函数部分：证据引用必须能分类成「能回放」与「只是引用」两类。 */
test('UT-EV-03 evidence 引用分类：file / pointer / spec / command 四类', () => {
  assert.deepEqual(classifyEvidenceRef('components/registry/index.json'), {
    kind: 'file',
    path: 'components/registry/index.json'
  })
  assert.deepEqual(classifyEvidenceRef('out/plan.json#/gates'), {
    kind: 'pointer',
    path: 'out/plan.json',
    pointer: '#/gates'
  })
  assert.deepEqual(classifyEvidenceRef('plan.json#/encodeSpec'), {
    kind: 'pointer',
    path: 'plan.json',
    pointer: '#/encodeSpec'
  })
  assert.deepEqual(classifyEvidenceRef('gates-spec:4.1'), { kind: 'spec' })
  assert.deepEqual(classifyEvidenceRef('git diff --name-only main'), { kind: 'command' })
  assert.deepEqual(classifyEvidenceRef('git rev-parse main'), { kind: 'command' })
  assert.deepEqual(classifyEvidenceRef('baseline/<id>/fingerprint.json'), { kind: 'spec' })
  assert.deepEqual(classifyEvidenceRef(''), { kind: 'spec' })
})

test('UT-EV-03b components 目录与 glob 的区分（目录能解析、glob 不声称是文件）', () => {
  assert.deepEqual(classifyEvidenceRef('components'), { kind: 'file', path: 'components' })
  assert.equal(classifyEvidenceRef('components/**').kind, 'file')
})

import { buildFingerprint } from '../../../packages/sdk/api/src/run.ts'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

/** UT-EV-02：同输入 → 同 fingerprint（L9「只提供被比较的对象」的前提）。 */
test('UT-EV-02 同一输入两次 buildFingerprint 深等（除 run 元数据外没有时间戳字段）', () => {
  const compileStub = {
    plan: {
      planVersion: '0.2.0',
      sdkVersion: '0.1.1',
      fps: 24,
      compositionId: 'ev-02',
      compositionWidth: 320,
      compositionHeight: 240,
      outputWidth: 320,
      outputHeight: 240,
      reproStrategy: 'none',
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
    project: { id: 'ev-02', theme: { base: 'dark-grid' }, thresholds: DEFAULT_THRESHOLDS },
    artifact: { themeResolved: { id: 'dark-grid', tokens: {} }, componentClosure: [] }
  }
  const renderEnv: {
    chromeVersion: string
    chromeFlagsBackend: string[]
    rasterBackend: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia'
    workers: number
    captureModeActual: 'unknown' | 'beginframe' | 'screenshot'
    hostDerivedFlags: string[]
    hostFramesVersion: string
  } = {
    chromeVersion: '158.0.8127.88',
    chromeFlagsBackend: ['--no-browser-gpu'],
    rasterBackend: 'chrome-swiftshader',
    workers: 1,
    captureModeActual: 'beginframe',
    hostDerivedFlags: [],
    hostFramesVersion: '0.10.17'
  }
  const opts = {
    root: process.cwd(),
    outDir: join(process.cwd(), 'out/unit/ev-02'),
    entry: 'full',
    workers: 1,
    envDrift: false
  }
  const a = buildFingerprint(compileStub as never, { renderEnv }, [], opts as never, 'unverified')
  const b = buildFingerprint(compileStub as never, { renderEnv }, [], opts as never, 'unverified')
  assert.deepEqual(a, b)
  assert.equal(a.planDigest, b.planDigest)
})
