import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildFixture } from '../helpers/assembly.ts'
import { probePage } from '@framegantry/runtime'
import { browserBackendGate } from '../../packages/engine/gates/src/probe/browser-backend.ts'
for (const [id, name, disableWebgl, expected] of [
  ['GT-G11-07', 'three-24', true, false],
  ['GT-G11-07b', 'three-24', false, false],
  ['GR-G11-07', 'contract-a', false, true]
] as const) {
  test(id + ' ' + name + ' WebGL probe', async () => {
    const { artifact, plan, outDir } = await buildFixture(name)
    const probe = await probePage({
      indexHtml: artifact.entry,
      readinessTimeoutMs: 10000,
      families: [],
      requiresThree: plan.envRequirement.requiresThree,
      disableWebgl,
      disableWebgl2: !disableWebgl
    })
    assert.equal(probe.webglContextCreated, expected)
    const report = join(outDir, 'probe.json')
    writeFileSync(report, JSON.stringify(probe))
    const vs = await browserBackendGate.run({ plan, probe, workDir: outDir } as never)
    if (!expected)
      assert.equal(vs.find((v) => v.ruleId === 'G11/ENV-WEBGL-FAIL')?.evidence, report + '#/webglContextCreated')
    assert.equal(
      vs.some((v) => v.ruleId === 'G11/ENV-WEBGL-FAIL' && v.status === 'block'),
      !expected
    )
  })
}
