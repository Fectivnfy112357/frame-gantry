import test from 'node:test'
import assert from 'node:assert/strict'
import { runGates } from '@framegantry/gates'
import { registerGate } from '@framegantry/gates/registry'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import type { GateContext } from '@framegantry/gates'

// UT-GATE-03：pass 且 inputTrust 含 S 而无 B 类复核 → 必须降为 needs-evidence
let registered = false
function ensureGate() {
  if (registered) return
  registered = true
  registerGate({
    id: 'G9',
    stage: 'A',
    title: 'trust probe',
    run: () => [
      {
        gateId: 'G9',
        ruleId: 'G9/REF-OK',
        status: 'pass',
        objectKind: 'project',
        objectId: 'x',
        inputTrust: ['S'],
        stage: 'A',
        semantic: 'F1'
      }
    ]
  })
}

const ctx = (): GateContext =>
  ({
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
    root: process.cwd(),
    workDir: '/tmp/x',
    overrides: { forced: [], waivers: [], envDrift: false }
  }) as unknown as GateContext

test('UT-GATE-03 S 类 pass 无 B 类复核时被降级', async () => {
  ensureGate()
  const vs = await runGates('A', ctx())
  const ref = vs.find((x) => x.ruleId === 'G9/REF-OK')
  assert.ok(ref, '门禁必须产出结论')
  assert.equal(ref?.status, 'needs-evidence')
  assert.match(String(ref?.evidence), /gates-spec:2.5/)
  assert.ok(ref?.remediation && ref.remediation.length > 10)
})
