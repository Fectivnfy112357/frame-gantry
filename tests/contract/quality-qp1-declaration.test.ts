import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import puppeteer from 'puppeteer-core'
import { renderDeclarationFrame, type Declaration, type FontTable } from '../fixtures/quality-qp1/declaration.ts'
import { designMapper, visibleFailures } from '../fixtures/quality-qp1/probes.ts'

const declUrl = new URL('../fixtures/quality-qp1/decl-authored.json', import.meta.url)
const available = existsSync(declUrl)
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

test(
  'CT-QP1-04 独立作者的声明在真实浏览器出片：横竖两规格可见行为与乱序同帧一致',
  { skip: (!process.env.QP1_CHROME && 'opt-in: set QP1_CHROME') || (!available && 'no authored declaration yet') },
  async () => {
    const executablePath = process.env.QP1_CHROME as string
    const decl = JSON.parse(readFileSync(declUrl, 'utf8')) as Declaration
    const fontFile = JSON.parse(
      readFileSync(new URL('../fixtures/quality-qp1/fonts.json', import.meta.url), 'utf8')
    ) as FontTable
    const fonts: FontTable[] = [{ id: fontFile.id, glyphs: fontFile.glyphs }]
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
      for (const delivery of Object.keys(decl.deliveries)) {
        const [width, height, frames] = decl.deliveries[delivery]!.viewport
        await page.setViewport({ width, height, deviceScaleFactor: 1 })
        await page.setContent(
          '<html><body style="margin:0"><div id="surface" style="position:relative;width:' +
            width +
            'px;height:' +
            height +
            'px"></div></body></html>'
        )
        const observed: string[] = []
        for (const [i, frame] of [frames - 12, 0, 29, frames - 12].entries()) {
          const resolved = renderDeclarationFrame(decl, delivery, frame, fonts)
          await page.evaluate((html) => {
            const root = document.querySelector('#surface') as HTMLElement
            root.innerHTML = html
          }, resolved.html)
          assert.equal(
            await page.evaluate(() => document.querySelector('#surface') !== null),
            true,
            'must retain the same page surface'
          )
          const bytes = Buffer.from(await page.screenshot({ type: 'png' }))
          const png = PNG.sync.read(bytes)
          const map = designMapper(width, height)
          const sample = (x: number, y: number) => {
            const [px, py] = map(x, y)
            const k = (py * png.width + px) * 4
            return [png.data[k] ?? 0, png.data[k + 1] ?? 0, png.data[k + 2] ?? 0] as const
          }
          const raw = (x: number, y: number) => {
            const k = (y * png.width + x) * 4
            return [png.data[k] ?? 0, png.data[k + 1] ?? 0, png.data[k + 2] ?? 0] as const
          }
          assert.deepEqual(
            visibleFailures(sample, delivery, raw),
            [],
            delivery + ' visible behaviour at frame ' + frame
          )
          const sha = digest(bytes)
          observed.push(sha)
          if (dest && i !== 3) writeFileSync(join(dest, 'decl-' + delivery + '-' + frame + '.png'), bytes)
          console.log(delivery, frame, width + 'x' + height, sha)
        }
        assert.equal(observed[0], observed[3], delivery + ' seek')
        assert.equal(observed[1], observed[2], delivery + ' hold')
        assert.notEqual(observed[0], observed[1], delivery + ' progress')
      }
    } finally {
      await browser.close()
    }
  }
)
