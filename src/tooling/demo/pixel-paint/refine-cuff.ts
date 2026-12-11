import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { drawPixelScene } from './drawing.ts'
import { calibrateSketch, pixelTools, type Sketch } from './layout.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const reference = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
const part = scene.parts.find(({ id }) => id === 'hand-right')
assert.ok(part && part.offset)
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, reference)
}
const baseline = report()
const base = { lean: .32, taper: .40, roundness: .42, bend: -.14 }
let spec = { ...base }
let chosen = { ...base }
let best = baseline
let winner: { offset: [number, number]; size: [number, number]; coverageSamples?: 1 | 2 | 4 | 8 } | undefined
function cost(m: ReturnType<typeof report>) {
  return m.visibleNormalizedError + 2.3 * m.pixelsAtOrAboveFortyPercent / m.comparedCoordinates
    + .5 * m.pixelsAtOrAboveFivePercent / m.comparedCoordinates
}
const size = [...part.size] as [number, number]
const offset = [...part.offset] as [number, number]
function tryCuff() {
  part.shape = pixelTools.capsule({ ...spec })
  const candidate = report()
  if (candidate.worstPixelNormalizedError > baseline.worstPixelNormalizedError
      || candidate.pixelsAtOrAboveFortyPercent > baseline.pixelsAtOrAboveFortyPercent
      || cost(candidate) >= cost(best)) return false
  best = candidate
  chosen = { ...spec }
  winner = { offset: [...part.offset] as [number, number], size: [...part.size] as [number, number],
    coverageSamples: part.coverageSamples }
  return true
}
// 收窄袖口时重新求解轮廓，不继承旧椭圆的变形。
delete part.contour
for (const sampling of [1, 4, 8] as const) {
  part.coverageSamples = sampling
  for (const lean of [.12, .32, .55]) {
    for (const taper of [.2, .5, .8]) {
      part.size = [size[0] * .88, size[1]]
      part.offset = [offset[0] + .012, offset[1]]
      spec = { ...base, lean, taper }
      tryCuff()
    }
  }
}
for (const scale of [1, .5, .25]) {
  if (winner) Object.assign(part, winner)
  spec = { ...chosen }
  for (const [key, step] of [['lean', .2], ['taper', .2], ['roundness', .2], ['bend', .15]] as const) {
    const value = spec[key]
    for (const direction of [-1, 1]) {
      spec[key] = value + step * scale * direction
      if (spec.roundness < .10 || spec.taper < -.8 || spec.taper > 1.4) continue
      tryCuff()
    }
    spec[key] = chosen[key]
  }
  for (const values of [part.size, part.offset]) {
    for (const axis of [0, 1]) {
      const value = values[axis]
      let retained = value
      for (const direction of [-1, 1]) {
        values[axis] = value + .045 * scale * direction
        if (tryCuff()) retained = values[axis]
      }
      values[axis] = retained
    }
  }
}
if (winner) Object.assign(part, winner)
part.shape = pixelTools.capsule(chosen)
const final = report()
console.log(JSON.stringify({ baseline, final, chosen, winner }, null, 2))
assert.ok(winner && final.pixelsAtOrAboveFivePercent < baseline.pixelsAtOrAboveFivePercent
  && final.visibleNormalizedError < baseline.visibleNormalizedError
  && final.worstPixelNormalizedError <= baseline.worstPixelNormalizedError)

const authored = sketch.parts.find(({ id }) => id === 'hand-right')
assert.ok(authored)
authored.shape = pixelTools.capsule(base)
const calibration = calibrateSketch(sketch, scene)
const path = 'src/tooling/demo/pixel-paint/reference-scene.ts'
const source = readFileSync(path, 'utf8')
const next = source.replace("id: 'hand-' + side, parent: 'shirt', shape: 'oval',",
  "id: 'hand-' + side, parent: 'shirt',\n        shape: side === 'right' ? draw.capsule({ lean: .32, taper: .40, roundness: .42, bend: -.14 }) : 'oval',")
assert.notEqual(next, source)
writeFileSync(path, next)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
