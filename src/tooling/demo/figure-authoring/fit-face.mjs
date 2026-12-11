import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { solveFace } from '../../../../packages/engine/authoring/src/figure/face.ts'
import { solveRibbons } from '../../../../packages/engine/authoring/src/figure/ribbon.ts'
import {
  compositeMaterials,
  decodePng,
  encodePng,
  sampleGrid,
  upscaleNearest
} from '../../../../packages/engine/raster/src/index.ts'
import { referenceMiku } from './reference-miku.mjs'

const referencePath = process.argv[2]
assert.ok(referencePath, 'Usage: node --experimental-strip-types fit-face.mjs <reference.png>')
const root = fileURLToPath(new URL('../../../../', import.meta.url))
const out = join(root, 'out/figure-authoring-probe/miku-quant-fit')
mkdirSync(out, { recursive: true })
const source = readFileSync(referencePath)
const target = decodePng(source)
const solve = { ribbon: solveRibbons, face: solveFace }
const baseScene = referenceMiku(solve)
assert.equal(target.width, baseScene.width)
assert.equal(target.height, baseScene.height)

// 评分窗口固定在参考图坐标，拟合过程不能把角色重新移动到更容易得分的位置。
const viewport = { x: 110, y: 58, w: 112, h: 94 }
const regions = {
  face: { x: 132, y: 80, w: 72, h: 52 },
  eyes: { x: 144, y: 92, w: 40, h: 18 },
  chin: { x: 148, y: 110, w: 44, h: 18 }
}
const grid = { cell: 2, anchor: [0, 0] }
const goals = Object.fromEntries(
  Object.entries(regions).map(([name, rect]) => [name, sampleGrid(target, rect, grid, 'area').color])
)
const move = (contour) => contour.map(([x, y]) => [x - viewport.x, y - viewport.y])

function windowRender(scene) {
  return compositeMaterials({
    ...scene,
    width: viewport.w,
    height: viewport.h,
    layers: scene.layers.map((layer) => ({
      ...layer,
      contour: move(layer.contour),
      materialSpace: layer.materialSpace && move(layer.materialSpace),
      clips: layer.clips?.map(move),
      openings: layer.openings?.map(move)
    }))
  })
}

function meanError(candidate, desired) {
  let total = 0
  for (let i = 0; i < desired.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) total += Math.abs(candidate[i + channel] - desired[i + channel])
  }
  return (100 * total) / (255 * (desired.length / 4) * 3)
}

function measure(image, origin = { x: 0, y: 0 }) {
  const errors = Object.fromEntries(
    Object.entries(regions).map(([name, rect]) => {
      const local = { ...rect, x: rect.x - origin.x, y: rect.y - origin.y }
      return [name, meanError(sampleGrid(image, local, grid, 'area').color, goals[name])]
    })
  )
  return { ...errors, weighted: errors.face * 0.5 + errors.eyes * 0.25 + errors.chin * 0.25 }
}

const evaluate = (params) => measure(windowRender(referenceMiku(solve, faceStyle(params))), viewport)
const faceStyle = ({ yaw, tilt, gaze, jawLength, napeLift, openness, lift, spacing, lashes, shape, expression }) => ({
  yaw,
  tilt,
  gaze,
  jawLength,
  napeLift,
  shape,
  expression,
  eyes: { openness, lift, spacing, lashes }
})
const baselineImage = compositeMaterials(baseScene)
const baseline = measure(baselineImage)
assert.deepEqual(measure(windowRender(baseScene), viewport), baseline, 'optimization crop changed the score')

let calls = 0
let bestParams = {
  yaw: 0.36,
  tilt: -6,
  gaze: 0,
  jawLength: 0,
  napeLift: 0.65,
  openness: 0.78,
  lift: 0.14,
  spacing: 1,
  lashes: 0.7,
  shape: 'oval',
  expression: 'smile'
}
let best = evaluate(bestParams)
const start = best
calls++
const history = []
function tryParams(delta) {
  const params = { ...bestParams, ...delta }
  const result = evaluate(params)
  calls++
  if (result.weighted < best.weighted - 1e-9) {
    best = result
    bestParams = params
    history.push({ delta, weighted: result.weighted })
  }
}

for (const shape of ['round', 'angular']) tryParams({ shape })
tryParams({ expression: 'calm' })
const axes = {
  yaw: [-0.55, 0.7, 0.21],
  tilt: [-16, 12, 4],
  gaze: [-0.65, 0.65, 0.27],
  jawLength: [-0.12, 0.12, 0.085],
  napeLift: [0.45, 1, 0.2],
  openness: [0.46, 1, 0.17],
  lift: [-0.28, 0.3, 0.14],
  spacing: [0.82, 1.18, 0.1],
  lashes: [0.48, 1, 0.21]
}

for (const rate of [1, 0.5, 0.25]) {
  for (const [key, [min, max, step]] of Object.entries(axes)) {
    const value = bestParams[key]
    for (const sign of [-1, 1]) {
      const candidate = Math.max(min, Math.min(max, value + sign * step * rate))
      if (candidate !== value) tryParams({ [key]: candidate })
    }
  }
}

const fitted = compositeMaterials(referenceMiku(solve, faceStyle(bestParams)))
assert.deepEqual(measure(fitted), best, 'full render diverged from fitting score')
assert.ok(best.weighted < baseline.weighted, 'fit did not improve the fixed objective')

function quantized(image, rect) {
  const sampled = sampleGrid(image, rect, grid, 'area')
  return { width: sampled.cols, height: sampled.rows, data: sampled.color }
}

const candidateStyle = faceStyle(bestParams)
writeFileSync(join(out, 'face-style.json'), JSON.stringify(candidateStyle, null, 2) + '\n')
writeFileSync(join(out, 'candidate.png'), encodePng(fitted))
const whole = { x: 0, y: 0, w: target.width, h: target.height }
writeFileSync(join(out, 'reference-pixelated.png'), encodePng(quantized(target, whole)))
for (const [name, image] of [
  ['reference', target],
  ['baseline', baselineImage],
  ['fitted', fitted]
]) {
  writeFileSync(join(out, name + '-detail.png'), encodePng(upscaleNearest(quantized(image, viewport), 5)))
}
const report = {
  sourceSha256: createHash('sha256').update(source).digest('hex'),
  cell: grid.cell,
  regions,
  evaluations: calls,
  baseline,
  constrainedSeed: start,
  fitted: best,
  history,
  candidateRgbaSha256: createHash('sha256').update(fitted.data).digest('hex')
}
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
