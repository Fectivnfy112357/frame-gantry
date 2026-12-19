import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'

const root = process.cwd()
assert.equal(existsSync(join(root, 'packages/engine')), false, 'use an installed package, not an engine checkout')
const example = join(root, 'node_modules/@framegantry/sdk/examples/scenery')
const component = join(root, 'components/shots/support-study')
cpSync(join(example, 'components/shots/support-study'), component, { recursive: true })
const module = join(component, 'src/index.ts')
const original = readFileSync(module, 'utf8')
const scope = join(root, 'out/floor-rebound-sdk')
const compileOnly = process.argv.includes('--compile-only')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const cases = [
  { name: 'fall', fps: 24, release: 0.51 },
  { name: 'bounce', fps: 24, release: 0.51, e: 0.5 },
  { name: 'alternate-camera', fps: 24, release: 0.51, e: 0.5, camera: true },
  { name: 'late-fall', fps: 24, release: 0.65 },
  { name: 'late-bounce', fps: 24, release: 0.65, e: 0.5 },
  { name: 'bounce-60fps', fps: 60, release: 0.51, e: 0.5 }
]

function replaceOnce(source, needle, replacement) {
  assert.equal(source.split(needle).length, 2, 'packaged support-study author point changed: ' + needle)
  return source.replace(needle, replacement)
}

async function build(spec) {
  let source = original
  source = replaceOnce(
    source,
    '    el.take =',
    '    el.proofScene = ctx.scene; el.proofCamera = ctx.camera\n    el.take ='
  )
  source = replaceOnce(source, 'to: [0.85, 1.1, 0],', 'to: [-0.65 + 0.35 * ((ctx.frames - 1) / ctx.fps), 1.1, 0],')
  source = replaceOnce(
    source,
    '          releaseSeconds: 0.51,\n          toSeconds: 1.5',
    '          releaseSeconds: ' +
      spec.release +
      ',\n          toSeconds: 2.7' +
      (spec.e === undefined ? '' : ',\n          restitution: ' + spec.e)
  )
  if (spec.camera)
    source = replaceOnce(
      source,
      "camera: { type: 'fixed', position: [3.2, 2.8, 6.5], lookAt: [0, 1, 0] }",
      "camera: { type: 'path', points: [[-4.5, 2.0, 5.0], [-1.2, 3.1, 5.4]], lookAt: [0.1, 0.8, 0.2], ease: 'linear' }"
    )
  source = replaceOnce(
    source,
    '    el.take.setFrame(clock)',
    `    el.take.setFrame(clock)
    const prop = el.proofScene.getObjectByName('supported-drop:sample')
    const floor = el.proofScene.getObjectByName('contact-wetness:yard')
    globalThis.floorReboundProof = {
      seconds: clock.localFrame / clock.fps,
      position: prop.position.toArray(),
      quaternion: prop.quaternion.toArray(),
      visible: prop.visible,
      camera: el.proofCamera.position.toArray(),
      wet: Array.from(floor.material.uniforms.coverage.value.image.data),
      events: el.take.impacts
    }`
  )
  writeFileSync(module, source)
  const scene = JSON.parse(readFileSync(join(example, 'support-study.json'), 'utf8'))
  Object.assign(scene.composition, { fps: spec.fps, durationFrames: spec.fps * 3 })
  scene.components[0].slots = { impact: 'floor' }
  const outDir = join(scope, spec.name)
  mkdirSync(outDir, { recursive: true })
  const { artifact } = await compileAssembly(scene, {
    root,
    outDir,
    themeId: scene.theme.base,
    theme: loadTheme(root, scene.theme.base)
  })
  assert.equal(existsSync(artifact.entry), true)
  return { ...spec, scene, outDir, entry: artifact.entry }
}

const builds = []
try {
  for (const spec of cases) builds.push(await build(spec))
} finally {
  writeFileSync(module, original)
}
if (compileOnly) {
  console.log(JSON.stringify({ mode: 'compile-only', builds: builds.map(({ name, entry }) => ({ name, entry })) }))
} else {
  await witness(builds)
}

// Independent derivation from the package example's authored box, top anchor,
// release offset and constant carrier speed. No solver or trial render is an oracle.
function reference(spec) {
  const g = 9.81
  const w = 1.2
  const u = 0.35
  const r = spec.release
  const y0 = 1.1 + 0.02 + 0.12 / 2 + 0.28
  const flight = Math.sqrt((2 * y0) / g)
  const hit = r + flight
  const co = Math.cos(w * r),
    si = Math.sin(w * r)
  const rx = (0.25 + 0.52) * co + 0.26 * si
  const rz = -(0.25 + 0.52) * si + 0.26 * co
  const x0 = -0.65 + u * r + rx,
    z0 = rz
  const vx = u + w * rz,
    vz = -w * rx
  const vy = -g * flight
  const up = -vy * (spec.e ?? 0)
  const settle = (2 * up) / g
  return {
    hit,
    contact: [x0 + vx * flight, 0, z0 + vz * flight],
    incoming: [vx, vy, vz],
    sample(seconds) {
      const t = seconds - r
      const after = seconds - hit
      const x = x0 + t * vx,
        z = z0 + t * vz
      let y = y0 - (g / 2) * t * t
      if (spec.e !== undefined && after >= 0) {
        // All selected proofs before/at the second landing are in bounds;
        // no observed return/sliding row can use outside-footprint geometry.
        assert.ok(Math.abs(x) < 2 && Math.abs(z) < 1.6)
        y = after < settle ? up * after - (g / 2) * after * after : 0
      }
      return { position: [x, y, z], quaternion: [0, Math.sin((w * seconds) / 2), 0, Math.cos((w * seconds) / 2)] }
    }
  }
}

function near(actual, expected, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 2e-11, label + ': ' + actual + ' != ' + expected)
}
function vector(actual, expected, label) {
  assert.equal(actual.length, expected.length)
  for (const [axis, value] of expected.entries()) near(actual[axis], value, label + '[' + axis + ']')
}

async function witness(built) {
  const { default: puppeteer } = await import('puppeteer-core')
  const browser = await puppeteer.launch({
    executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  const order = [0.75, 1, 1.25, 1.5, 1.75]
  const frame = 1.25
  const observed = {}
  try {
    for (const spec of built) {
      const expected = reference(spec)
      const gather = async (seeks, label) => {
        const page = await browser.newPage()
        const audio = []
        const errors = []
        page.on('pageerror', (error) => errors.push(String(error)))
        page.on('console', (message) => {
          const value = /^__renderSdk:contact-audio-event (.*)$/.exec(message.text())
          if (value) audio.push(JSON.parse(value[1]).event)
        })
        try {
          await page.setViewport({ width: spec.scene.composition.width, height: spec.scene.composition.height })
          await page.goto(pathToFileURL(spec.entry).href)
          assert.equal(
            await page.evaluate(async () => {
              await window.__ready
              return window.__renderSdk.ready.ok
            }),
            true
          )
          const rows = []
          for (const seconds of seeks) {
            const row = await page.evaluate((seconds) => {
              window.__timelines['support-study'].time(seconds)
              return globalThis.floorReboundProof
            }, seconds)
            near(row.seconds, seconds, spec.name + ' source clock')
            const states = expected.sample(seconds)
            assert.equal(row.visible, true)
            vector(row.position, states.position, spec.name + ' position at ' + seconds)
            vector(row.quaternion, states.quaternion, spec.name + ' spin at ' + seconds)
            assert.equal(row.events.length, 1)
            const event = row.events[0]
            assert.equal(event.subjectId, 'sample')
            assert.equal(event.surfaceId, 'yard')
            assert.equal(event.crossingIndex, 0)
            assert.equal(event.kind, 'enter')
            near(event.seconds, expected.hit, spec.name + ' impact second')
            vector(event.worldNormal, [0, 1, 0], spec.name + ' normal')
            vector(event.worldPoint, expected.contact, spec.name + ' finite hit')
            vector(event.relativeVelocity, expected.incoming, spec.name + ' pre-impact relative velocity')
            const { wet, ...rest } = row
            assert.ok(wet.length > 0 && wet.every(Number.isFinite))
            const result = { ...rest, wetDigest: sha(JSON.stringify(wet)), wetActive: wet.some((value) => value > 0) }
            if (seconds === frame) {
              const png = Buffer.from(await page.screenshot())
              writeFileSync(join(spec.outDir, label + '.png'), png)
              result.screenshot = sha(png)
            }
            rows.push(result)
          }
          assert.deepEqual(errors, [])
          assert.equal(audio.length, 1, spec.name + ' publishes one auditable first-contact cue')
          assert.equal(audio[0].subject, 'sample')
          near(audio[0].time, expected.hit, spec.name + ' audio cue')
          return { rows, audio }
        } finally {
          await page.close()
        }
      }
      const forward = await gather(order, 'forward')
      const reverse = await gather([...order].reverse(), 'reverse')
      const cold = await gather([frame], 'cold')
      assert.deepEqual(reverse.rows, [...forward.rows].reverse())
      assert.deepEqual(cold.rows, [forward.rows[order.indexOf(frame)]])
      assert.deepEqual(reverse.audio, forward.audio)
      assert.deepEqual(cold.audio, forward.audio)
      assert.equal(forward.rows[0].wetActive, false)
      assert.equal(forward.rows[order.indexOf(frame)].wetActive, true)
      observed[spec.name] = forward
    }
    for (const [a, b] of [
      ['fall', 'bounce'],
      ['late-fall', 'late-bounce']
    ]) {
      const before = observed[a],
        after = observed[b]
      assert.deepEqual(before.audio, after.audio)
      assert.deepEqual(
        before.rows.map((row) => row.wetDigest),
        after.rows.map((row) => row.wetDigest)
      )
      const qa = before.rows[order.indexOf(frame)],
        qb = after.rows[order.indexOf(frame)]
      assert.ok(qa.position[1] < 0 && qb.position[1] > 0)
      assert.notEqual(qa.screenshot, qb.screenshot, 'formal rendered images show the different above-floor position')
    }
    assert.ok(observed['late-bounce'].audio[0].time > observed.bounce.audio[0].time + 0.13)
    const camera = observed['alternate-camera'],
      bounce = observed.bounce
    assert.deepEqual(camera.audio, bounce.audio)
    for (const [i, row] of camera.rows.entries()) {
      const original = bounce.rows[i]
      assert.deepEqual(row.position, original.position)
      assert.deepEqual(row.quaternion, original.quaternion)
      assert.deepEqual(row.events, original.events)
      assert.equal(row.wetDigest, original.wetDigest)
    }
    const imageSample = order.indexOf(frame)
    assert.notDeepEqual(camera.rows[imageSample].camera, bounce.rows[imageSample].camera)
    assert.notEqual(camera.rows[imageSample].screenshot, bounce.rows[imageSample].screenshot)
    for (const [i, row] of observed['bounce-60fps'].rows.entries())
      vector(row.position, bounce.rows[i].position, '24/60 common-second adopted origin')
    writeFileSync(join(scope, 'observed.json'), JSON.stringify({ observed, order }, null, 2))
    console.log(JSON.stringify({ observed, order }))
  } finally {
    await browser.close()
  }
}
