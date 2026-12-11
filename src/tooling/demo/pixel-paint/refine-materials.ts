import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { drawPixelScene, gridResponse } from './drawing.ts'
import { calibrateSketch, pixelTools, type Sketch } from './layout.ts'
import { surfaceBasis, type Surface } from './paint.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const reference = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
const { cells, pitch } = scene
const fieldLength = cells * cells
const trace = {
  owner: new Int32Array(fieldLength).fill(-1),
  u: new Float32Array(fieldLength),
  v: new Float32Array(fieldLength)
}

function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, reference)
}

function median(samples: { value: number; weight: number }[]): number {
  samples.sort((a, b) => a.value - b.value)
  const half = samples.reduce((sum, sample) => sum + sample.weight, 0) / 2
  let weight = 0
  for (const sample of samples) {
    weight += sample.weight
    if (weight >= half) return sample.value
  }
  throw new Error('Missing samples')
}

const initial = report()
// 先由瓦片的共享网格响应反算材料色目标。每次反算使用整格的所有物理像素。
const response = Array.from({ length: pitch * pitch }, (_, i) => gridResponse(i % pitch, Math.floor(i / pitch), pitch))
const targets = Array.from({ length: fieldLength }, (_, i) => {
  const x = i % cells * pitch
  const y = Math.floor(i / cells) * pitch
  const visible = Array.from({ length: 3 }, (_, c) => median(response.map(({ gain, bias }, j) => {
    const offset = ((y + Math.floor(j / pitch)) * reference.width + x + j % pitch) * 4
    return { value: (reference.data[offset + c] - bias) / gain, weight: gain }
  })))
  // 不让材质着色掩盖轮廓错误。
  return visible.every((value, c) => Math.abs(value - [11, 15, 20][c]) < 8) ? null : visible
})

const oldSurfaces = scene.parts.map((part) => part.surface)
scene.parts.forEach((part) => { delete part.surface })
const { pixels } = drawPixelScene({ ...scene, pitch: 1 }, trace)
const byPart = scene.parts.map((_, owner) => targets.flatMap((rgb, i) =>
  rgb && trace.owner[i] === owner ? [{ i, rgb }] : []))
const candidateSurfaces = byPart.map((observations, layer): Surface | undefined => {
  if (observations.length < 12) return oldSurfaces[layer]
  const side = Math.min(11, Math.max(2, Math.floor(Math.sqrt(observations.length / 3))))
  const controls = Array.from({ length: side * side }, (): [number, number, number] => [0, 0, 0])
  const samples = observations.map(({ i, rgb }) => ({
    weights: surfaceBasis(trace.u[i], trace.v[i], side, side),
    residual: rgb.map((value, c) => value - pixels[i * 4 + c])
  }))
  const residuals = samples.map(({ residual }) => residual.slice())
  for (let iteration = 0; iteration < 24; iteration++) {
    for (const [k, point] of controls.entries()) {
      for (let c = 0; c < 3; c++) {
        let gain = .28
        let error = -.28 * point[c]
        for (const [i, sample] of samples.entries()) {
          const weight = sample.weights[k]
          if (!weight) continue
          const residual = residuals[i][c]
          const robust = iteration < 8 ? 1 : Math.min(1, 19 / Math.max(19, Math.abs(residual)))
          gain += robust * weight * weight
          error += robust * residual * weight
        }
        const next = Math.max(-120, Math.min(120, point[c] + error / gain))
        const delta = next - point[c]
        point[c] = next
        for (const [i, sample] of samples.entries()) residuals[i][c] -= delta * sample.weights[k]
      }
    }
  }
  return { columns: side, rows: side,
    controls: controls.map((point) => point.map(Math.round) as [number, number, number]) }
})

scene.parts.forEach((part, i) => { part.surface = oldSurfaces[i] })
let best = initial
for (const [i, part] of scene.parts.entries()) {
  part.surface = candidateSurfaces[i]
  const candidate = report()
  if (candidate.pixelsAtOrAboveFivePercent <= best.pixelsAtOrAboveFivePercent
      && candidate.visibleNormalizedError <= best.visibleNormalizedError
      && candidate.normalizedError <= best.normalizedError) best = candidate
  else part.surface = oldSurfaces[i]
}
const final = report()
assert.ok(final.pixelsAtOrAboveFivePercent < initial.pixelsAtOrAboveFivePercent
  && final.normalizedError < initial.normalizedError, JSON.stringify({ initial, final }))
const calibration = calibrateSketch(sketch, scene)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
console.log(JSON.stringify({ initial, final }, null, 2))
