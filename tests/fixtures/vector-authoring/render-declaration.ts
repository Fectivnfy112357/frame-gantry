/**
 * 候选侧出片入口（作者用）：声明 JSON + 交付规格 + 帧号 → PNG 与可见行为判定。
 *
 * 用法：
 *   HYPERFRAMES_BROWSER_PATH=<chrome-headless-shell> node --experimental-strip-types \
 *     tests/fixtures/vector-authoring/render-declaration.ts <decl.json> <initial|variant> <outDir> [frame ...]
 *
 * 它把声明交给 declaration.ts 解析，再把页面片段贴进真实浏览器截图。作者只写 decl.json，
 * 不写 contour、不算弧端点、不排字形、不列线。探针见 probes.ts（与 CT 同一产源）。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import puppeteer from 'puppeteer-core'
import { renderDeclarationFrame, type Declaration, type FontTable } from './declaration.ts'
import { designMapper, visibleFailures } from './probes.ts'

const [declPath, delivery, outDir, ...frameArgs] = process.argv.slice(2)
if (!declPath || !delivery || !outDir) {
  console.error('usage: render-declaration.ts <decl.json> <initial|variant> <outDir> [frame ...]')
  process.exit(2)
}
const executablePath = process.env.HYPERFRAMES_BROWSER_PATH
if (!executablePath) {
  console.error('set HYPERFRAMES_BROWSER_PATH to the agreed capture browser')
  process.exit(2)
}

const decl = JSON.parse(readFileSync(declPath, 'utf8')) as Declaration
const fontFile = JSON.parse(readFileSync(new URL('./fonts.json', import.meta.url), 'utf8')) as FontTable & { version: string }
const fonts: FontTable[] = [{ id: fontFile.id, glyphs: fontFile.glyphs }]
const spec = decl.deliveries[delivery]
if (!spec) {
  console.error('unknown delivery: ' + delivery)
  process.exit(2)
}
const [width, height, frames] = spec.viewport
const sampleFrames = frameArgs.length > 0 ? frameArgs.map(Number) : [0, 29, frames - 12]
const map = designMapper(width, height)
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

mkdirSync(outDir, { recursive: true })
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb', '--allow-file-access-from-files']
})
console.log(JSON.stringify({ browser: await browser.version(), node: process.version, decl: declPath, delivery, width, height, frames }))
const report: Array<{ delivery: string; frame: number; sha256: string; phase: number; failures: string[] }> = []
try {
  const page = await browser.newPage()
  await page.setViewport({ width, height, deviceScaleFactor: 1 })
  await page.setContent('<html><body style="margin:0"><div id="surface" style="position:relative;width:' + width + 'px;height:' + height + 'px"></div></body></html>')
  for (const frame of sampleFrames) {
    const resolved = renderDeclarationFrame(decl, delivery, frame, fonts)
    await page.evaluate((html) => {
      const root = document.querySelector('#surface') as HTMLElement
      root.innerHTML = html
    }, resolved.html)
    const bytes = Buffer.from(await page.screenshot({ type: 'png' }))
    const png = PNG.sync.read(bytes)
    const sample = (x: number, y: number) => {
      const [px, py] = map(x, y)
      const i = (py * png.width + px) * 4
      return [png.data[i] ?? 0, png.data[i + 1] ?? 0, png.data[i + 2] ?? 0] as const
    }
    const raw = (x: number, y: number) => {
      const i = (y * png.width + x) * 4
      return [png.data[i] ?? 0, png.data[i + 1] ?? 0, png.data[i + 2] ?? 0] as const
    }
    const failures = visibleFailures(sample, delivery, raw)
    const file = join(outDir, delivery + '-' + String(frame).padStart(3, '0') + '.png')
    writeFileSync(file, bytes)
    const sha256 = digest(bytes)
    report.push({ delivery, frame, sha256, phase: resolved.phase, failures })
    console.log(JSON.stringify({ delivery, frame, width, height, sha256, phase: resolved.phase, scale: resolved.scale, file, failures }))
  }
} finally {
  await browser.close()
}
const failed = report.filter((r) => r.failures.length > 0)
writeFileSync(join(outDir, delivery + '-report.json'), JSON.stringify(report, null, 2) + '\n')
if (failed.length > 0) {
  console.error('visible-behaviour probes failed: ' + failed.length + '/' + report.length)
  process.exit(1)
}
console.log('visible-behaviour probes passed: ' + report.length + '/' + report.length)
