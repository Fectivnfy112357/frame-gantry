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
const side = process.argv[3] === 'left' ? 'left' : 'right'
const eyeName = 'eye-' + side
const last = scene.parts.findIndex(({ id }) => id === eyeName + '-bounce')
assert.ok(last >= 0)
const eye = resolvePartBoxes(scene.cells, scene.parts).get(eyeName)
assert.ok(eye)
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, ref)
}

const initial = report()
const point = initial.worstCoordinate
assert.ok(point)
const x = Math.floor(point.x / scene.pitch) + .5
const y = Math.floor(point.y / scene.pitch) + .5
assert.ok(x >= eye.x - 1 && x < eye.x + eye.w && y >= eye.y && y < eye.y + eye.h)
const corner: SketchPart = {
  id: eyeName + '-inner-corner', parent: eyeName, clipTo: eyeName,
  shape: pixelTools.lens({ lift: .43, belly: .57, tilt: .32, squareness: .52 }),
  color: 'lash', dock: pixelTools.dock('left', 'middle'), fit: pixelTools.fit('small'), outline: false
}
sketch.parts.splice(last + 1, 0, corner)
const part = compileSketch(sketch).parts[last + 1]
part.coverageSamples = 8
scene.parts.splice(last + 1, 0, part)
const anchor = [(x - eye.x) / eye.w - .21, (y - eye.y) / eye.h - .5]
let best = initial
let winner: Pick<typeof part, 'offset' | 'size' | 'tint'> | undefined
for (const dy of [-.56, 0, .56]) {
  for (const dx of [-.15, 0, .4]) {
    part.offset = [anchor[0] + dx / eye.w, anchor[1] + dy / eye.h]
    for (const width of [1, 1.4, 1.8]) {
      for (const height of [1, 1.45, 2]) {
        part.size = [width / eye.w, height / eye.h]
        for (const light of (side === 'left' ? [-.13, -.08, -.03] : [-.05, .02, .07])) {
          part.tint = [-4, -.02, light]
          const candidate = report()
          if (candidate.worstPixelNormalizedError >= best.worstPixelNormalizedError
              || candidate.pixelsAtOrAboveFortyPercent > initial.pixelsAtOrAboveFortyPercent
              || candidate.pixelsAtOrAboveFivePercent > initial.pixelsAtOrAboveFivePercent
              || candidate.visibleNormalizedError >= initial.visibleNormalizedError) continue
          best = candidate
          winner = { offset: part.offset, size: part.size, tint: part.tint }
        }
      }
    }
  }
}
console.log(JSON.stringify({ initial, final: best, winner }, null, 2))
assert.ok(winner)
Object.assign(part, winner)
const calibration = calibrateSketch(sketch, scene)
const sourcePath = 'src/tooling/demo/pixel-paint/reference-scene.ts'
const source = readFileSync(sourcePath, 'utf8')
const next = side === 'left' ? source.replace("...(side === 'right' ? [{ id: id + '-inner-corner',",
  "...([{ id: id + '-inner-corner',").replace(
    "dock: draw.dock('left', 'middle'), fit: draw.fit('small'), outline: false }] : []),",
    "dock: draw.dock('left', 'middle'), fit: draw.fit('small'), outline: false }]),"
  ) : source.replace("          { id: id + '-blush',",
  "          ...(side === 'right' ? [{ id: id + '-inner-corner', parent: id, clipTo: id,\n"
  + "            shape: draw.lens({ lift: .43, belly: .57, tilt: .32, squareness: .52 }), color: 'lash',\n"
  + "            dock: draw.dock('left', 'middle'), fit: draw.fit('small'), outline: false }] : []),\n"
  + "          { id: id + '-blush',")
assert.notEqual(next, source)
writeFileSync(sourcePath, next)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
