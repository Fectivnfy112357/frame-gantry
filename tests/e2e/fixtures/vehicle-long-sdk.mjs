import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact } from '@framegantry/sdk'

const root = process.cwd()
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
const width = 320
const height = 180
const show = (rows) => process.stdout.write(JSON.stringify(rows) + '\n')
const time = 87
const clock = { instancePath: 'race', authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 5 }
const input = (fps) => ({
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'long-race', fps, width, height, durationFrames: 90 * fps, seed: 7 },
  theme: { base: themeId },
  components: [{ path: 'race', stage: 'three', component: { id: 'shot.game-race', version: '1.0.0' } }]
})

function prepared(capture) {
  const prefix = '__renderSdk:vehicle-prepared '
  const chunks = new Map()
  for (const line of capture.first.renderLog.text.split('\n')) {
    if (!line.includes(prefix)) continue
    const value = JSON.parse(line.split(prefix)[1])
    chunks.set(value.index, value)
  }
  const rows = [...chunks.values()].sort((a, b) => a.index - b.index)
  assert.ok(rows.length && rows[0].count === rows.length)
  const result = JSON.parse(Buffer.concat(rows.map(({ data }) => Buffer.from(data, 'base64'))).toString('utf8'))
  assert.deepEqual(result.sourceClock, clock)
  return result.receipts[0]
}

const framesAtSameTime = []
for (const fps of [24, 25, 50, 60]) {
  const here = join(root, 'out', 'long-vehicle', String(fps))
  const source = input(fps)
  const compile = (name) => compileAssembly(source, { root, outDir: join(here, name), themeId, theme })
  const { artifact, plan } = await compile('initial-build')
  assert.equal(plan.fps, fps)
  const persistent = join(here, 'resume')
  const late = fps * time
  const checkpointDirectory = join(persistent, '.vehicle-continuation')
  const sealed = () => readdirSync(checkpointDirectory, { recursive: true }).filter((f) => f.endsWith('.json'))
  const at = (name, start, finish, build = { artifact, plan }, resume = true, persist = persistent) => {
    const outDir = persist
    const framesDir = join(here, name)
    return renderArtifact(build.artifact, build.plan, {
      root,
      outDir,
      framesDir,
      resume,
      selfCompare: false,
      workers: 1,
      envDrift: false,
      vehicleClock: clock,
      segments: [{ index: 0, start, end: finish, frames: finish - start + 1 }],
      argv: buildHyperframesArgv({
        compositionFile: build.artifact.entry,
        outDir: framesDir,
        fps,
        compositionWidth: width,
        compositionHeight: height,
        workers: 1,
        envDrift: false
      })
    })
  }
  // Compare the same late visible frame after a cold solve, a genuinely sealed
  // long source prefix, an identical reseal, and fallback when the newest is bad.
  // Only the inspected frames are encoded; the physical prefix is real (~10k ticks).
  const early = await at('seed-earlier', late - 6, late - 5)
  const earlyReceipt = prepared(early)
  const latest = await at('seed-latest', late - 4, late - 2)
  const latestReceipt = prepared(latest)
  assert.equal(latestReceipt.adopted?.nextFrame, late - 4)
  const last = sealed().find((path) => basename(path).startsWith(String(late - 1).padStart(12, '0') + '-'))
  assert.ok(last)
  const filename = join(checkpointDirectory, last)
  const bytes = statSync(filename).size
  const current = JSON.parse(JSON.parse(readFileSync(filename, 'utf8')).body)
  assert.ok(bytes < 64_000)
  assert.ok(current.checkpoint.state.chase?.position.length === 3)
  assert.equal(current.checkpoint.state.viewRows, null)
  const count = sealed().length
  const rewritten = await at('repeated-seal', late - 4, late - 2, await compile('reopened-build'))
  assert.equal(sealed().length, count)
  assert.deepEqual(rewritten.finalFrames.frameFileSha256, latest.finalFrames.frameFileSha256)
  const warm = await at('warm', late - 1, late)
  const cold = await at('cold', late - 1, late, await compile('cold-build'), true, join(here, 'cold-cache'))
  const warmReceipt = prepared(warm)
  const coldReceipt = prepared(cold)
  assert.equal(warmReceipt.adopted?.nextFrame, late - 1)
  assert.equal(coldReceipt.adopted, null)
  assert.ok(warmReceipt.steps < coldReceipt.steps && coldReceipt.steps > 10_000)
  assert.deepEqual(warmReceipt.checkpoint, coldReceipt.checkpoint)
  assert.deepEqual(warm.finalFrames.frameFileSha256, cold.finalFrames.frameFileSha256)
  writeFileSync(filename, '{"body":"damaged envelope"}')
  const recovered = await at('damaged-newest', late - 1, late, await compile('damage-build'))
  const recoveredReceipt = prepared(recovered)
  assert.equal(recoveredReceipt.adopted?.nextFrame, earlyReceipt.checkpoint.state.nextFrame)
  assert.deepEqual(recoveredReceipt.checkpoint, coldReceipt.checkpoint)
  assert.deepEqual(recovered.finalFrames.frameFileSha256, warm.finalFrames.frameFileSha256)
  show({
    fps,
    time,
    bytes,
    sourceSteps: warmReceipt.checkpoint.state.sourceStep,
    actualWarmSteps: warmReceipt.steps,
    actualColdSteps: coldReceipt.steps,
    fallbackSourceFrame: recoveredReceipt.adopted.nextFrame,
    events: warmReceipt.checkpoint.state.contactPrefix,
    framePngSha256: warm.finalFrames.frameFileSha256
  })
  // The last requested output is at the common t=87s source boundary.
  const final = warmReceipt.checkpoint.state
  assert.equal(final.sourceStep, time * clock.physicsFps)
  framesAtSameTime.push({ motion: final.motion, prefix: final.contactPrefix })
}
for (const row of framesAtSameTime) assert.deepEqual(row, framesAtSameTime[0])
show({ worldAndContactsAgreeAcrossFps: [24, 25, 50, 60], physicalSourceSecond: time })
