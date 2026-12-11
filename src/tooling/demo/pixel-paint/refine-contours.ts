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
const hem = process.argv[3] === 'hem'
const trim = process.argv[3] === 'trim' || hem
const seam = process.argv[3] === 'seam' || trim
const detail = process.argv[3] === 'detail' || seam
const extreme = process.argv[3] === 'extreme' || detail
const logicalSize = scene.cells
const targets = Array.from({ length: logicalSize * logicalSize }, (_, index) => {
  const x = (index % logicalSize) * scene.pitch + Math.floor(scene.pitch / 2)
  const y = Math.floor(index / logicalSize) * scene.pitch + Math.floor(scene.pitch / 2)
  const i = (y * reference.width + x) * 4
  return [reference.data[i], reference.data[i + 1], reference.data[i + 2]]
})

function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, reference)
}
function fittingCost() {
  const { pixels } = drawPixelScene({ ...scene, pitch: 1 })
  let errorSum = 0
  for (const [index, target] of targets.entries()) {
    const i = index * 4
    const error = Math.abs(pixels[i] - target[0])
      + Math.abs(pixels[i + 1] - target[1]) + Math.abs(pixels[i + 2] - target[2])
    // 直接给超差像素和大的局部误差更高惩罚，避免只降低平均值。
    const tail = Math.max(0, error - 240)
    errorSum += error + Math.max(0, error - 38) * 1.7 + (error >= 39 ? 18 : 0)
      + (extreme ? tail * tail / (trim ? 42 : 75) : 0)
  }
  return errorSum
}

const baseline = report()
let best = fittingCost()
const movable = new Set(['cap', 'face', 'fringe-base', 'bangs', 'eye-left', 'eye-right',
  'eye-left-iris', 'eye-right-iris', 'left-lock', 'right-lock', 'left-tip', 'right-tip', 'ear-left',
  'ear-right', 'skirt', 'dress', 'apron', 'shirt', 'hand-left', 'hand-right', 'tail', 'tuft'])
if (detail) {
  movable.clear()
  for (const id of (hem ? ['skirt', 'dress', 'apron', 'shoe-left', 'shoe-right']
    : trim ? ['cap', 'apron', 'left-lock', 'right-lock', 'bangs']
    : seam ? ['cap', 'apron', 'left-lock', 'right-lock', 'skirt', 'face', 'bangs',
    'ear-left', 'ear-right', 'eye-left', 'eye-right', 'eye-left-iris', 'eye-right-iris']
    : ['cap', 'apron', 'left-lock', 'right-lock', 'skirt', 'face', 'bangs'])) movable.add(id)
}
for (const step of trim ? [.027, .012] : seam ? [.028, .014] : detail ? [.065, .032] : extreme ? [.055, .028, .015] : [.10, .055, .025]) {
  for (const part of scene.parts.filter(({ id }) => movable.has(id))) {
    const contour = part.contour ??= { radius: Array(extreme ? 12 : 8).fill(0) }
    const radius = trim ? contour.trim ??= Array(47).fill(0) : seam ? contour.edge ??= Array(25).fill(0)
      : detail ? contour.detail ??= Array(24).fill(0) : contour.radius
    for (let index = 0; index < radius.length; index++) {
      const original = radius[index]
      let chosen = original
      for (const direction of [-1, 1]) {
        const value = original + step * direction
        if (Math.abs(value) > (trim ? .075 : seam ? .085 : .30)) continue
        radius[index] = value
        const candidate = fittingCost() + 140 * Math.abs(value)
        if (candidate < best) {
          best = candidate
          chosen = value
        }
      }
      radius[index] = chosen
      best = fittingCost()
    }
  }
}

const final = report()
assert.ok(final.pixelsAtOrAboveFivePercent < baseline.pixelsAtOrAboveFivePercent
  && final.visibleNormalizedError < baseline.visibleNormalizedError
  && final.normalizedError < baseline.normalizedError
  && (!extreme || final.pixelsAtOrAboveFortyPercent < baseline.pixelsAtOrAboveFortyPercent),
  JSON.stringify({ baseline, final }))
const calibration = calibrateSketch(sketch, scene)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
console.log(JSON.stringify({ baseline, final }, null, 2))
