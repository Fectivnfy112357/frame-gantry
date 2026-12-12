import test from 'node:test'
import assert from 'node:assert/strict'
import { buildFixture } from '../helpers/assembly.ts'
import { probePage } from '@framegantry/runtime'
import { g11b } from '../../packages/engine/gates/src/probe/g11b-backend.ts'
for (const [id, name, disableWebgl, expected] of [
  ['GT-G11-07', 'three-24', true, false],
  ['GT-G11-07b', 'three-24', false, false],
  ['GR-G11-07', 'contract-a', false, true]
] as const) {
  test(id + ' ' + name + ' WebGL probe', async () => {
    const { artifact, plan } = await buildFixture(name)
    const probe = await probePage({
      indexHtml: artifact.entry,
      readinessTimeoutMs: 10000,
      families: [],
      requiresThree: plan.envRequirement.requiresThree,
      disableWebgl,
      disableWebgl2: !disableWebgl
    })
    assert.equal(probe.webglContextCreated, expected)
    const vs = await g11b.run({ plan, probe } as never)
    assert.equal(
      vs.some((v) => v.ruleId === 'G11/ENV-WEBGL-FAIL' && v.status === 'block'),
      !expected
    )
  })
}
