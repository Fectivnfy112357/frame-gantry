import assert from 'node:assert/strict'
import { test } from 'node:test'
import { verifyNarrationSeams } from '../../../packages/sdk/api/src/narration-edit.ts'

test('旁白重剪只改两端接缝内的帧，左右任一接缝退化分别拒绝', () => {
  const before = Array.from({ length: 16 }, (_, frame) => 'frame-' + frame)
  const replace = (frame: number) => before.map((sha, i) => (i === frame ? 'changed' : sha))
  assert.doesNotThrow(() => verifyNarrationSeams(before, replace(8), 4, 12))
  for (const frame of [0, 3, 4])
    assert.throws(() => verifyNarrationSeams(before, replace(frame), 4, 12), /left lock or seam/)
  for (const frame of [11, 12, 15])
    assert.throws(() => verifyNarrationSeams(before, replace(frame), 4, 12), /right lock or seam/)
  assert.throws(() => verifyNarrationSeams(before, before.slice(1), 4, 12), /frame inventory/)
})
