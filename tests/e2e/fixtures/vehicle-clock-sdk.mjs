import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact, runAssembly } from '@framegantry/sdk'

const mode = process.argv[2]
assert.ok(mode === 'clock' || mode === 'reopen', 'select the clock or reopen case')
const root = process.cwd()
const dir = join(root, 'components/shots/game-race')
const vehicleClock = { instancePath: 'race', authoredFps: 24, physicsFps: 120, maxStepsPerOutputFrame: 5 }
const width = 320,
  height = 180,
  themeId = 'dark-grid'
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const report = {}
const theme = loadTheme(root, themeId)
try {
  mkdirSync(dir, { recursive: true })
  cpSync(join(root, 'node_modules/@framegantry/sdk/components/shots/game-race'), dir, { recursive: true })
  const scenePath = join(dir, 'assets/scene.json')
  const scene = read(scenePath)
  delete scene.water
  scene.terrain.heightScale = 0.01
  const [kart, pylon] = scene.entities
  kart.transform.position = [0, 0.45, 0]
  pylon.transform.position = [0, 0.45, 2.5]
  scene.entities = [kart, pylon]
  Object.assign(scene.game.vehicle, {
    engineForce: 691200,
    drag: 0,
    maxSpeed: 120,
    grip: 1,
    start: { position: [0, 0.45, 0], heading: 0 }
  })
  delete scene.game.ai
  scene.game.inputs = [{ frame: 3, action: 'throttle', value: 1 }]
  const manifestPath = join(dir, 'manifest.json')
  const manifest = read(manifestPath)
  const writeScene = () => {
    const data = Buffer.from(JSON.stringify(scene))
    writeFileSync(scenePath, data)
    Object.assign(
      manifest.assets.find(({ path }) => path === 'assets/scene.json'),
      {
        bytes: data.length,
        sha256: createHash('sha256').update(data).digest('hex')
      }
    )
    writeFileSync(manifestPath, JSON.stringify(manifest))
  }
  writeScene()
  for (const fps of mode === 'clock' ? [24, 60] : [60]) {
    const durationFrames = fps + 1
    const doc = {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'clock-race', fps, width, height, durationFrames, seed: 21 },
      theme: { base: themeId },
      components: [{ path: 'race', stage: 'three', component: { id: 'shot.game-race', version: '1.0.0' } }]
    }
    const path = join(root, 'out/vehicle-' + mode + '-' + fps)
    const compiled = await compileAssembly(doc, { root, outDir: join(path, 'build'), theme, themeId })
    const mid = fps / 2
    const segments = [
      { index: 0, start: 0, end: mid - 1, frames: mid },
      { index: 1, start: mid, end: fps, frames: fps + 1 - mid }
    ]
    const run = (label, resume, profile = vehicleClock, spans = segments, target = compiled) => {
      const { artifact, plan } = target
      const outDir = join(path, label),
        framesDir = join(outDir, 'frames')
      const argv = buildHyperframesArgv({
        compositionFile: artifact.entry,
        outDir: framesDir,
        fps,
        compositionWidth: width,
        compositionHeight: height,
        workers: 1,
        envDrift: false
      })
      return renderArtifact(artifact, plan, {
        root,
        outDir,
        framesDir,
        workers: 1,
        envDrift: false,
        selfCompare: false,
        segments: spans,
        resume,
        ...(profile ? { vehicleClock: profile } : {}),
        argv
      })
    }
    const inspect = (capture) =>
      capture.segments.map((seg) => {
        const meta = capture.segments.length > 1 ? read(join(seg.dir, 'segment.meta.json')) : null
        const uniq = new Map()
        for (const line of readFileSync(seg.logPath, 'utf8').split('\n')) {
          const key = '__renderSdk:vehicle-prepared '
          if (line.includes(key)) {
            const chunk = JSON.parse(line.slice(line.indexOf(key) + key.length))
            if (!meta || chunk.nonce === meta.vehicleCaptureNonce) uniq.set(chunk.index, chunk)
          }
        }
        const records = [...uniq.values()].sort((a, b) => a.index - b.index)
        assert.ok(records.length && records[0].count === records.length, 'complete real browser receipt')
        const decoded = JSON.parse(
          Buffer.concat(records.map(({ data }) => Buffer.from(data, 'base64'))).toString('utf8')
        )
        assert.deepEqual(decoded.sourceClock, vehicleClock)
        return decoded.receipts[0]
      })
    if (mode === 'reopen') {
      // Store completed source steps 20 and 40. An edit at source
      // step 30 invalidates the later checkpoint, not the earlier one.
      const part = (start, end) => [{ index: 0, start, end, frames: end - start + 1 }]
      const early = await run('reopen', true, vehicleClock, part(0, 10))
      assert.equal(early.finalFrames.count, 11)
      const earlyReceipt = inspect(early)[0]
      const prefixFolder = join(path, 'reopen/.vehicle-continuation')
      const sealed = () =>
        readdirSync(prefixFolder, { recursive: true })
          .filter((file) => file.endsWith('.json'))
          .sort()
      const beforeSecondCapture = sealed()
      assert.equal(beforeSecondCapture.length, 1)
      const identicalEarly = await run('reopen', true, vehicleClock, part(0, 10))
      assert.deepEqual(identicalEarly.finalFrames.frameFileSha256, early.finalFrames.frameFileSha256)
      assert.deepEqual(sealed(), beforeSecondCapture, 'fresh capture nonce cannot create a duplicate physical capsule')
      const oldCapsule = join(prefixFolder, beforeSecondCapture[0])
      writeFileSync(oldCapsule, '{"body":"deliberately truncated capsule"}')
      await run('reopen', true, vehicleClock, part(0, 10))
      assert.deepEqual(sealed(), beforeSecondCapture, 'repair promotes the healthy same-name capsule, not a duplicate')
      const repairedWarm = inspect(await run('reopen', true, vehicleClock, part(11, 20)))[0]
      assert.equal(repairedWarm.adopted?.sourceStep, 20, 'an actual later capture uses the repaired capsule')
      scene.game.inputs[0].value = 0.75
      writeScene()
      const olderInputs = await compileAssembly(doc, {
        root,
        outDir: join(path, 'alternate-prefix-build'),
        theme,
        themeId
      })
      const alternateEarly = inspect(await run('reopen', true, vehicleClock, part(0, 10), olderInputs))[0]
      assert.equal(alternateEarly.checkpoint.state.sourceStep, earlyReceipt.checkpoint.state.sourceStep)
      assert.notEqual(alternateEarly.checkpoint.state.inputPrefix, earlyReceipt.checkpoint.state.inputPrefix)
      assert.equal(sealed().filter((file) => file.split('/').at(-1).startsWith('000000000011-')).length, 2)
      scene.game.inputs[0].value = 1
      scene.game.inputs.push({ frame: 6, action: 'steer', value: 1 })
      writeScene()
      const revised = await compileAssembly(doc, { root, outDir: join(path, 'revised-build'), theme, themeId })
      assert.notEqual(revised.credentialDigest, compiled.credentialDigest)
      const retained = await run('reopen', true, vehicleClock, [segments[1]], revised)
      const actualAdoption = inspect(retained)[0]
      assert.equal(actualAdoption.adopted?.sourceStep, 20)
      assert.equal(actualAdoption.adopted?.nextFrame, 11)
      assert.equal(actualAdoption.adopted?.inputPrefix, earlyReceipt.checkpoint.state.inputPrefix)
      const regenerated = await run('reopen-cold', false, vehicleClock, [segments[1]], revised)
      assert.deepEqual(retained.finalFrames.frameFileSha256, regenerated.finalFrames.frameFileSha256)
      assert.equal(inspect(regenerated)[0].steps - actualAdoption.steps, 20)
      scene.game.inputs[0].value = 0.5
      writeScene()
      const changedPrefix = await compileAssembly(doc, {
        root,
        outDir: join(path, 'prefix-edit-build'),
        theme,
        themeId
      })
      const rejected = await run('reopen', true, vehicleClock, [segments[1]], changedPrefix)
      const trueCold = await run('reopen-prefix-cold', false, vehicleClock, [segments[1]], changedPrefix)
      assert.deepEqual(rejected.finalFrames.frameFileSha256, trueCold.finalFrames.frameFileSha256)
      assert.equal(inspect(rejected)[0].steps, inspect(trueCold)[0].steps)
      console.log(
        JSON.stringify({
          reopened: actualAdoption.steps,
          adopted: actualAdoption.adopted,
          sameOutputColdSteps: inspect(regenerated)[0].steps,
          priorInputsChangedSteps: inspect(rejected)[0].steps
        })
      )
      continue
    }
    const baseline = await run('cold', false)
    if (fps === 60) {
      await assert.rejects(run('wrong-owner', false, { ...vehicleClock, instancePath: 'missing' }), /active admitted/)
      const ordinary = await run('ordinary', false, null, undefined)
      assert.notDeepEqual(ordinary.finalFrames.frameFileSha256, baseline.finalFrames.frameFileSha256)
      const single = await run('single', false, vehicleClock, [])
      assert.deepEqual(single.finalFrames.frameFileSha256, baseline.finalFrames.frameFileSha256)
      const delivery = await runAssembly(compiled, { vehicleClock, format: 'png-sequence' })
      assert.equal(delivery.frames, durationFrames)
      assert.equal(
        createHash('sha256')
          .update(readFileSync(join(delivery.framesDir, 'frame_000031.png')))
          .digest('hex'),
        baseline.finalFrames.frameFileSha256[30]
      )
    }
    const seeded = await run('resumed', true)
    rmSync(join(seeded.segments[1].dir, 'segment.meta.json'))
    const resumed = await run('resumed', true)
    assert.equal(resumed.first.renderEnv.rasterBackend, 'chrome-gpu')
    assert.deepEqual(
      resumed.segments.map(({ reused }) => !!reused),
      [true, false]
    )
    assert.equal(resumed.finalFrames.count, durationFrames)
    assert.deepEqual(resumed.finalFrames.frameFileSha256, baseline.finalFrames.frameFileSha256)
    assert.ok(new Set(resumed.finalFrames.frameFileSha256).size > 3)
    const cold = inspect(baseline),
      warm = inspect(resumed)
    assert.equal(cold[1].steps, 121)
    assert.equal(warm[0].steps, 61 - 120 / fps)
    assert.equal(warm[1].steps, 61 + 120 / fps)
    assert.ok(
      warm[0].contacts.length > 0,
      'real vehicle reaches a physical constraint after the authored frame-3 input'
    )
    assert.ok(warm[0].contacts.every(({ step }) => step >= 15))
    assert.deepEqual(warm[1].checkpoint.state.motion, cold[1].checkpoint.state.motion)
    report[fps] = {
      steps: warm.map(({ steps }) => steps),
      frames: durationFrames,
      warmMotion: warm[1].checkpoint.state.motion,
      contacts: warm.flatMap(({ contacts }) => contacts),
      contactPrefix: warm[1].checkpoint.state.contactPrefix,
      sharedHalfSecondFrame: resumed.finalFrames.frameFileSha256[mid]
    }
  }
  if (mode === 'clock') {
    assert.deepEqual(report[24].warmMotion, report[60].warmMotion)
    assert.deepEqual(report[24].contacts, report[60].contacts)
    assert.deepEqual(report[24].contactPrefix, report[60].contactPrefix)
    console.log(JSON.stringify(report))
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
