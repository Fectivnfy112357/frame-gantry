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
const identity = { shiftU: 0, shiftV: 0, stretchU: 1, stretchV: 1, shear: 0 }
const edits = new Set<string>()
const scan = ['left-lock', 'right-lock', 'left-tip', 'right-tip', 'left-sheen', 'right-sheen', 'bangs',
  'fringe-base', 'cap', 'face', 'hand-left', 'hand-right', 'apron', 'skirt', 'dress', 'shirt',
  'clip', 'ribbon', 'eye-left', 'eye-right', 'eye-left-iris', 'eye-right-iris', 'ear-left', 'ear-right', 'tail']
for (const part of scene.parts.filter(({ id, surface, materialDetails }) => scan.includes(id)
    && (surface || materialDetails?.length))) {
  const prior = part.materialPose
  const pose = part.materialPose = { ...(prior ?? identity) }
  let edited = false
  for (const scale of [1, .42]) {
    for (const [key, step] of [['shiftU', .044], ['shiftV', .044], ['stretchU', .096], ['stretchV', .096],
      ['shear', .09]] as const) {
      const original = pose[key]
      let winner = original
      for (const direction of [-1, 1]) {
        pose[key] = original + direction * step * scale
        const candidate = report()
        if (candidate.pixelsAtOrAboveFivePercent <= best.pixelsAtOrAboveFivePercent
            && candidate.pixelsAtOrAboveFortyPercent <= best.pixelsAtOrAboveFortyPercent
            && candidate.worstPixelNormalizedError <= best.worstPixelNormalizedError
            && candidate.visibleNormalizedError < best.visibleNormalizedError) {
          best = candidate
          winner = pose[key]
        }
      }
      pose[key] = winner
      if (winner !== original) edited = true
    }
  }
  if (edited) edits.add(part.id)
  else part.materialPose = prior
}
const final = report()
console.log(JSON.stringify({ initial, final, edits: [...edits] }, null, 2))
assert.ok(final.pixelsAtOrAboveFivePercent < initial.pixelsAtOrAboveFivePercent)
const calibration = calibrateSketch(sketch, scene)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
