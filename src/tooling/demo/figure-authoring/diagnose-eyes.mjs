import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { solveFace } from '../../../../packages/engine/authoring/src/figure/face.ts'
import { solveRibbons } from '../../../../packages/engine/authoring/src/figure/ribbon.ts'
import {
  compositeMaterials,
  decodePng,
  encodePng,
  inspectMaterials,
  pixelAt
} from '../../../../packages/engine/raster/src/index.ts'
import { referenceMiku } from './reference-miku.mjs'

const [reference, currentStyle, correctedStyle] = process.argv.slice(2)
assert.ok(reference && currentStyle, 'Usage: diagnose-eyes.mjs reference.png current.json [corrected.json]')
const out = fileURLToPath(new URL('../../../../out/figure-authoring-probe/miku-eye-diagnosis/', import.meta.url))
mkdirSync(out, { recursive: true })
const original = decodePng(readFileSync(reference))
const solve = { face: solveFace, ribbon: solveRibbons }
const style = JSON.parse(readFileSync(currentStyle, 'utf8'))
const scenes = { current: referenceMiku(solve, style) }
const windows = {
  'left-eye': { lid: [146, 97, 160, 102], iris: [151, 101, 158, 108] },
  'right-eye': { lid: [168, 94, 183, 99], iris: [173, 97, 182, 104] }
}

function collect([left, top, right, bottom], signal) {
  const result = []
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const weight = signal(x, y)
      if (weight > 0) result.push({ x, y, weight })
    }
  }
  return result
}

const luma = ([r, g, b]) => (54 * r + 183 * g + 19 * b) / 256
const targetLid = Object.fromEntries(
  Object.entries(windows).map(([id, { lid }]) => [
    id,
    collect(lid, (x, y) => (luma(pixelAt(original, x, y)) < 95 ? 1 : 0))
  ])
)
const targetIris = Object.fromEntries(
  Object.entries(windows).map(([id, { iris }]) => [
    id,
    collect(iris, (x, y) => {
      const [r, g, b] = pixelAt(original, x, y)
      return g - r > 18 && b - r > 8 ? 1 : 0
    })
  ])
)

function centroid(points) {
  const area = points.reduce((n, { weight }) => n + weight, 0)
  const sumX = points.reduce((n, { x, weight }) => n + (x + 0.5) * weight, 0)
  const sumY = points.reduce((n, { y, weight }) => n + (y + 0.5) * weight, 0)
  return area ? { area: +area.toFixed(2), x: +(sumX / area).toFixed(3), y: +(sumY / area).toFixed(3) } : { area }
}

const current = scenes.current
const occluder = /^(bangs|fringe-strands|jaw-hair|headphone|mic-)/
scenes.noHairOcclusion = {
  ...current,
  layers: current.layers
    .filter(({ id }) => !occluder.test(id))
    .map((layer) => ({
      ...layer,
      contactShadow: undefined
    }))
}
const eyeLayers = /^(left-eye|right-eye)-(iris|pupil|glint|catchlight)$/
const irisShifts = Object.fromEntries(
  Object.keys(windows).map((id) => {
    const { x: targetX, y: targetY } = centroid(targetIris[id])
    const { contour } = current.layers.find((layer) => layer.id === id + '-iris')
    const center = (index) =>
      (Math.max(...contour.map((point) => point[index])) + Math.min(...contour.map((point) => point[index]))) / 2
    return [id, [targetX - center(0), targetY - center(1)]]
  })
)
scenes.moveIrisOnly = {
  ...current,
  layers: current.layers.map((layer) => {
    const match = layer.id.match(eyeLayers)
    if (!match) return layer
    const [dx, dy] = irisShifts[match[1]]
    return { ...layer, contour: layer.contour.map(([x, y]) => [x + dx, y + dy]) }
  })
}
if (correctedStyle && correctedStyle !== '--solve') {
  scenes.corrected = referenceMiku(solve, JSON.parse(readFileSync(correctedStyle, 'utf8')))
}

function diagnose(scene) {
  const frame = compositeMaterials(scene)
  return Object.fromEntries(
    Object.entries(windows).map(([id, { lid, iris }]) => {
      const contribution = inspectMaterials(scene, id + '-upper-lid').contribution
      const bounds = [lid[0], lid[1] - 4, lid[2] + 4, lid[3] + 2]
      const drawnLid = collect(bounds, (x, y) => contribution[y * frame.width + x])
      const atSource = targetLid[id].reduce((sum, { x, y }) => sum + contribution[y * frame.width + x], 0)
      const sourceDark = targetLid[id].filter(({ x, y }) => luma(pixelAt(frame, x, y)) < 95).length
      const eyeBox = [lid[0], lid[1], lid[2], iris[3]]
      let diff = 0
      let count = 0
      for (let y = eyeBox[1]; y < eyeBox[3]; y++) {
        for (let x = eyeBox[0]; x < eyeBox[2]; x++) {
          const a = pixelAt(frame, x, y)
          const b = pixelAt(original, x, y)
          diff += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
          count += 3
        }
      }
      return [
        id,
        {
          lid: centroid(drawnLid),
          lidAtSource: +atSource.toFixed(3),
          darkPixelsAtSource: sourceDark,
          eyeRgbError: +((100 * diff) / (count * 255)).toFixed(3)
        }
      ]
    })
  )
}

const results = {}
for (const [id, scene] of Object.entries(scenes)) {
  results[id] = diagnose(scene)
  writeFileSync(join(out, id + '.png'), encodePng(compositeMaterials(scene)))
}
let alignment
if (correctedStyle === '--solve') {
  const ids = Object.keys(windows)
  const observed = results.noHairOcclusion
  const maxDelta = (i) => {
    const values = current.layers.find(({ id }) => id === 'hair-mass').contour.map((point) => point[i])
    return Math.max(...values) - Math.min(...values)
  }
  const faceWidth = maxDelta(0) * 0.75
  const faceHeight = maxDelta(1) * 0.68
  const dx = ids.map((id) => centroid(targetLid[id]).x - observed[id].lid.x)
  const dy = ids.map((id) => centroid(targetLid[id]).y - observed[id].lid.y)
  const bound = (n, min, max) => Math.max(min, Math.min(max, n))
  const pairShift = (dx[0] + dx[1]) / (2 * faceWidth)
  const pairDrop = (dy[0] + dy[1]) / (2 * faceHeight)
  const spread = bound((dx[1] - dx[0]) / (2 * style.yaw * faceWidth), 0, 0.16)
  const initialGaze = style.gaze
  const candidates = []
  for (const shiftWeight of [0.6, 0.8, 1]) {
    for (const dropWeight of [0, 0.75]) {
      const pose = {
        ...style,
        eyes: {
          ...style.eyes,
          form: {
            ...style.eyes.form,
            lateral: bound(pairShift * shiftWeight, -0.15, 0.15),
            perspectiveSpread: spread * shiftWeight,
            seat: bound(style.eyes.form.seat + pairDrop * dropWeight, -0.08, 0.16)
          }
        }
      }
      const moved = referenceMiku(solve, pose)
      const gazeDx = ids.map((id) => {
        const xs = moved.layers.find((layer) => layer.id === id + '-iris').contour.map((point) => point[0])
        const left = Math.min(...xs)
        const right = Math.max(...xs)
        return (centroid(targetIris[id]).x - (left + right) / 2) / ((right - left) / 2)
      })
      for (const gazeWeight of [0.5, 1]) {
        const candidate = { ...pose, gaze: bound(initialGaze + ((gazeDx[0] + gazeDx[1]) * gazeWeight) / 2, -1, 1) }
        const scene = referenceMiku(solve, candidate)
        const scores = diagnose(scene)
        const meanError = (scores[ids[0]].eyeRgbError + scores[ids[1]].eyeRgbError) / 2
        const overlap = ids.reduce((sum, id) => sum + scores[id].lidAtSource, 0)
        candidates.push({ candidate, scores, meanError, overlap, objective: meanError - overlap * 0.15 })
      }
    }
  }
  candidates.sort((a, b) => a.objective - b.objective)
  const best = candidates[0]
  results.corrected = best.scores
  alignment = { dx, dy, candidates: candidates.length, selected: best }
  assert.ok(best.scores['left-eye'].lidAtSource > results.current['left-eye'].lidAtSource)
  assert.ok(best.scores['right-eye'].lidAtSource >= results.current['right-eye'].lidAtSource)
  for (const id of ids) {
    assert.ok(best.scores[id].eyeRgbError < results.current[id].eyeRgbError, id + ' did not improve in the fixed crop')
  }
  writeFileSync(join(out, 'face-style.json'), JSON.stringify(best.candidate, null, 2) + '\n')
  writeFileSync(join(out, 'corrected.png'), encodePng(compositeMaterials(referenceMiku(solve, best.candidate))))
}
const report = {
  windows,
  source: Object.fromEntries(
    Object.keys(windows).map((id) => [id, { lid: centroid(targetLid[id]), iris: centroid(targetIris[id]) }])
  ),
  irisShifts,
  alignment,
  results
}
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
