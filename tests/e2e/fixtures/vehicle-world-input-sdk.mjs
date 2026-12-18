import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact } from '@framegantry/sdk'

const root = process.cwd()
const project = join(root, 'out', 'vehicle-world-input')
const component = join(project, 'components/shots/game-race')
mkdirSync(component, { recursive: true })
if (!existsSync(join(project, 'node_modules')))
  symlinkSync(join(root, 'node_modules'), join(project, 'node_modules'), 'dir')
cpSync(join(root, 'node_modules/@framegantry/sdk/components/shots/game-race'), component, { recursive: true })
const sceneFile = join(component, 'assets/scene.json')
const manifestFile = join(component, 'manifest.json')
const scene = JSON.parse(readFileSync(sceneFile, 'utf8'))
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
const [kart, pylon] = scene.entities
kart.transform.position = [0, 0.45, 0]
pylon.transform.position = [0.5, 0.45, 0]
scene.entities = [kart, pylon]
delete scene.game.ai
scene.terrain.heightScale = 0.01
scene.game.vehicle.start = { position: [0, 0.45, 0], heading: 0 }
scene.game.vehicle.drag = 1
scene.game.inputs = [
  { frame: 0, action: 'throttle', value: 0.4 },
  { frame: 3, action: 'throttle', value: 0 }
]
const original = structuredClone(scene.game.inputs)
const width = 320,
  height = 180,
  fps = 24
const themeId = 'dark-grid'
const input = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'real-contact-prefix', fps, width, height, durationFrames: 90 * fps, seed: 7 },
  theme: { base: themeId },
  components: [{ path: 'race', stage: 'three', component: { id: 'shot.game-race', version: '1.0.0' } }]
}
function save() {
  const bytes = Buffer.from(JSON.stringify(scene))
  Object.assign(
    manifest.assets.find(({ path }) => path === 'assets/scene.json'),
    {
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex')
    }
  )
  writeFileSync(sceneFile, bytes)
  writeFileSync(manifestFile, JSON.stringify(manifest))
}
function receipt(capture) {
  const prefix = '__renderSdk:vehicle-prepared '
  const chunks = new Map()
  for (const line of capture.first.renderLog.text.split('\n')) {
    if (line.includes(prefix)) {
      const value = JSON.parse(line.split(prefix)[1])
      chunks.set(value.index, value.data)
    }
  }
  assert.ok(chunks.size > 0)
  const result = JSON.parse(
    Buffer.concat([...chunks].sort(([a], [b]) => a - b).map(([, data]) => Buffer.from(data, 'base64'))).toString()
  )
  assert.equal(result.sourceClock, undefined, 'test must exercise the default source clock')
  return result.receipts[0]
}
async function at(tag, start, end, outDir = join(project, 'persistent')) {
  const { artifact, plan } = await compileAssembly(input, {
    root: project,
    outDir: join(project, 'build-' + tag),
    themeId,
    theme: loadTheme(root, themeId)
  })
  const framesDir = join(project, 'frames-' + tag)
  const actual = await renderArtifact(artifact, plan, {
    root: project,
    outDir,
    framesDir,
    resume: true,
    selfCompare: false,
    workers: 1,
    envDrift: false,
    segments: [{ index: 0, start, end, frames: end - start + 1 }],
    argv: buildHyperframesArgv({
      compositionFile: artifact.entry,
      outDir: framesDir,
      fps,
      compositionWidth: width,
      compositionHeight: height,
      workers: 1,
      envDrift: false
    })
  })
  return { actual, receipt: receipt(actual) }
}

save()
const boundary = await at('zero-time-before-adoption', 0, 0, join(project, 'zero-time-only'))
assert.equal(boundary.receipt.steps, 1)
assert.equal(boundary.receipt.checkpoint.state.sourceStep, 0)
assert.equal(boundary.receipt.checkpoint.state.contactPrefix.count, 0)
assert.equal(boundary.receipt.checkpoint.state.motion.x, 0, 'the initial correction did not change committed motion')
assert.deepEqual(boundary.receipt.contacts, [], 'a terminal proposal cannot publish a known zero-time contact')
const first = await at('first-contact', 0, 3)
assert.equal(boundary.actual.finalFrames.frameFileSha256[0], first.actual.finalFrames.frameFileSha256[0])
assert.equal(first.receipt.contacts.length, 1)
assert.equal(first.receipt.contacts[0].seconds, 0)
assert.equal(first.receipt.contacts[0].contact.kind, 'initial-correction')
assert.equal(first.receipt.contacts[0].contact.ownerId, pylon.id)
assert.ok(first.receipt.contacts[0].contact.incoming.every((v) => v === 0))
assert.ok(first.receipt.contacts[0].contact.outgoing.every((v) => v === 0))
const old = await at('before-edit', 27, 28)
assert.equal(old.receipt.adopted.nextFrame, 4)
assert.equal(old.receipt.checkpoint.state.contactPrefix.count, 1)
// The previous output at 28 sampled the current step's right boundary. A
// control edit there invalidates that evidence; changing only 29 does not.
scene.game.inputs = [...original, { frame: 29, action: 'steer', value: 0.2 }]
save()
const editAfter = await at('edit-after-prefix', 29, 32)
assert.equal(editAfter.receipt.adopted.nextFrame, 29)
scene.game.inputs = [...original, { frame: 28, action: 'steer', value: 0.2 }]
save()
const editAt = await at('edit-read-boundary', 29, 32)
assert.equal(editAt.receipt.adopted.nextFrame, 4)
assert.equal(editAt.receipt.checkpoint.state.contactPrefix.count, 1)
const late = fps * 87
const long = await at('seal-long-contact-prefix', late - 3, late - 1)
const warm = await at('resume-long-contact-prefix', late, late + 1)
const cold = await at('cold-long-contact-prefix', late, late + 1, join(project, 'cold'))
assert.equal(warm.receipt.adopted.nextFrame, late)
assert.equal(cold.receipt.adopted, null)
assert.equal(warm.receipt.checkpoint.state.contactPrefix.count, 1)
for (const row of [long, warm, cold]) {
  assert.deepEqual(row.receipt.checkpoint.state.contactPrefix, first.receipt.checkpoint.state.contactPrefix)
  assert.deepEqual(row.receipt.contacts, [])
}
assert.deepEqual(warm.receipt.checkpoint.state.motion, cold.receipt.checkpoint.state.motion)
assert.deepEqual(warm.actual.finalFrames.frameFileSha256, cold.actual.finalFrames.frameFileSha256)
const archive = join(project, 'persistent', '.vehicle-continuation')
const name = readdirSync(archive, { recursive: true }).find(
  (file) => basename(file).startsWith(String(late + 2).padStart(12, '0') + '-') && file.endsWith('.json')
)
assert.ok(name)
const physicsFile = join(archive, name)
const bytes = readFileSync(physicsFile)
const outputs = [physicsFile + '.view', physicsFile + '.trace']
const previousDerived = outputs.map((file) => readFileSync(file))
for (const suffix of ['.view', '.trace']) {
  const blocked = physicsFile + suffix
  rmSync(blocked)
  mkdirSync(blocked)
}
const noDerived = await at('both-derived-targets-blocked', late, late + 1)
assert.deepEqual(noDerived.actual.finalFrames.frameFileSha256, warm.actual.finalFrames.frameFileSha256)
assert.deepEqual(readFileSync(physicsFile), bytes)
assert.deepEqual(noDerived.receipt.checkpoint.state.contactPrefix, warm.receipt.checkpoint.state.contactPrefix)
for (const [cycle, external] of [
  [0, 1],
  [1, 0]
]) {
  const elsewhere = join(project, 'external-cache-fixture-' + external)
  writeFileSync(elsewhere, previousDerived[external])
  for (const file of outputs) rmSync(file, { force: true, recursive: true })
  symlinkSync(outputs[cycle], outputs[cycle])
  symlinkSync(elsewhere, outputs[external])
  const isolated = await at('cache-links-' + cycle, late, late + 1)
  assert.deepEqual(isolated.actual.finalFrames.frameFileSha256, warm.actual.finalFrames.frameFileSha256)
  assert.deepEqual(readFileSync(physicsFile), bytes)
  assert.deepEqual(readFileSync(elsewhere), previousDerived[external])
}
console.log(
  JSON.stringify({
    physicalSeconds: 87,
    sampledBoundary: {
      evaluations: boundary.receipt.steps,
      committedTick: boundary.receipt.checkpoint.state.sourceStep,
      contacts: boundary.receipt.checkpoint.state.contactPrefix.count,
      equalsContinuousFirstFrame: true
    },
    firstContact: first.receipt.contacts[0],
    firstContactPrefix: first.receipt.checkpoint.state.contactPrefix,
    boundaryEditAdopts: editAt.receipt.adopted.nextFrame,
    nextFrameEditAdopts: editAfter.receipt.adopted.nextFrame,
    stillPublishesWithBothDerivedTargetsBlocked: true,
    publishesWithBothKindsOfDerivedSymlinksWithoutChangingExternalFiles: true,
    realLongResumeSteps: warm.receipt.steps,
    realLongColdSteps: cold.receipt.steps,
    actualFramePngSha256: warm.actual.finalFrames.frameFileSha256
  })
)
