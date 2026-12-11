import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { drawPixelScene, gridResponse } from './drawing.ts'
import { calibrateSketch, pixelTools, type Sketch } from './layout.ts'
import { surfaceBasis, type MaterialContribution, type Surface } from './paint.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const reference = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
const { cells, pitch } = scene
const count = cells * cells
const trace = {
  owner: new Int32Array(count).fill(-1),
  u: new Float32Array(count),
  v: new Float32Array(count),
  contributions: [] as MaterialContribution[][]
}

function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, reference)
}
const initial = report()
const logical = drawPixelScene({ ...scene, pitch: 1 }, trace).pixels
const lastSurfaces = scene.parts.map((part) => part.surface && structuredClone(part.surface))

const response = Array.from({ length: pitch ** 2 }, (_, k) =>
  gridResponse(k % pitch, Math.floor(k / pitch), pitch))
function targetAt(i: number, channel: number): number {
  const x = i % cells * pitch
  const y = Math.floor(i / cells) * pitch
  const residual = response.map(({ gain, bias }, k) => {
    const offset = ((y + Math.floor(k / pitch)) * reference.width + x + k % pitch) * 4 + channel
    return (reference.data[offset] - bias) / gain - logical[i * 4 + channel]
  })
  residual.sort((a, b) => a - b)
  const middle = Math.floor(residual.length / 2)
  return residual.length % 2 ? residual[middle] : (residual[middle - 1] + residual[middle]) / 2
}

const entries = scene.parts.map((): Array<{ sample: number; weight: number[] }> => [])
const residual = Array.from({ length: count }, (): [number, number, number] => [0, 0, 0])
const coverage = scene.parts.map(() => 0)
for (const items of trace.contributions) {
  for (const { layer, weight } of items ?? []) coverage[layer] += weight
}
const surfaces = scene.parts.map((part, index): Surface | undefined => {
  if (part.surface) return structuredClone(part.surface)
  if (coverage[index] < 8) return
  const length = Math.max(2, Math.min(5, Math.floor(Math.sqrt(coverage[index] / 3))))
  return { columns: length, rows: length,
    controls: Array.from({ length: length ** 2 }, () => [0, 0, 0]) }
})
for (const [i, items] of trace.contributions.entries()) {
  if (!items?.length) continue
  const x = i % cells * pitch + pitch / 2
  const y = Math.floor(i / cells) * pitch + pitch / 2
  const ref = (y * reference.width + x) * 4
  if ([11, 15, 20].every((value, c) => Math.abs(reference.data[ref + c] - value) <= 5)) continue
  residual[i] = [targetAt(i, 0), targetAt(i, 1), targetAt(i, 2)]
  for (const { layer, u, v, weight } of items) {
    const surface = surfaces[layer]
    if (!surface) continue
    entries[layer].push({ sample: i, weight: surfaceBasis(u, v, surface.columns, surface.rows).map((w) => w * weight) })
  }
}

const original = surfaces.map((surface) => surface?.controls.map((control) => control.slice()))
for (let pass = 0; pass < 16; pass++) {
  for (const [layer, surface] of surfaces.entries()) {
    if (!surface || !entries[layer].length) continue
    for (const [k, point] of surface.controls.entries()) {
      const relevant = entries[layer].filter((item) => item.weight[k] > .001)
      if (!relevant.length) continue
      for (let c = 0; c < 3; c++) {
        let numerator = .65 * (original[layer][k][c] - point[c])
        let denominator = .65
        for (const { sample, weight } of relevant) {
          const error = residual[sample][c]
          const influence = Math.min(1, 24 / Math.max(24, Math.abs(error)))
          numerator += error * weight[k] * influence
          denominator += weight[k] ** 2 * influence
        }
        const value = Math.max(-135, Math.min(135, point[c] + numerator / denominator))
        const change = value - point[c]
        point[c] = value
        for (const { sample, weight } of relevant) residual[sample][c] -= change * weight[k]
      }
    }
  }
}

function acceptable(candidate: ReturnType<typeof report>, baseline: ReturnType<typeof report>) {
  return candidate.pixelsAtOrAboveFivePercent <= baseline.pixelsAtOrAboveFivePercent
    && candidate.normalizedError <= baseline.normalizedError
    && candidate.visibleNormalizedError <= baseline.visibleNormalizedError
    && candidate.pixelsAtOrAboveFortyPercent <= baseline.pixelsAtOrAboveFortyPercent
    && candidate.worstPixelNormalizedError <= baseline.worstPixelNormalizedError
}
let best = initial
for (const [i, part] of scene.parts.entries()) {
  const surface = surfaces[i]
  if (!surface || !entries[i].length) continue
  surface.controls = surface.controls.map((control) => control.map(Math.round) as [number, number, number])
  part.surface = surface
  const candidate = report()
  if (acceptable(candidate, best)) best = candidate
  else part.surface = lastSurfaces[i]
}
const final = report()
console.log(JSON.stringify({ initial, final }, null, 2))
assert.ok(final.pixelsAtOrAboveFivePercent < initial.pixelsAtOrAboveFivePercent)
const calibration = calibrateSketch(sketch, scene)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
