import test from 'node:test'
import assert from 'node:assert/strict'
import { renderFixture } from '../helpers/assembly.ts'
import { openFrameSource, scanSequence } from '@framegantry/validator'
import { g19 } from '../../packages/engine/gates/src/post/g19-cut.ts'
test('GT-G19-01 声明切点但整片无对应跳变', async () => {
  const { plan, result } = await renderFixture('fx-cut-missing')
  const frameStats = scanSequence(openFrameSource(result.finalFrames.dir).frames).frames
  const vs = await g19.run({ plan, project: { thresholds: plan.thresholds }, frameStats } as never)
  assert.ok(
    vs.some((v) => v.ruleId === 'G19/CUT-MISSING' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
