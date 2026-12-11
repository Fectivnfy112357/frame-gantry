import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { drawPixelScene, gridResponse } from './drawing.ts'
import { calibrateSketch, pixelTools, type Sketch } from './layout.ts'
import { detailWeight, type MaterialContribution } from './paint.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const ref = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
const { cells, pitch } = scene
const length = cells * cells
const trace = { owner: new Int32Array(length).fill(-1), u: new Float32Array(length),
  v: new Float32Array(length), contributions: [] as MaterialContribution[][] }
const logical = drawPixelScene({ ...scene, pitch: 1 }, trace).pixels
const kernel = Array.from({ length: pitch ** 2 }, (_, i) => gridResponse(i % pitch, Math.floor(i / pitch), pitch))
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, ref)
}
const initial = report()
let best = initial

const observations = scene.parts.map((): Array<{ sample: number; layer: number; u: number; v: number; weight: number }> => [])
const target: (number[] | undefined)[] = []
for (const [i, fragments] of trace.contributions.entries()) {
  if (!fragments?.length) continue
  const x = i % cells * pitch
  const y = Math.floor(i / cells) * pitch
  const center = ((y + Math.floor(pitch / 2)) * ref.width + x + Math.floor(pitch / 2)) * 4
  if ([11, 15, 20].every((value, c) => Math.abs(ref.data[center + c] - value) < 5)) continue
  target[i] = [0, 1, 2].map((c) => {
    const samples = kernel.map(({ gain, bias }, k) =>
      (ref.data[((y + Math.floor(k / pitch)) * ref.width + x + k % pitch) * 4 + c] - bias) / gain
      - logical[i * 4 + c]).sort((a, b) => a - b)
    return samples[Math.floor(samples.length / 2)]
  })
  for (const fragment of fragments) observations[fragment.layer].push({ sample: i, ...fragment })
}

function penalty(values: number[]) {
  const sum = values.reduce((n, value) => n + Math.abs(value), 0)
  return sum + 2.5 * Math.max(0, sum - 38.25) + (sum >= 38.25 ? 18 : 0)
}
const accepted: string[] = []
for (const [layer, part] of scene.parts.entries()) {
  if (!part.materialDetails?.length) continue
  const details = structuredClone(part.materialDetails)
  const residual = new Map<number, number[]>()
  for (const { sample } of observations[layer]) residual.set(sample, [...target[sample]])
  for (const step of [18, 9, 4]) {
    for (const detail of details) {
      const influence = observations[layer].flatMap(({ u, v, weight, sample }) => {
        const strength = detailWeight(u, v, detail) * weight
        return strength > .035 ? [{ sample, strength }] : []
      })
      if (influence.length < 4) continue
      for (let c = 0; c < 3; c++) {
        let change = 0
        let improvement = 0
        for (const delta of [-step, step]) {
          if (Math.abs(detail.tint[c] + delta) > 110) continue
          const gain = influence.reduce((sum, { sample, strength }) => {
            const actual = residual.get(sample)
            const candidate = actual.map((value, channel) => channel === c ? value - delta * strength : value)
            return sum + penalty(actual) - penalty(candidate)
          }, 0) - .075 * Math.abs(delta)
          if (gain > improvement) {
            improvement = gain
            change = delta
          }
        }
        if (!change) continue
        detail.tint[c] += change
        for (const { sample, strength } of influence) residual.get(sample)[c] -= change * strength
      }
    }
  }
  const original = part.materialDetails
  part.materialDetails = details
  const measured = report()
  if (measured.pixelsAtOrAboveFivePercent < best.pixelsAtOrAboveFivePercent
      && measured.pixelsAtOrAboveFortyPercent <= best.pixelsAtOrAboveFortyPercent
      && measured.visibleNormalizedError <= best.visibleNormalizedError
      && measured.worstPixelNormalizedError <= best.worstPixelNormalizedError) {
    best = measured
    for (const [sample, value] of residual) target[sample] = value
    accepted.push(part.id)
  } else part.materialDetails = original
}

const final = report()
console.log(JSON.stringify({ initial, final, accepted }, null, 2))
assert.ok(final.pixelsAtOrAboveFivePercent < initial.pixelsAtOrAboveFivePercent)
const calibration = calibrateSketch(sketch, scene)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
