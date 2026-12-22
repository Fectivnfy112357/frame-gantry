import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { sha256Hex } from '@framegantry/schema'
import { inspectFrames, inspectOcclusion, type FrameEvidence, type WorldReference } from '@framegantry/validator'
import { worldFrameVerdicts } from '@framegantry/gates'

function files() {
  mkdirSync('out/world', { recursive: true })
  const dir = mkdtempSync('out/world/layers-')
  const create = (name: string, color: number[]) => {
    const image = new PNG({ width: 2, height: 1 })
    image.data.set(color)
    const data = PNG.sync.write(image)
    const path = join(dir, name + '.png')
    writeFileSync(path, data)
    return { path, sha256: sha256Hex(data) }
  }
  const expectedFront: [number, number, number, number] = [12, 24, 90, 255]
  const expectedBack: [number, number, number, number] = [210, 16, 23, 255]
  return {
    frame: 7,
    x: 0,
    y: 0,
    front: create('front', expectedFront),
    back: create('back', expectedBack),
    composite: create('composite', expectedFront),
    expectedFront,
    expectedBack
  }
}

test('在独立图层和合成图同一采样位置检查遮挡，交换层次或换图失败，缺图和透明混合单列', () => {
  const ref = files()
  assert.equal(inspectOcclusion(ref).status, 'pass')
  assert.equal(inspectOcclusion({ ...ref, front: ref.back, back: ref.front }).status, 'block')
  assert.equal(inspectOcclusion({ ...ref, composite: ref.back }).status, 'block')
  assert.equal(
    inspectOcclusion({ ...ref, front: { path: ref.front.path + '.missing', sha256: '' } }).status,
    'needs-evidence'
  )
  assert.equal(inspectOcclusion({ ...ref, expectedFront: [12, 24, 90, 128] }).status, 'not-implemented')
  const rows = worldFrameVerdicts({
    runId: 't',
    outDir: 'out/world',
    layers: [{ ...ref, front: 'test', back: 'backdrop' }]
  })
  assert.equal(rows[0]!.status, 'needs-evidence')
})
test('合法静帧的像素可以相同，同一提交不能充当两帧，缺失一条提交不能通过', () => {
  const { front, back } = files()
  const reference: WorldReference = {
    object: 'still',
    playbackId: 'hold',
    fps: 24,
    clock: { frames: [0, 2], sourceStartSeconds: 0, rate: 0 },
    readers: [{ instancePath: 'view', key: 'a', frames: [0, 2] }],
    tolerance: { seconds: 0, metres: 0, speed: 0 }
  }
  const rows: FrameEvidence[] = [0, 1].map((frame) => ({
    frame,
    seconds: frame / 24,
    evidence: { file: back, image: front, page: 'p', ordinal: frame },
    reads: [{ instancePath: 'view', key: 'a', indices: [0], projections: [] }],
    states: [{ sourceSeconds: 0, position: [0, 0, 0], velocity: [0, 0, 0] }]
  }))
  const check = (rows: FrameEvidence[]) =>
    inspectFrames(reference, rows, [], 'source').find((r) => r.rule === 'COMMIT')!
  assert.equal(check(rows).status, 'pass')
  assert.equal(check([...rows, rows[1]!]).status, 'block')
  assert.equal(check(rows.slice(1)).frame, 0)
  assert.equal(check(rows.slice(0, 1)).status, 'needs-evidence')
  rows[1]!.evidence.ordinal = 0
  assert.equal(check(rows).status, 'block')
})
