import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { scene, split } from './src/score.mjs'

const read = (dir, file) => JSON.parse(readFileSync(join(dir, file)))
function observe(root, n) {
  const { times, shotEffects } = read(root, 'input.json')
  const { runId, frames, source } = read(root, 'receipt.json')
  // 只读取运行所采用的分段档案，排除中止重拍时留在同目录的其他日志。
  const { segments } = read(root, 'receipt.json')
  const lines = segments.flatMap(({ startFrame, endFrame }, index) => {
    const meta = read(join(root, 'picture/frames', 'seg-' + String(index).padStart(4, '0')), 'segment.meta.json')
    assert.equal(meta.exitCode, 0)
    assert.equal(meta.archive.binding.start, startFrame)
    assert.equal(meta.archive.binding.end, endFrame + 1)
    assert.deepEqual(meta.archive.frameHashes, frames.frameFileSha256.slice(startFrame, endFrame + 1))
    return readFileSync(join(meta.archive.dir, 'trace.log'), 'utf8').split('\n')
  })
  const track = (kind) =>
    new Map(
      lines
        .filter((l) => l.startsWith('[Browser] __renderSdk:' + kind + ' '))
        .map((l) => {
          const event = JSON.parse(l.slice(l.indexOf('{')))
          return [event.frame, event]
        })
    )
  const lights = track('lamps'),
    views = track('adopted-view')
  assert.equal(frames.count, n)
  assert.equal(lights.size, n)
  assert.equal(views.size, n)
  assert.equal(new Set(frames.frameFileSha256).size, n)
  const coverage = shotEffects.views.map(({ span, focus }) => {
    const [start, end] = span
    let lampFrames = 0,
      focusFrames = 0
    for (let f = start; f < end; f++) {
      const v = views.get(f),
        row = lights.get(f)
      const subject = scene(times[f]).i !== 6
      assert.equal(v.kind, 'orbit')
      assert.equal(v.width, 3200)
      assert.equal(v.height, 1800)
      assert.equal(Number.isFinite(v.focus), Boolean(focus))
      if (focus) focusFrames++
      assert.deepEqual(row.lights.map((l) => l.name).sort(), subject ? ['studio/fill', 'studio/key', 'studio/rim'] : [])
      assert.equal(row.cards.length, Number(subject))
      if (subject) lampFrames++
    }
    return { span, orbitFrames: end - start, focusFrames, lampFrames }
  })
  assert.equal(
    coverage.reduce((s, c) => s + c.orbitFrames, 0),
    n
  )
  if (n === 720) {
    assert.deepEqual(
      coverage.map((c) => c.span[0]),
      split.slice(0, -1).map((t) => t * 24)
    )
    assert.equal(source[0].position[1], 1.87)
  }
  return { runId, n, coverage, distinctSources: new Set(frames.frameFileSha256).size }
}
const [main, rotary, edit] = process.argv.slice(2).map((p) => resolve(p))
const report = { master: observe(main, 720), rotary: observe(rotary, 360) }
const sequence = read(edit, 'receipt.json')
assert.equal(sequence.runId, report.master.runId)
assert.equal(sequence.exposure.runId, report.rotary.runId)
assert.equal(sequence.exposure.plans.length, 72)
assert.equal(sequence.exposure.plans[0].window.clampedBy, 'shot-start')
assert.equal(sequence.exposure.plans.at(-1).window.clampedBy, 'shot-end')
report.products = ['VEYRA-PULSE-01-Engine', 'VEYRA-PULSE-01-Engine-3200'].map((name) => {
  const { probe, audio, frames, runId } = read('.', name + '.json'),
    checks = read('.', name + '.review.json')
  assert.equal(runId, sequence.runId)
  assert.equal(frames, 720)
  assert.equal(checks.zero_pairs, 0)
  assert.equal(Math.max(...checks.lags.map(Math.abs)), 0)
  const sha256 = createHash('sha256')
    .update(readFileSync(name + '.mp4'))
    .digest('hex')
  return {
    name,
    sha256,
    frames,
    probe,
    audio,
    minimumCorrelation: checks.minimum_correlation,
    zeroPairs: checks.zero_pairs
  }
})
writeFileSync('capture-report.json', JSON.stringify(report, null, 2))
console.log('Verified', report.master.n, report.rotary.n, report.products.length)
