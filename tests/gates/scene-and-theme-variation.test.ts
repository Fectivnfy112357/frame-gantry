import test from 'node:test'
import assert from 'node:assert/strict'
import { openFrameSource, scanSequence } from '@framegantry/validator'
import { renderFixture } from '../helpers/assembly.ts'
async function still(name: string) {
  const { result } = await renderFixture(name)
  const frames = scanSequence(openFrameSource(result.finalFrames.dir).frames).frames
  assert.equal(frames.length, 2)
  assert.ok(frames[0]!.meanLuma > 0)
  return frames[0]!.pixelSha256
}
test('CT 三张静帧内容互不相同', async () => {
  const hashes = new Set<string>()
  for (const name of ['character', 'terrain', 'water']) hashes.add(await still('scene-still-' + name))
  assert.equal(hashes.size, 3)
})
test('CT 同一着色组件跨主题像素不同', async () => {
  assert.notEqual(await still('themed-shader-dark'), await still('themed-shader-light'))
})
