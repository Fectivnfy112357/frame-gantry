import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { drawPixelScene, resolvePartBoxes } from './drawing.ts'
import { calibrateSketch, compileSketch, pixelTools, type Sketch, type SketchPart } from './layout.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const ref = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, ref)
}
const initial = report()
const offender = initial.worstCoordinate
assert.ok(offender && offender.x > ref.width * .60 && offender.y < ref.height * .37)
const cap = resolvePartBoxes(scene.cells, scene.parts).get('cap')
const clip = scene.parts.find(({ id }) => id === 'clip')
assert.ok(cap && clip?.offset)
const hemIndex = scene.parts.findIndex(({ id }) => id === 'clip')
assert.ok(hemIndex >= 0)
const fold: SketchPart = {
  id: 'cap-side-fold', parent: 'cap', shape: pixelTools.lens({ lift: .43, belly: .57, tilt: .52, squareness: .56 }),
  color: 'linen', dock: pixelTools.dock('right', 'bottom'), fit: pixelTools.fit('tiny'), outline: false
}
sketch.parts.splice(hemIndex + 1, 0, fold)
const patch = compileSketch(sketch).parts[hemIndex + 1]
patch.coverageSamples = 8
scene.parts.splice(hemIndex + 1, 0, patch)
const x = Math.floor(offender.x / scene.pitch) + .5
const y = Math.floor(offender.y / scene.pitch) + .5
const offset: [number, number] = [(x - cap.x) / cap.w - .79, (y - cap.y) / cap.h - .9]
const clipOffset = [...clip.offset] as [number, number]
type Pair = [number, number]
let best = initial
let keeper: { offset: Pair; size: Pair; tint: [number, number, number]; clipOffset: Pair } | undefined
for (const clipY of [0, .018, .038]) {
  clip.offset = [clipOffset[0], clipOffset[1] + clipY]
  for (const raise of [-.03, 0, .03]) {
    patch.offset = [offset[0], offset[1] + raise]
    for (const dimensions of [[1, 1], [1.35, 1.45], [1.55, 2.1], [1.9, 2.35]]) {
      patch.size = [dimensions[0] / cap.w, dimensions[1] / cap.h]
      for (const value of [-.2, -.12, -.05]) {
        patch.tint = [0, 0, value]
        const candidate = report()
        if (candidate.worstPixelNormalizedError >= best.worstPixelNormalizedError
            || candidate.pixelsAtOrAboveFivePercent > initial.pixelsAtOrAboveFivePercent
            || candidate.pixelsAtOrAboveFortyPercent > initial.pixelsAtOrAboveFortyPercent
            || candidate.visibleNormalizedError >= initial.visibleNormalizedError) continue
        best = candidate
        keeper = { offset: patch.offset, size: patch.size, tint: patch.tint, clipOffset: clip.offset }
      }
    }
  }
}
console.log(JSON.stringify({ initial, final: best, keeper }, null, 2))
assert.ok(keeper)
Object.assign(patch, { size: keeper.size, offset: keeper.offset, tint: keeper.tint })
clip.offset = keeper.clipOffset
const calibration = calibrateSketch(sketch, scene)
const path = 'src/tooling/demo/pixel-paint/reference-scene.ts'
const source = readFileSync(path, 'utf8')
const next = source.replace("      { id: 'ribbon',",
  "      { id: 'cap-side-fold', parent: 'cap', shape: draw.lens({ lift: .43, belly: .57, tilt: .52, squareness: .56 }),\n"
  + "        color: 'linen', dock: draw.dock('right', 'bottom'), fit: draw.fit('tiny'), outline: false },\n"
  + "      { id: 'ribbon',")
assert.notEqual(next, source)
writeFileSync(path, next)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
