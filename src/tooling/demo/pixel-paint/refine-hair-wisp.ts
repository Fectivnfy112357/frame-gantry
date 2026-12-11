import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { drawPixelScene, resolvePartBoxes } from './drawing.ts'
import { calibrateSketch, compileSketch, pixelTools, type Sketch, type SketchPart } from './layout.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const reference = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
const index = scene.parts.findIndex(({ id }) => id === 'left-lock')
assert.ok(index >= 0)
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, reference)
}
const baseline = report()
const point = baseline.worstCoordinate
assert.ok(point && point.x < reference.width * .2 && point.y > reference.height * .5)
const lock = resolvePartBoxes(scene.cells, scene.parts).get('left-lock')
assert.ok(lock)
const wisp: SketchPart = {
  id: 'left-lock-wisp', parent: 'left-lock', shape: pixelTools.lens({ lift: .37, belly: .63, tilt: -.26, squareness: .54 }),
  color: 'cyan', dock: pixelTools.dock('left', 'lower'), fit: pixelTools.fit('tiny'), outline: false
}
sketch.parts.splice(index + 1, 0, wisp)
const part = compileSketch(sketch).parts[index + 1]
part.coverageSamples = 8
scene.parts.splice(index + 1, 0, part)
const x = Math.floor(point.x / scene.pitch) + .5
const y = Math.floor(point.y / scene.pitch) + .5
const start: [number, number] = [(x - lock.x) / lock.w - .21, (y - lock.y) / lock.h - .70]
let best = baseline
let winner: Pick<typeof part, 'offset' | 'size' | 'tint'> | undefined
for (const dx of [-.5, 0, .5]) {
  for (const dy of [-.55, 0, .55]) {
    part.offset = [start[0] + dx / lock.w, start[1] + dy / lock.h]
    for (const width of [1, 1.55, 2.25]) {
      for (const height of [1, 1.6, 2.2]) {
        part.size = [width / lock.w, height / lock.h]
        for (const light of [-.12, -.07, -.025]) {
          part.tint = [3, -.06, light]
          const candidate = report()
          if (candidate.worstPixelNormalizedError >= best.worstPixelNormalizedError
              || candidate.pixelsAtOrAboveFivePercent > baseline.pixelsAtOrAboveFivePercent
              || candidate.pixelsAtOrAboveFortyPercent >= baseline.pixelsAtOrAboveFortyPercent
              || candidate.visibleNormalizedError >= baseline.visibleNormalizedError) continue
          best = candidate
          winner = { offset: part.offset, size: part.size, tint: part.tint }
        }
      }
    }
  }
}
console.log(JSON.stringify({ baseline, final: best, winner }, null, 2))
assert.ok(winner)
Object.assign(part, winner)
const calibration = calibrateSketch(sketch, scene)
const path = 'src/tooling/demo/pixel-paint/reference-scene.ts'
const source = readFileSync(path, 'utf8')
const next = source.replace("      { id: 'right-lock',",
  "      { id: 'left-lock-wisp', parent: 'left-lock', shape: draw.lens({ lift: .37, belly: .63, tilt: -.26, squareness: .54 }),\n"
  + "        color: 'cyan', dock: draw.dock('left', 'lower'), fit: draw.fit('tiny'), outline: false },\n"
  + "      { id: 'right-lock',")
assert.notEqual(next, source)
writeFileSync(path, next)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
