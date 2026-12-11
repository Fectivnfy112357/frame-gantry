import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import puppeteer from 'puppeteer-core'
import { brief, candidate, drawHandCanvas, viewport } from '../fixtures/quality-qp1/scene.ts'

const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const color = (png: PNG, x: number, y: number) =>
  Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3))

test(
  'CT-QP1-01 横竖两种规格的五原子和线簇真实可见，乱序同帧一致',
  { skip: !process.env.QP1_CHROME && 'opt-in: set QP1_CHROME to the agreed capture browser' },
  async () => {
    const executablePath = process.env.QP1_CHROME
    assert.ok(executablePath, 'set QP1_CHROME to the agreed Chromium binary')
    const browser = await puppeteer.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb', '--allow-file-access-from-files']
    })
    console.log('capture-browser=' + (await browser.version()), 'node=' + process.version)
    const dest = process.env.QP1_OUTPUT
    if (dest) mkdirSync(dest, { recursive: true })
    try {
      const page = await browser.newPage()
      for (const delivery of ['initial', 'variant'] as const) {
        const [width, height, frames] = viewport(delivery)
        await page.setViewport({ width, height, deviceScaleFactor: 1 })
        for (const mode of ['candidate', 'hand-canvas'] as const) {
          const observed: string[] = []
          await page.setContent('<html><body style="margin:0"><div id="surface"></div></body></html>')
          const surface = await page.$('#surface')
          assert.ok(surface)
          if (mode === 'hand-canvas') {
            await surface.evaluate(
              (root, width, height) => {
                const c = document.createElement('canvas')
                c.width = width
                c.height = height
                root.append(c)
              },
              width,
              height
            )
          }
          for (const [i, frame] of [frames - 12, 0, 29, frames - 12].entries()) {
            if (mode === 'candidate') {
              await surface.evaluate(
                (root, html) => {
                  root.innerHTML = html
                },
                candidate(delivery, frame)
              )
            } else {
              await surface.evaluate(
                (root, script, data, frame, frames) => {
                  const canvas = root.querySelector('canvas')!
                  const draw = Function('return (' + script + ')')() as typeof drawHandCanvas
                  draw(canvas, data, frame, frames)
                },
                drawHandCanvas.toString(),
                brief,
                frame,
                frames
              )
            }
            assert.equal(
              await surface.evaluate((root) => root === document.querySelector('#surface')),
              true,
              'must retain the same page surface'
            )
            const bytes = await page.screenshot({ type: 'png' })
            const png = PNG.sync.read(Buffer.from(bytes))
            const s = Math.min(width / 320, height / 180),
              x0 = (width - 320 * s) / 2,
              y0 = (height - 180 * s) / 2
            const at = (x: number, y: number) => color(png, Math.floor(x0 + s * x), Math.floor(y0 + s * y))
            const bg = [16, 24, 32]
            assert.deepEqual(at(20, 24), [244, 244, 244], mode + ' solid')
            assert.deepEqual(at(50, 44), bg, mode + ' hole')
            assert.deepEqual(at(117, 45), bg, mode + ' ring center')
            assert.deepEqual(at(135, 45), [255, 170, 34], mode + ' ring')
            assert.deepEqual(at(155, 30), [85, 238, 221], mode + ' dash stroke')
            assert.deepEqual(at(165, 30), bg, mode + ' dash gap')
            assert.ok(at(215, 28)[2]! > at(299, 28)[2]!, mode + ' linear gradient')
            assert.ok(at(258, 45)[1]! > at(258, 23)[1]!, mode + ' radial highlight')
            assert.deepEqual(at(29, 80), [244, 244, 244], mode + ' glyph')
            let waterPixels = 0
            for (let y = 103; y < 149; y++) for (let x = 25; x < 292; x += 3) if (at(x, y)[1]! > 100) waterPixels++
            assert.ok(waterPixels > 0, mode + ' water')
            assert.deepEqual(at(17, 120), bg, mode + ' clip')
            if (delivery === 'variant') assert.deepEqual(color(png, 180, 120), bg, mode + ' portrait letterbox')
            const sha = digest(bytes)
            observed.push(sha)
            if (dest && i !== 3) writeFileSync(join(dest, delivery + '-' + mode + '-' + frame + '.png'), bytes)
            console.log(delivery, mode, frame, width + 'x' + height, sha, 'waterSamples=' + waterPixels)
          }
          assert.equal(observed[0], observed[3], mode + ' seek')
          assert.equal(observed[1], observed[2], mode + ' hold')
          assert.notEqual(observed[0], observed[1], mode + ' progress')
        }
      }
    } finally {
      await browser.close()
    }
  }
)
