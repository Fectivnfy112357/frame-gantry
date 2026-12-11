import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { drawPixelScene } from './drawing.ts'
import { calibrateSketch, pixelTools, type Sketch } from './layout.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const reference = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
function pixels() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return { width, height, data }
}
const baselinePixels = pixels()
const baseline = compareCoordinates(baselinePixels, reference)
const baselineHeldOut = compareCoordinates(baselinePixels, reference, 'held-out')
const cost = () => {
  const m = compareCoordinates(pixels(), reference, 'search')
  return m.visibleNormalizedError + m.normalizedError * .5 + (1 - m.silhouette.iou) * .20
}
let best = cost()
for (const step of [.010, .004]) {
  for (const part of scene.parts) {
    for (const property of ['offset', 'size'] as const) {
      const values = part[property]
      for (const axis of [0, 1]) {
        const original = values[axis]
        let accepted = original
        for (const direction of [-1, 1]) {
          values[axis] = original + direction * step
          if (property === 'size' && values[axis] <= .01) continue
          const candidate = cost()
          if (candidate < best) {
            best = candidate
            accepted = values[axis]
          }
        }
        values[axis] = accepted
      }
    }
  }
}
const output = pixels()
const final = compareCoordinates(output, reference)
const heldOut = compareCoordinates(output, reference, 'held-out')
const improved = final.visibleNormalizedError < baseline.visibleNormalizedError
  && heldOut.visibleNormalizedError < baselineHeldOut.visibleNormalizedError
  && final.silhouette.iou >= baseline.silhouette.iou
assert.ok(improved, JSON.stringify({ baseline, final, baselineHeldOut, heldOut }))
const calibration = calibrateSketch(sketch, scene)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
console.log(JSON.stringify({ baseline, final, baselineHeldOut, heldOut }, null, 2))
