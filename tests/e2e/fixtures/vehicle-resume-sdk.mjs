import assert from 'node:assert/strict'
import { readFileSync, rmSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { compileAssembly, loadTheme, buildHyperframesArgv, renderArtifact } from '@framegantry/sdk'
const root = process.cwd()
const mode = process.argv[2]
const themeId = 'dark-grid',
  fps = 24,
  width = 640,
  height = 360
const { artifact, plan } = await compileAssembly(
  {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'checkpoint-race', width, height, fps, durationFrames: 120, seed: 21 },
    theme: { base: themeId },
    components: [
      { path: 'badge', stage: 'dom', component: { id: 'effect.pulse', version: '1.0.0' } },
      {
        path: 'race',
        startFrame: 8,
        durationFrames: 112,
        rect: { x: 0, y: 0, w: width / 2, h: height },
        stage: 'three',
        component: { id: 'shot.game-race', version: '1.0.0' }
      },
      {
        path: 'second-race',
        startFrame: 14,
        durationFrames: 106,
        rect: { x: width / 2, y: 0, w: width / 2, h: height },
        stage: 'three',
        component: { id: 'shot.game-race', version: '1.0.0' }
      }
    ]
  },
  { root, outDir: join(root, 'build'), themeId, theme: loadTheme(root, themeId) }
)
const outDir = join(root, mode === 'baseline' ? mode : 'restart')
const framesDir = join(outDir, 'frames')
const segments = [
  { index: 0, start: 0, end: 21, frames: 22 },
  { index: 1, start: 22, end: 32, frames: 11 }
]
const buildArgv = (range) =>
  buildHyperframesArgv({
    compositionFile: artifact.entry,
    outDir: framesDir,
    fps,
    compositionWidth: width,
    compositionHeight: height,
    workers: 1,
    envDrift: false,
    ...(range ? { range } : {})
  })
console.error(
  JSON.stringify({
    mode,
    slices: plan.components.map(({ id, startFrame, endFrame }) => ({ id, startFrame, endFrame }))
  })
)
const captured = await renderArtifact(artifact, plan, {
  root,
  outDir,
  framesDir,
  workers: 1,
  envDrift: false,
  selfCompare: false,
  argv: buildArgv(),
  buildArgv,
  segments,
  resume: mode !== 'baseline'
})
assert.equal(captured.finalFrames.count, 33)
assert.equal(captured.first.renderEnv.rasterBackend, 'chrome-gpu')
const hashes = captured.finalFrames.frameFileSha256
assert.ok(hashes.length === 33 && new Set(hashes).size > 3)
const facts = captured.segments.map((s) => {
  const meta = JSON.parse(readFileSync(join(s.dir, 'segment.meta.json'), 'utf8'))
  const log = readFileSync(s.logPath, 'utf8')
  const parts = new Map()
  for (const line of log.split('\n')) {
    const prefix = '__renderSdk:vehicle-prepared '
    if (!line.includes(prefix)) continue
    const chunk = JSON.parse(line.slice(line.indexOf(prefix) + prefix.length))
    if (chunk.nonce !== meta.vehicleCaptureNonce) continue
    if (parts.has(chunk.index)) assert.deepEqual(parts.get(chunk.index), chunk)
    else parts.set(chunk.index, chunk)
  }
  const receipts = []
  if (parts.size) {
    const ordered = [...parts.values()].sort((a, b) => a.index - b.index)
    assert.equal(ordered.length, ordered[0].count)
    const r = JSON.parse(Buffer.concat(ordered.map((part) => Buffer.from(part.data, 'base64'))).toString('utf8'))
    for (const { checkpoint, steps, contacts, adopted } of r.receipts) {
      const path = checkpoint.owner.instancePath
      const instance = plan.components.find((component) => component.instancePath === path)
      assert.ok(instance, 'the receipt names an actual planned instance')
      const localEnd = Math.min(r.to, instance.endFrame) - instance.startFrame
      assert.equal(checkpoint.state.nextFrame, localEnd)
      const stop = checkpoint.state.sourceStep
      assert.equal(stop, localEnd - 1, 'default source clock commits through the start of the last drawn frame')
      const start = adopted?.sourceStep ?? 0
      if (adopted) assert.equal(adopted.nextFrame, r.from - instance.startFrame)
      const committedSteps = stop - start
      assert.equal(steps, committedSteps + 1, 'one evaluation reads the right side but does not commit that step')
      assert.ok(
        contacts.every((contact) => contact.step < stop),
        'the final proposal did not publish a contact'
      )
      receipts.push({ path, from: r.from, to: r.to, start, stop, committedSteps, localEnd })
    }
  }
  return { id: s.index, reused: !!s.reused, job: !!meta.vehicleCaptureNonce, receipts }
})
assert.ok(
  !readdirSync(dirname(artifact.entry)).some((name) => name.startsWith('vehicle-capture-')),
  'owned job pages are removed'
)
if (mode === 'baseline')
  assert.deepEqual(
    facts.map((f) => f.job),
    [false, false]
  )
else {
  assert.deepEqual(
    facts.map((f) => [f.job, f.reused]),
    [
      [true, mode === 'resume'],
      [true, false]
    ]
  )
  assert.deepEqual(
    facts.map((f) => f.receipts),
    [
      [
        { path: 'race', from: 0, to: 22, start: 0, stop: 13, committedSteps: 13, localEnd: 14 },
        { path: 'second-race', from: 0, to: 22, start: 0, stop: 7, committedSteps: 7, localEnd: 8 }
      ],
      [
        { path: 'race', from: 22, to: 33, start: 13, stop: 24, committedSteps: 11, localEnd: 25 },
        { path: 'second-race', from: 22, to: 33, start: 7, stop: 18, committedSteps: 11, localEnd: 19 }
      ]
    ]
  )
  assert.deepEqual(hashes, JSON.parse(readFileSync(join(root, 'baseline.json'), 'utf8')).hashes)
}
console.log(JSON.stringify({ hashes, facts, launches: captured.launches }, null, 2))
if (mode === 'seed') rmSync(join(captured.segments[1].dir, 'segment.meta.json'))
