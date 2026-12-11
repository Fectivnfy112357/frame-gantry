import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { decodePng } from '../../../../packages/engine/raster/src/png.ts'
import { drawPixelScene, type Part } from './drawing.ts'
import { buildScene } from './reference-scene.ts'
import { pixelShapes } from './shapes.ts'

const scene = buildScene(pixelShapes)
const callerSource = readFileSync('src/tooling/demo/pixel-paint/reference-scene.ts', 'utf8')
assert.doesNotMatch(callerSource, /\[\s*['"][MLCQZ]['"]\s*(?:,|\])|#[\da-f]{6}\b/i)
for (const [partId, kind] of [['left-lock', 'stroke'], ['right-lock', 'stroke'],
  ['eye-left', 'lens'], ['eye-right', 'lens']]) {
  const { shape } = scene.parts.find((part) => part.id === partId)
  assert.equal(shape.kind, kind)
}

const fine = process.argv[3] === 'fine'
const directory = 'out/pixel-paint-mvp/' + (fine ? 'fine' : 'render') + '/frames'
const frames = readdirSync(directory).filter((name) => name.endsWith('.png'))
assert.equal(frames.length, 1)
const actual = decodePng(readFileSync(directory + '/' + frames[0]))
const expected = drawPixelScene({ ...scene, cells: fine ? 128 : scene.cells, parts: scene.parts as Part[] })
assert.equal(actual.width, expected.width)
assert.equal(actual.height, expected.height)
assert.deepEqual(actual.data, expected.pixels)

if (fine) {
  console.log(JSON.stringify({ width: actual.width, height: actual.height, screenshotMatchesEngine: true }))
  process.exit(0)
}

const bytes = readFileSync(process.argv[2])
assert.equal(createHash('sha256').update(bytes).digest('hex'),
  '34f32b80bf02acc3254c7f1f4e2431d8715e1ede9bf51e35fcf6458b7364f543', 'Original reference image required')
const reference = decodePng(bytes)
assert.equal(actual.width, reference.width)
assert.equal(actual.height, reference.height)
const background = [11, 15, 20]
const colors = [new Set<string>(), new Set<string>()]
let overlap = 0
let union = 0
let foregroundRgbError = 0
let referenceForeground = 0
for (let y = scene.pitch / 2; y < actual.height; y += scene.pitch) {
  for (let x = scene.pitch / 2; x < actual.width; x += scene.pitch) {
    const i = (y * actual.width + x) * 4
    const foreground = [actual, reference].map((image, n) => {
      const rgb = Array.from(image.data.slice(i, i + 3))
      colors[n].add(rgb.join(','))
      return rgb.some((channel, c) => Math.abs(channel - background[c]) > 5)
    })
    if (foreground[0] && foreground[1]) overlap++
    if (foreground[0] || foreground[1]) union++
    if (foreground[1]) {
      referenceForeground++
      for (let c = 0; c < 3; c++) foregroundRgbError += Math.abs(actual.data[i + c] - reference.data[i + c])
    }
  }
}
const foregroundRgbMeanAbsoluteError = foregroundRgbError / (referenceForeground * 3)
const normalizedError = foregroundRgbMeanAbsoluteError / 255
const silhouetteIou = overlap / union
const passed = normalizedError <= .10 && silhouetteIou >= .90
console.log(JSON.stringify({
  width: actual.width, height: actual.height, screenshotMatchesEngine: true,
  cellColors: { rendered: colors[0].size, reference: colors[1].size },
  foregroundRgbMeanAbsoluteError,
  normalizedError,
  silhouette: { overlap, union, iou: silhouetteIou },
  gate: { passed, maxNormalizedError: .10, minSilhouetteIou: .90 }
}, null, 2))
if (!passed) process.exitCode = 10
