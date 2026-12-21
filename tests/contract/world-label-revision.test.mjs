import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
import { prepareSlotRevision, acceptSlotRevision, restoreSlotRevision } from '@framegantry/compiler'
import { verifyRevision, verifyDelivery } from '@framegantry/gates'
import { acceptDelivery } from '@framegantry/runtime'
import { project, capture } from '../fixtures/world-views/project.mjs'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const at = (run) => ({ runId: run.result.runId, outDir: run.outDir, deliveryId: run.movie.receipt?.deliveryId })
async function delivered(input) {
  const run = await capture({ ...input, delivery: true })
  const {
    outDir,
    result: { runId },
    movie: { receipt },
    request
  } = run
  const checks = await verifyDelivery(request, receipt, { pulses: [{ sample: 4014, radius: 14, minPeak: 0.06 }] })
  assert.ok(
    checks.verdicts.every((v) => v.status === 'pass'),
    JSON.stringify(checks.verdicts)
  )
  acceptDelivery(outDir, { runId, receipt, checks })
  return run
}
const pcm = (run) =>
  digest(execFileSync('ffmpeg', ['-v', 'error', '-i', run.movie.mediaPath, '-map', '0:a:0', '-f', 's16le', 'pipe:1']))
const pixels = (run, region, frame = 376) => {
  const sample = run.read({ frame }).samples[0]
  const image = PNG.sync.read(readFileSync(sample.evidence.image.path))
  const values = []
  for (let y = region.y; y < region.y + region.h; y++)
    for (let x = region.x; x < region.x + region.w; x++) {
      const i = (y * image.width + x) * 4
      values.push([...image.data.subarray(i, i + 3)])
    }
  return values
}

// 本工程只修改一个独占目录里的装配文件，检查源字节与修订后才替换，写失败只回滚仍匹配本次写入的副本。
function replace(file, expected, doc) {
  const bytes = Buffer.isBuffer(doc) ? doc : Buffer.from(JSON.stringify(doc, null, 2))
  const before = readFileSync(file)
  if (digest(before) !== expected) throw Error('source conflict')
  const pending = file + '.next'
  writeFileSync(pending, bytes, { flag: 'wx' })
  if (digest(readFileSync(file)) !== expected) throw Error('source conflict')
  renameSync(pending, file)
  const adopted = digest(readFileSync(file))
  if (adopted !== digest(bytes)) throw Error('source changed after replacement')
  return adopted
}

test('区域归因用撤层验证，特写标注上移 12 像素后重放验证再采用，冲突停止，撤回原样恢复', async (t) => {
  const input = project(process.cwd(), { ruler: true })
  const file = join(input.root, 'assembly.json')
  writeFileSync(file, JSON.stringify(input.assembly, null, 2))
  const snapshot = readFileSync(file)
  const original = digest(snapshot)
  const current = () => JSON.parse(readFileSync(file, 'utf8'))
  const before = await delivered(input)
  const marker = [255, 73, 218]
  const region = { x: 463, y: 65, w: 2, h: 2 }
  const candidates = before.read({ frame: 376, region }).regionCandidates
  assert.deepEqual(candidates.map((c) => c.instancePath).sort(), ['close', 'close-label'])
  assert.ok(candidates.every((c) => c.contribution === 'unknown' && c.actualReads.length === 1))
  const isolated = structuredClone(input)
  isolated.assembly.components = isolated.assembly.components.filter((c) => c.path !== 'close-label')
  isolated.world.sources[0].readers = isolated.world.sources[0].readers.filter((r) => r.instance !== 'close-label')
  const without = await capture(isolated)
  assert.deepEqual(pixels(before, region), Array(4).fill(marker))
  assert.ok(pixels(without, region).every(([r, g, b]) => r !== marker[0] || g !== marker[1] || b !== marker[2]))

  const edit = { instancePath: 'close-label', slot: 'offset', from: -26, to: -38, unit: 'px', allowed: [-70, 70] }
  const revision = prepareSlotRevision(before.artifact, edit)
  assert.throws(() => prepareSlotRevision(before.artifact, { ...edit, to: -72 }), /E_REVISION_SCOPE/)
  assert.throws(() => acceptSlotRevision(current(), revision, {}), /E_REVISION_PROTECTION/)
  const scope = (after) => ({
    before: at(before),
    after: at(after),
    object: 'needle',
    view: 'close',
    marker,
    protectedBoxes: [
      { x: 0, y: 0, w: 320, h: 180 },
      { x: 320, y: 104, w: 320, h: 76 }
    ]
  })
  const shared = structuredClone(revision.candidate)
  shared.components.find((c) => c.path === 'wide-label').slots.offset = edit.to
  const changed = await delivered({ ...input, assembly: shared })
  const invalid = verifyRevision(revision, scope(changed))
  assert.match(readFileSync(invalid.verdicts[0].evidence, 'utf8'), /frame 376/)
  assert.throws(() => acceptSlotRevision(current(), revision, invalid), /E_REVISION_PROTECTION/)
  assert.equal(digest(readFileSync(file)), original)
  const after = await delivered({ ...input, assembly: revision.candidate })
  const checks = verifyRevision(revision, scope(after))
  for (const verdict of checks.verdicts)
    assert.equal(verdict.status, 'pass', readFileSync(verdict.evidence, 'utf8').slice(-640))
  const audio = pcm(before)
  assert.equal(audio, pcm(after))
  // 每 1/12 米一个刻度，基线标签遮住当前刻度。逐帧和撤掉标注的图层比较。
  const ticks = []
  for (let frame = 376; frame <= 385; frame++) {
    const center = 480 + ((frame - 378) * 90) / (12 * 2.2 * Math.tan(Math.PI / 8))
    const tick = { x: Math.round(center) - 1, y: 65, w: 2, h: 2 }
    const reference = pixels(without, tick, frame)
    assert.ok(
      reference.every((color) => color.every((v) => v >= 170)),
      JSON.stringify({ frame, tick, reference })
    )
    assert.deepEqual(pixels(before, tick, frame), Array(4).fill(marker))
    const ruler = { x: 350, y: 61, w: 260, h: 12 }
    assert.deepEqual(pixels(after, ruler, frame), pixels(without, ruler, frame))
    ticks.push({ frame, tick, reference })
  }
  const adopted = replace(file, original, acceptSlotRevision(current(), revision, checks))
  const result = JSON.parse(
    execFileSync(process.execPath, [
      '--input-type=module',
      '-e',
      "import {readFileSync} from 'node:fs';console.log(readFileSync(process.argv[1],'utf8'))",
      file
    ])
  )
  assert.deepEqual(result, revision.candidate)
  assert.equal(result.components.find((c) => c.path === 'close-label').slots.offset, -38)
  assert.throws(() => acceptSlotRevision(current(), revision, checks), /E_REVISION_CONFLICT/)
  assert.throws(() => replace(file, original, input.assembly), /source conflict/)
  assert.throws(() => restoreSlotRevision(shared, revision), /E_REVISION_CONFLICT/)
  const restored = restoreSlotRevision(current(), revision)
  assert.deepEqual(restored, JSON.parse(snapshot.toString()))
  const undone = replace(file, adopted, snapshot)
  assert.equal(undone, original)
  const replay = await delivered({ ...input, assembly: current() })
  assert.deepEqual(replay.result.first.frames.frameFileSha256, before.result.first.frames.frameFileSha256)
  assert.equal(pcm(replay), pcm(before))
  writeFileSync(
    join(input.root, 'edit.json'),
    JSON.stringify(
      {
        original,
        adopted,
        undone,
        patch: revision.patch,
        inverse: revision.inverse,
        checks,
        invalid,
        audio,
        ticks,
        before: at(before),
        without: at(without),
        changed: at(changed),
        after: at(after),
        replay: at(replay)
      },
      null,
      2
    )
  )
  t.diagnostic(input.root)
})
