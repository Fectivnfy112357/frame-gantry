import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { drawPixelScene, gridResponse } from './drawing.ts'
import { calibrateSketch, pixelTools, type Sketch } from './layout.ts'
import { detailWeight, type MaterialContribution, type MaterialDetail } from './paint.ts'
import { buildSketch } from './reference-scene.ts'
import { compilePixelSketch } from './render-sketch.ts'
import { compareCoordinates, loadReference } from './reference-metrics.ts'

const reference = loadReference(process.argv[2])
const sketch = buildSketch(pixelTools) as Sketch
const scene = compilePixelSketch(sketch, 'portrait-study')
const { cells, pitch } = scene
const count = cells ** 2
const directional = process.argv[3] === 'directional'
const fineBrush = process.argv[3] === 'fine'
const crisp = process.argv[3] === 'crisp' || fineBrush
const trace = { owner: new Int32Array(count).fill(-1), u: new Float32Array(count),
  v: new Float32Array(count), contributions: [] as MaterialContribution[][] }
const logical = drawPixelScene({ ...scene, pitch: 1 }, trace).pixels
const response = Array.from({ length: pitch ** 2 }, (_, k) => gridResponse(k % pitch, Math.floor(k / pitch), pitch))
function median(values: number[]) {
  values.sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
}
const residual = Array.from({ length: count }, (_, i) => {
  const x = i % cells * pitch
  const y = Math.floor(i / cells) * pitch
  return [0, 1, 2].map((c) => median(response.map(({ gain, bias }, j) => {
    const offset = ((y + Math.floor(j / pitch)) * reference.width + x + j % pitch) * 4
    return (reference.data[offset + c] - bias) / gain - logical[i * 4 + c]
  })))
})
function report() {
  const { width, height, pixels: data } = drawPixelScene(scene)
  return compareCoordinates({ width, height, data }, reference)
}
function score(error: number[]) {
  const total = error.reduce((n, v) => n + Math.abs(v), 0)
  return total + Math.max(0, total - 38.25) * 2.5 + (total >= 38.25 ? 24 : 0)
}

const initial = report()
let best = initial
const accepted: string[] = []
for (const [layer, part] of scene.parts.entries()) {
  const observations = trace.contributions.flatMap((items, sample) => {
    const fragment = items.find((item) => item.layer === layer)
    if (!fragment || fragment.weight < .20) return []
    const x = sample % cells * pitch + Math.floor(pitch / 2)
    const y = Math.floor(sample / cells) * pitch + Math.floor(pitch / 2)
    const i = (y * reference.width + x) * 4
    if ([11, 15, 20].every((value, c) => Math.abs(reference.data[i + c] - value) <= 5)) return []
    return [{ ...fragment, sample }]
  })
  if (observations.length < (directional || crisp ? 9 : 18)) continue
  const brushes = fineBrush ? [
      { radiusU: .12, radiusV: .045, angle: 0, hardness: .64 },
      { radiusU: .14, radiusV: .05, angle: Math.PI / 4, hardness: .56 },
      { radiusU: .12, radiusV: .045, angle: Math.PI / 2, hardness: .64 },
      { radiusU: .14, radiusV: .05, angle: -Math.PI / 4, hardness: .56 },
      { radiusU: .070, radiusV: .070, hardness: .62 },
      { radiusU: .11, radiusV: .085, hardness: .52 }
    ] : crisp ? [
      { radiusU: .17, radiusV: .065, angle: 0, hardness: .52 },
      { radiusU: .19, radiusV: .07, angle: Math.PI / 4, hardness: .48 },
      { radiusU: .18, radiusV: .065, angle: Math.PI / 2, hardness: .52 },
      { radiusU: .19, radiusV: .07, angle: -Math.PI / 4, hardness: .48 },
      { radiusU: .095, radiusV: .095, hardness: .58 },
      { radiusU: .14, radiusV: .11, hardness: .45 }
    ] : directional
    ? [
        { radiusU: .23, radiusV: .075, angle: 0 },
        { radiusU: .23, radiusV: .08, angle: Math.PI / 4 },
        { radiusU: .23, radiusV: .075, angle: Math.PI / 2 },
        { radiusU: .23, radiusV: .08, angle: -Math.PI / 4 },
        { radiusU: .10, radiusV: .10 }
      ]
    : [.14, .22, .32].map((radius) => ({ radiusU: radius, radiusV: radius }))
  const candidates = brushes.flatMap((brush) => {
    const division = fineBrush ? 19 : crisp ? 15 : directional ? 12 : brush.radiusU < .20 ? 10 : 7
    return Array.from({ length: (division + 1) ** 2 }, (_, k) => {
      const detail = { ...brush, u: k % (division + 1) / division, v: Math.floor(k / (division + 1)) / division }
      const influence = observations.flatMap(({ u, v, weight, sample }) => {
        const strength = weight * detailWeight(u, v, detail)
        return strength > .045 ? [{ strength, sample }] : []
      })
      return { detail, influence }
    }).filter(({ influence }) => influence.length >= (fineBrush ? 3 : crisp || directional ? 4 : 7))
  })

  const original = part.materialDetails ?? []
  const staged: MaterialDetail[] = []
  const changed = new Map<number, number[]>()
  const iterations = Math.min(crisp ? 30 : directional ? 24 : 16,
    Math.ceil(observations.length / (crisp ? 6 : directional ? 7 : 10)))
  for (let i = 0; i < iterations; i++) {
    let next: MaterialDetail | undefined
    let nextInfluence: { strength: number; sample: number }[] = []
    let maxImprovement = 5
    for (const { detail, influence } of candidates) {
      const denominator = influence.reduce((sum, { strength }) => sum + strength ** 2, .6)
      const ideal = [0, 1, 2].map((c) => influence.reduce((sum, { strength, sample }) =>
        sum + Math.max(-95, Math.min(95, residual[sample][c])) * strength, 0) / denominator)
      for (const blend of [.62, 1]) {
        const tint = ideal.map((value) => Math.round(Math.max(-85, Math.min(85, value * blend)))) as MaterialDetail['tint']
        const improvement = influence.reduce((sum, { strength, sample }) =>
          sum + score(residual[sample]) - score(residual[sample].map((v, c) => v - tint[c] * strength)), 0)
        if (improvement > maxImprovement) {
          maxImprovement = improvement
          next = { ...detail, tint }
          nextInfluence = influence
        }
      }
    }
    if (!next) break
    staged.push(next)
    for (const { strength, sample } of nextInfluence) {
      if (!changed.has(sample)) changed.set(sample, [...residual[sample]])
      residual[sample] = residual[sample].map((value, c) => value - strength * next.tint[c])
    }
  }
  if (!staged.length) continue
  part.materialDetails = [...original, ...staged]
  const measured = report()
  if (measured.pixelsAtOrAboveFivePercent < best.pixelsAtOrAboveFivePercent
      && measured.pixelsAtOrAboveFortyPercent <= best.pixelsAtOrAboveFortyPercent
      && measured.worstPixelNormalizedError <= best.worstPixelNormalizedError
      && measured.visibleNormalizedError <= best.visibleNormalizedError) {
    best = measured
    accepted.push(part.id)
  } else {
    part.materialDetails = original
    for (const [i, value] of changed) residual[i] = value
  }
}

const final = report()
console.log(JSON.stringify({ initial, final, accepted }, null, 2))
assert.ok(final.pixelsAtOrAboveFivePercent < initial.pixelsAtOrAboveFivePercent)
const calibration = calibrateSketch(sketch, scene)
writeFileSync('src/tooling/demo/pixel-paint/art-direction.ts',
  '// 参考画作的离线校准数据。运行期由 SDK 加载，客户端不写坐标或色值。\n'
  + 'export const artDirection = ' + JSON.stringify(calibration, null, 2) + '\n')
