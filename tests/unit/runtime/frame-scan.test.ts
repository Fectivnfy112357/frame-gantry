import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { scanFrameFiles, scanFrames, computeTimingObserved } from '@framegantry/runtime'

test('元数据扫描读取头部，完整摘要区分同尺寸帧，分段计时保留段内异常', () => {
  mkdirSync('out/tests', { recursive: true })
  const dir = mkdtempSync('out/tests/frames-')
  const entries = [100, 101, 500, 497]
  for (const [i, t] of entries.entries()) {
    const image = new PNG({ width: 3, height: 2, fill: true })
    image.data.fill(i + 1)
    const path = join(dir, 'frame_00000' + (i + 1) + '.png')
    writeFileSync(path, PNG.sync.write(image))
    utimesSync(path, t, t)
  }
  assert.deepEqual(
    scanFrameFiles(dir).map((f) => [f.width, f.height]),
    entries.map(() => [3, 2])
  )
  assert.equal(new Set(scanFrames(dir).frameFileSha256).size, 4)
  assert.deepEqual(computeTimingObserved(dir).intervalsMs, [1000, 399000, -3000])
  assert.deepEqual(computeTimingObserved(dir, new Set([0, 2])).intervalsMs, [1000, -3000])
  writeFileSync(join(dir, 'frame_000004.png'), Buffer.alloc(23))
  assert.throws(() => scanFrameFiles(dir), /E_PNG_TRUNCATED/)
})
