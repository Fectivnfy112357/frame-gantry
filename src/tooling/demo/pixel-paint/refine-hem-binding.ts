import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { drawPixelScene } from './drawing.ts'
import { calibrateSketch, compileSketch, pixelTools, type Sketch, type SketchPart } from './layout.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const reference = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
const parent = scene.parts.findIndex(({ id }) => id === 'skirt')
assert.ok(parent >= 0)
const hemBinding: SketchPart = {
  id: 'hem-binding', parent: 'skirt', shape: pixelTools.lens({ lift: .48, belly: .52, squareness: .65 }),
  color: 'linen', dock: pixelTools.dock('center', 'bottom'), fit: pixelTools.fit('tiny'), outline: false
}
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, reference)
}
const initial = report()
const coordinate = initial.worstCoordinate
assert.ok(coordinate)
assert.ok(coordinate.y > scene.cells * scene.pitch * .85)
sketch.parts.splice(parent + 1, 0, hemBinding)
const binding = compileSketch(sketch).parts[parent + 1]
binding.coverageSamples = 8
scene.parts.splice(parent + 1, 0, binding)
const garment = scene.parts[parent]
const midX = .5 + (garment.offset?.[0] ?? 0)
const midY = .7 + (garment.offset?.[1] ?? 0)
const logicalX = (Math.floor(coordinate.x / scene.pitch) + .5) / scene.cells
const logicalY = (Math.floor(coordinate.y / scene.pitch) + .5) / scene.cells
const anchor = [(logicalX - midX) / garment.size[0], (logicalY - midY) / garment.size[1] - .40] as const
let best = initial
let accepted: { offset: [number, number]; size: [number, number]; tint: [number, number, number] } | undefined
for (const shift of [-.012, 0, .012]) {
  for (const width of [.030, .042, .056]) {
    for (const height of [.034, .045, .060]) {
      binding.offset = [anchor[0], anchor[1] + shift]
      binding.size = [width, height]
      for (const shade of [-.16, -.11, -.07]) {
        binding.tint = [0, 0, shade]
        const candidate = report()
        if (candidate.worstPixelNormalizedError >= best.worstPixelNormalizedError
            || candidate.pixelsAtOrAboveFivePercent > initial.pixelsAtOrAboveFivePercent
            || candidate.visibleNormalizedError >= initial.visibleNormalizedError) continue
        best = candidate
        accepted = { offset: binding.offset, size: binding.size, tint: binding.tint }
      }
    }
  }
}
console.log(JSON.stringify({ initial, final: best, accepted }, null, 2))
assert.ok(accepted)
Object.assign(binding, accepted)
const calibration = calibrateSketch(sketch, scene)
const sourcePath = 'src/tooling/demo/pixel-paint/reference-scene.ts'
const source = readFileSync(sourcePath, 'utf8')
const next = source.replace("      { id: 'dress',",
  "      { id: 'hem-binding', parent: 'skirt', shape: draw.lens({ lift: .48, belly: .52, squareness: .65 }),\n"
  + "        color: 'linen', dock: draw.dock('center', 'bottom'), fit: draw.fit('tiny'), outline: false },\n"
  + "      { id: 'dress',")
assert.notEqual(next, source)
writeFileSync(sourcePath, next)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
