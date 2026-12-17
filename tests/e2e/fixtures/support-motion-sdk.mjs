import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'
const root = process.cwd()
const example = 'node_modules/@framegantry/sdk/examples/scenery'
const assets = join(example, 'components/shots/support-study')
cpSync(assets, 'components/shots/support-study', { recursive: true })
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const observed = {}
try {
  const order = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.625]
  for (const fps of [24, 60]) {
    const outputs = {}
    for (const impact of ['hit', 'miss', 'floor', 'floor-miss']) {
      const scene = JSON.parse(readFileSync(join(example, 'support-study.json'), 'utf8'))
      Object.assign(scene.composition, { fps, durationFrames: fps * 1.75 })
      scene.components[0].slots = { impact }
      const outDir = join(root, 'out', 'support-clock', String(fps), impact)
      mkdirSync(outDir, { recursive: true })
      const { artifact } = await compileAssembly(scene, {
        root,
        outDir,
        themeId: scene.theme.base,
        theme: loadTheme(root, scene.theme.base)
      })
      const verify = async (seeks, group) => {
        const page = await browser.newPage()
        try {
          const errors = [],
            audio = []
          page.on('pageerror', (error) => errors.push(String(error)))
          page.on('console', (message) => {
            const match = /^__renderSdk:contact-audio-event (.*)$/.exec(message.text())
            if (match) audio.push(JSON.parse(match[1]).event)
          })
          await page.setViewport({ width: scene.composition.width, height: scene.composition.height })
          await page.goto(pathToFileURL(artifact.entry).href)
          assert.equal(
            await page.evaluate(async () => {
              await window.__ready
              return window.__renderSdk.ready.ok
            }),
            true
          )
          const shots = []
          for (const seconds of seeks) {
            await page.evaluate((seconds) => {
              window.__timelines['support-study'].time(seconds)
            }, seconds)
            const shot = Buffer.from(await page.screenshot())
            writeFileSync(join(outDir, group + '-' + seconds + '.png'), shot)
            shots.push(sha(shot))
          }
          assert.deepEqual(errors, [])
          return { shots, audio: [...new Map(audio.map((value) => [JSON.stringify(value), value])).values()] }
        } finally {
          await page.close()
        }
      }
      const forward = await verify(order, 'forward')
      assert.equal(forward.audio.length, impact.endsWith('miss') ? 0 : 1)
      assert.ok(new Set(forward.shots).size >= 5, 'moving scene must visibly change')
      if (!impact.endsWith('miss')) {
        assert.ok(forward.audio[0].time > 0.51 && forward.audio[0].time < 1.35)
        assert.equal(forward.audio[0].subject, 'sample')
      }
      const reverse = await verify(order.slice().reverse(), 'reverse')
      assert.deepEqual(reverse.shots, forward.shots.slice().reverse())
      const cold = await verify([1.25], 'cold')
      assert.deepEqual(cold.shots, [forward.shots[4]])
      assert.deepEqual(reverse.audio, forward.audio)
      outputs[impact] = forward
    }
    assert.notEqual(outputs.hit.shots[5], outputs.miss.shots[5], 'the water remains perturbed after the prop leaves')
    assert.notEqual(outputs.floor.shots[4], outputs['floor-miss'].shots[4], 'an adopted impact wets the floor')
    assert.equal(
      outputs.floor.shots[6],
      outputs['floor-miss'].shots[6],
      'only the bounded footprint changes, and it returns to dry'
    )
    observed[fps] = outputs
  }
  for (const impact of ['hit', 'floor']) assert.deepEqual(observed[24][impact].audio, observed[60][impact].audio)
  writeFileSync('out/support-clock/observed.json', JSON.stringify(observed, null, 2))
  console.log(JSON.stringify(observed))
} finally {
  await browser.close()
}
