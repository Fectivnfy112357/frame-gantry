import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { decodePng } from '../../../../packages/engine/raster/src/png.ts'
import { buildSketch } from './reference-scene.ts'
import { pixelTools, type Sketch } from './layout.ts'
import { renderPixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const scene = buildSketch(pixelTools) as Sketch
const callerSource = readFileSync('src/tooling/demo/pixel-paint/reference-scene.ts', 'utf8')
assert.doesNotMatch(callerSource, /\[\s*['"][MLCQZ]['"]\s*(?:,|\])|#[\da-f]{6}\b/i)
assert.doesNotMatch(callerSource, /\b(?:x|y|at|size|offset|nudge|controls)\s*:\s*(?:\[|[+-]?[.\d])|art-direction/)
for (const [partId, kind] of [['left-lock', 'stroke'], ['right-lock', 'stroke'],
  ['eye-left', 'lens'], ['eye-right', 'lens']]) {
  const { shape } = scene.parts.find((part) => part.id === partId)
  assert.equal(shape.kind, kind)
}

// 用同一个 SDK 入口对比纯绘图命令。停靠点变化应移动图元，可选校准无需参与。
const probePart = {
  id: 'probe',
  shape: pixelTools.stroke({ bow: .24, taper: .35 }),
  fit: pixelTools.fit('compact', 'large'),
  color: 'blue' as const
}
const probe = (horizontal: 'left' | 'right') => renderPixelSketch({
  cells: 32, pitch: 1,
  parts: [{ ...probePart, dock: pixelTools.dock(horizontal, 'middle') }]
})
function inkCenter({ width, pixels }: ReturnType<typeof probe>): number {
  let sum = 0
  let count = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] === 11 && pixels[i + 1] === 15 && pixels[i + 2] === 20) continue
    sum += (i / 4) % width
    count++
  }
  assert.ok(count > 0)
  return sum / count
}
assert.ok(inkCenter(probe('right')) - inkCenter(probe('left')) > 12)

const fine = process.argv[3] === 'fine'
const directory = 'out/pixel-paint-mvp/' + (fine ? 'fine' : 'render') + '/frames'
const frames = readdirSync(directory).filter((name) => name.endsWith('.png'))
assert.equal(frames.length, 1)
const actual = decodePng(readFileSync(directory + '/' + frames[0]))
const expected = renderPixelSketch({ ...scene, cells: fine ? 128 : scene.cells }, 'portrait-study')
assert.equal(actual.width, expected.width)
assert.equal(actual.height, expected.height)
assert.deepEqual(actual.data, expected.pixels)

if (fine) {
  console.log(JSON.stringify({ width: actual.width, height: actual.height, screenshotMatchesEngine: true }))
  process.exit(0)
}

const report = compareCoordinates(actual, loadReference(process.argv[2]))
const passed = report.pixelsAtOrAboveFivePercent === 0
  && report.normalizedError < .05 && report.visibleNormalizedError < .05 && report.silhouette.iou >= .90
console.log(JSON.stringify({
  width: actual.width, height: actual.height, screenshotMatchesEngine: true,
  ...report,
  gate: { passed, pixelErrorMustBeBelow: .05, minSilhouetteIou: .90 }
}, null, 2))
if (!passed) process.exitCode = 10
