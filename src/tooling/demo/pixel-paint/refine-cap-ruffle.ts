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
const capIndex = scene.parts.findIndex(({ id }) => id === 'cap')
assert.ok(capIndex >= 0)
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, ref)
}
const initial = report()
const worst = initial.worstCoordinate
assert.ok(worst && worst.y < ref.height / 4)
const cap = resolvePartBoxes(scene.cells, scene.parts).get('cap')
assert.ok(cap)
const ruffle: SketchPart = {
  id: 'cap-ruffle', parent: 'cap', shape: pixelTools.lens({ lift: .5, belly: .5, squareness: .46 }),
  color: 'linen', dock: pixelTools.dock('left', 'upper'), fit: pixelTools.fit('tiny'), outline: false
}
sketch.parts.splice(capIndex + 1, 0, ruffle)
const part = compileSketch(sketch).parts[capIndex + 1]
part.coverageSamples = 8
scene.parts.splice(capIndex + 1, 0, part)

const x = Math.floor(worst.x / scene.pitch) + .5
const y = Math.floor(worst.y / scene.pitch) + .5
const center: [number, number] = [(x - cap.x) / cap.w - .21, (y - cap.y) / cap.h - .30]
let best = initial
let keeper: Pick<typeof part, 'offset' | 'size' | 'tint'> | undefined
// 搜索一片可编辑帽褶。参考图只供离线评估，输出仍是一条轮廓和材质参数。
for (const vertical of [-.60, 0, .60]) {
  for (const horizontal of [-.62, 0, .62]) {
    part.offset = [center[0] + horizontal / cap.w, center[1] + vertical / cap.h]
    for (const width of [1, 1.7, 2.45]) {
      for (const height of [1, 1.65]) {
        part.size = [width / cap.w, height / cap.h]
        for (const tint of [-.21, -.16, -.10]) {
          part.tint = [0, 0, tint]
          const candidate = report()
          if (candidate.worstPixelNormalizedError >= best.worstPixelNormalizedError
              || candidate.pixelsAtOrAboveFivePercent > initial.pixelsAtOrAboveFivePercent
              || candidate.pixelsAtOrAboveFortyPercent >= initial.pixelsAtOrAboveFortyPercent
              || candidate.visibleNormalizedError >= initial.visibleNormalizedError) continue
          best = candidate
          keeper = { offset: part.offset, size: part.size, tint: part.tint }
        }
      }
    }
  }
}
console.log(JSON.stringify({ initial, final: best, keeper }, null, 2))
assert.ok(keeper)
Object.assign(part, keeper)
const calibration = calibrateSketch(sketch, scene)
const sourcePath = 'src/tooling/demo/pixel-paint/reference-scene.ts'
const source = readFileSync(sourcePath, 'utf8')
const next = source.replace("      { id: 'tuft',",
  "      { id: 'cap-ruffle', parent: 'cap', shape: draw.lens({ lift: .5, belly: .5, squareness: .46 }),\n"
  + "        color: 'linen', dock: draw.dock('left', 'upper'), fit: draw.fit('tiny'), outline: false },\n"
  + "      { id: 'tuft',")
assert.notEqual(next, source)
writeFileSync(sourcePath, next)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
