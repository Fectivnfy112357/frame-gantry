import test from 'node:test'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { renderFixture } from '../helpers/assembly.ts'
import { openFrameSource, scanSequence } from '@framegantry/validator'
import { sceneCutsGate } from '../../packages/engine/gates/src/post/scene-cuts.ts'
test('GT-G19-01 声明切点但整片无对应跳变', async () => {
  const { plan, result, artifact } = await renderFixture('fx-cut-missing')
  const workDir = artifact.workDir
  const frameStats = scanSequence(
    openFrameSource(result.finalFrames.dir).frames,
    join(workDir, 'validate-scan.ndjson')
  ).frames
  const vs = await sceneCutsGate.run({ plan, workDir, project: { thresholds: plan.thresholds }, frameStats } as never)
  assert.ok(
    vs.some((v) => v.ruleId === 'G19/CUT-MISSING' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
