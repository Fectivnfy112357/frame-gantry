import assert from 'node:assert/strict'
import { test } from 'node:test'
import { segmentLogPaths } from '../../../packages/engine/runtime/src/render-segments.ts'
import type { SegmentRunOutcome } from '../../../packages/engine/runtime/src/render-segments.ts'

// UT-QC-07：合并日志从段明细派生——续用段也带日志，缺日志进 missing（不是悄悄少一份）
test('UT-QC-07 合并日志按段明细派生，缺段日志进 missing', () => {
  const outcome = (index: number, logPath: string): SegmentRunOutcome =>
    ({
      index,
      startFrame: index * 5,
      endFrame: index * 5 + 4,
      frames: 5,
      dir: '/frames/seg-' + index,
      logPath,
      killed: null,
      waitingLockMs: 0,
      durationMs: 0,
      env: {}
    }) as unknown as SegmentRunOutcome

  const paths = ['seg-0000.log', 'seg-0001.log', 'seg-0002.log']
  const onDisk = new Set([paths[0]!, paths[2]!])
  const merged = segmentLogPaths(
    paths.map((p, i) => outcome(i, p)),
    (p) => onDisk.has(p)
  )
  assert.deepEqual(merged.paths, [paths[0], paths[2]])
  assert.deepEqual(merged.missing, [1], 'a reused segment without its log is an evidence gap, not silence')

  const all = segmentLogPaths(
    paths.map((p, i) => outcome(i, p)),
    () => true
  )
  assert.equal(all.paths.length, 3, 'three segments contribute three logs (reuse included)')
  assert.deepEqual(all.missing, [])
})
