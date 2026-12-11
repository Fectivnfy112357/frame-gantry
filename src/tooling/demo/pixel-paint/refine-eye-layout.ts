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
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, reference)
}
const initial = report()
let best = initial
let edits = 0
function improves(candidate: ReturnType<typeof report>) {
  return candidate.pixelsAtOrAboveFivePercent <= best.pixelsAtOrAboveFivePercent
    && candidate.pixelsAtOrAboveFortyPercent <= best.pixelsAtOrAboveFortyPercent
    && candidate.worstPixelNormalizedError <= best.worstPixelNormalizedError
    && candidate.visibleNormalizedError < best.visibleNormalizedError
}
const eyes = scene.parts.filter(({ id }) => /^eye-(?:left|right)(?:-(?:lash|iris|pupil|light|bounce))?$/.test(id))
for (const step of [.10, .052, .025]) {
  for (const part of eyes) {
    const parent = scene.parts.find(({ id }) => id === part.parent)
    assert.ok(parent)
    for (const values of [part.offset, part.size]) {
      for (const axis of [0, 1]) {
        const original = values[axis]
        let chosen = original
        for (const direction of [-1, 1]) {
          values[axis] = original + direction * step
          if (values === part.size && values[axis] < .03) continue
          const candidate = report()
          if (improves(candidate)) {
            chosen = values[axis]
            best = candidate
          }
        }
        values[axis] = chosen
        if (chosen !== original) edits++
      }
    }
  }
}
const final = report()
console.log(JSON.stringify({ initial, final, edits }, null, 2))
assert.ok(final.pixelsAtOrAboveFivePercent < initial.pixelsAtOrAboveFivePercent
  && final.visibleNormalizedError < initial.visibleNormalizedError)
const calibration = calibrateSketch(sketch, scene)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
