import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { decodePng } from '../../../../packages/engine/raster/src/png.ts'
import { drawPixelScene, type Part } from './drawing.ts'
import { scene } from './reference-scene.ts'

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

const reference = decodePng(readFileSync(process.argv[2]))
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
console.log(JSON.stringify({
  width: actual.width, height: actual.height, screenshotMatchesEngine: true,
  cellColors: { rendered: colors[0].size, reference: colors[1].size },
  foregroundRgbMeanAbsoluteError: foregroundRgbError / (referenceForeground * 3),
  silhouette: { overlap, union, iou: overlap / union }
}, null, 2))
