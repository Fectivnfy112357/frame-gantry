import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { decodePng } from '../../../../packages/engine/raster/src/png.ts'
import { compileFigureSketch, figureSketchTools, renderFigureSketch } from './figure-sketch.ts'
import { drawPixelScene } from '../pixel-paint/drawing.ts'
import { buildFigure, portraitColorLighting } from './portrait.ts'
import { buildCourier, courierColorLighting } from './courier.ts'

const clipRect = (left, right) => [
  ['M', left, 2], ['L', right, 2], ['L', right, 12], ['L', left, 12], ['Z']
]
const clipFixture = [
  { id: 'base', color: 'linen', resolvedPath: clipRect(2, 8) },
  { id: 'window', color: 'ink', resolvedPath: clipRect(5, 12), clipTo: 'base' },
  { id: 'insert', color: 'cyan', resolvedPath: clipRect(6, 11), clipTo: 'window' },
].map((part) => ({ shape: 'oval', size: [1, 1], outline: false, ...part }))
for (const edgeSampling of ['hard', 'area']) {
  const scene = { cells: 16, rows: 16, pitch: 1, grid: false, background: '#ffffff', edgeSampling }
  const { pixels } = drawPixelScene({ ...scene, parts: clipFixture })
  const { pixels: exposed } = drawPixelScene({ ...scene, parts: clipFixture.map((part) => part.id === 'window'
    ? { ...part, clipTo: undefined } : part) })
  const outside = (6 * 16 + 9) * 4
  const inside = (6 * 16 + 6) * 4
  assert.deepEqual(pixels.slice(outside, outside + 4), new Uint8ClampedArray([255, 255, 255, 255]))
  assert.notDeepEqual(exposed.slice(outside, outside + 4), pixels.slice(outside, outside + 4))
  assert.deepEqual(exposed.slice(inside, inside + 4), pixels.slice(inside, inside + 4))
}
const shadowFixture = {
  cells: 16, rows: 16, pitch: 1, grid: false, edgeSampling: 'area',
  parts: [
    { id: 'receiver', shape: 'oval', size: [1, 1], color: 'linen', outline: false,
      resolvedPath: clipRect(1, 14), contactShadow: { from: 'caster', width: .3, strength: .3 } },
    { id: 'caster', shape: 'oval', size: [1, 1], color: 'ink', outline: false,
      resolvedPath: clipRect(2, 13),
      resolvedCutout: [['M', 5, 4], ['L', 11, 4], ['L', 11, 10], ['L', 5, 10], ['Z']] },
  ]
}
const noShadow = { ...shadowFixture, parts: [
  { ...shadowFixture.parts[0], contactShadow: undefined }, shadowFixture.parts[1]
] }
const unshaded = drawPixelScene(noShadow).pixels
const shaded = drawPixelScene(shadowFixture).pixels
const innerEdge = (6 * 16 + 5) * 4
assert.ok(shaded[innerEdge] < unshaded[innerEdge])
const occluded = (6 * 16 + 3) * 4
assert.deepEqual(shaded.slice(occluded, occluded + 4), unshaded.slice(occluded, occluded + 4))

for (const client of ['portrait', 'courier']) {
  const spriteSource = readFileSync('src/tooling/demo/pixel-figure/' + client + '.ts', 'utf8')
  assert.doesNotMatch(spriteSource, /art-direction|baseline|size\s*:|offset\s*:|#[\da-f]{6}\b|\[\s*['"][MLQCVZ]['"]/i)
}

function checkRender(label, sketch) {
  const directory = 'out/pixel-figure/' + label + '/render/frames'
  const frames = readdirSync(directory).filter((name) => name.endsWith('.png'))
  assert.equal(frames.length, 1)
  const actual = decodePng(readFileSync(directory + '/' + frames[0]))
  const expected = renderFigureSketch(sketch)
  assert.equal(actual.width, expected.width)
  assert.equal(actual.height, expected.height)
  assert.deepEqual(actual.data, expected.pixels)
  return actual
}

const alternateSketch = buildFigure(figureSketchTools, true)
const referenceSketch = buildFigure(figureSketchTools)
const image = checkRender('reference', referenceSketch)
const colorStudy = checkRender('color-study', { ...referenceSketch, colorLighting: portraitColorLighting })
const fabricSketch = buildFigure(figureSketchTools, false, false, true)
const fabric = checkRender('fabric-study', fabricSketch)
assert.deepEqual(fabricSketch.pieces.filter(({ id }) => id !== 'vest'),
  referenceSketch.pieces.filter(({ id }) => id !== 'vest'))
const attachedReturn = checkRender('attached-return', buildFigure(figureSketchTools, false, true))
const diagnostic = { ...compileFigureSketch(referenceSketch), pitch: 1 }
const logicalPixels = diagnostic.cells * diagnostic.rows
const trace = { owner: new Int32Array(logicalPixels), u: new Float32Array(logicalPixels),
  v: new Float32Array(logicalPixels), contributions: [] }
assert.deepEqual(drawPixelScene(diagnostic, trace).pixels, drawPixelScene(diagnostic).pixels)
assert.ok(trace.contributions.some((items) => items.length > 1 && items.every((item) => item.weight < 1)))
assert.ok(trace.contributions.every((items) => items.reduce((sum, item) => sum + item.weight, 0) <= 1 + 1e-9))
const alternate = checkRender('alternate', alternateSketch)
const courierSketch = buildCourier(figureSketchTools)
const courier = checkRender('courier', courierSketch)
const courierColor = checkRender('courier-color', { ...courierSketch, colorLighting: courierColorLighting })
const { frame, openFrame, region, between } = figureSketchTools
const opened = { ...courierSketch, pieces: [...courierSketch.pieces,
  { id: 'opening-probe', color: 'blue', outline: false, shape: 'oval',
    placement: openFrame(frame('head', 'head', 'head'), region([
      between('head', 'temple-left', .25), 'eye-left', 'eye-right',
      between('head', 'temple-right', .25)], .1)) }] }
const aperture = compileFigureSketch(opened)
const last = aperture.parts.at(-1)
assert.ok(last.resolvedCutout.length > 0)
const filled = { ...aperture, parts: [...aperture.parts.slice(0, -1), { ...last, resolvedCutout: undefined }] }
const drawFilled = drawPixelScene(filled).pixels
assert.ok(drawPixelScene(aperture).pixels.some((value, i) => value !== drawFilled[i]))
const courierFabricSketch = buildCourier(figureSketchTools, true)
const courierFabric = checkRender('courier-fabric', courierFabricSketch)
const originalFacing = compileFigureSketch(courierFabricSketch).parts.find(({ id }) => id === 'coat-facing')
assert.equal(originalFacing.clipTo, 'coat')
const widenedCoat = { ...courierFabricSketch, pieces: courierFabricSketch.pieces.map((part) => part.id === 'coat'
  ? { ...part, placement: { ...part.placement, breadth: part.placement.breadth * 1.3 } } : part) }
assert.notDeepEqual(compileFigureSketch(widenedCoat).parts.find(({ id }) => id === 'coat-facing').resolvedPath,
  originalFacing.resolvedPath)
const unshadowedFabric = { ...courierFabricSketch, pieces: courierFabricSketch.pieces.map((part) => part.id === 'coat'
  ? { ...part, contactShadow: undefined } : part) }
const unshadowedPixels = renderFigureSketch(unshadowedFabric).pixels
const shadowCells = new Set()
for (let i = 0; i < courierFabric.data.length; i += 4) {
  if (courierFabric.data[i] === unshadowedPixels[i] && courierFabric.data[i + 1] === unshadowedPixels[i + 1]
    && courierFabric.data[i + 2] === unshadowedPixels[i + 2]) continue
  assert.ok(courierFabric.data[i] <= unshadowedPixels[i] && courierFabric.data[i + 1] <= unshadowedPixels[i + 1]
    && courierFabric.data[i + 2] <= unshadowedPixels[i + 2])
  const row = Math.floor(i / 4 / courierFabric.width / courierFabricSketch.pitch)
  const column = Math.floor((i / 4 % courierFabric.width) / courierFabricSketch.pitch)
  shadowCells.add(row * courierFabricSketch.cols + column)
}
assert.ok(shadowCells.size > 0)
const centerFabric = { ...courierFabricSketch, pieces: courierFabricSketch.pieces.map((part) => part.id === 'coat'
  ? { ...part, edgeSampling: 'area', materialSampling: undefined } : part) }
assert.ok(renderFigureSketch(centerFabric).pixels.some((value, i) => value !== courierFabric.data[i]))
const shadedScarf = { ...courierSketch, pieces: courierSketch.pieces.map((part) => part.id === 'breeze-scarf'
  ? { ...part, toneAlong: { center: .55, radius: .22, tint: [0, 0, .11] } } : part) }
const scarfPath = (sketch) => compileFigureSketch(sketch).parts.find((part) => part.id === 'breeze-scarf').resolvedPath
assert.deepEqual(scarfPath(shadedScarf), scarfPath(courierSketch))
assert.ok(renderFigureSketch(shadedScarf).pixels.some((value, i) => value !== courier.data[i]))
const sweptScarf = { ...courierSketch, pieces: courierSketch.pieces.map((part) => part.id === 'scarf-return-glint'
  ? { ...part, placement: figureSketchTools.band('scarf-return', [.28, .75],
    { sections: [[.55, .85], [.38, .68], [.55, .85], [.68, .96], [.55, .85]] }) } : part) }
const sweptParts = compileFigureSketch(sweptScarf).parts
const fixedParts = compileFigureSketch(courierSketch).parts
assert.deepEqual(sweptParts.filter(({ id }) => id !== 'scarf-return-glint').map(({ resolvedPath }) => resolvedPath),
  fixedParts.filter(({ id }) => id !== 'scarf-return-glint').map(({ resolvedPath }) => resolvedPath))
assert.ok(renderFigureSketch(sweptScarf).pixels.some((value, i) => value !== courier.data[i]))
const lateralProbe = { ...courierSketch, pieces: [
  ...courierSketch.pieces,
  ...['shoulder-right', 'elbow-right', figureSketchTools.beside('shoulder-right', 'elbow-right', .5, .25)]
    .map((anchor, index) => ({ id: 'probe-' + index, color: 'ink', shape: 'oval',
      placement: figureSketchTools.frame(anchor, 'detail') })),
] }
const [shoulder, elbow, lateral] = compileFigureSketch(lateralProbe).parts.slice(-3).map(({ offset }) =>
  [offset[0] * courierSketch.cols, offset[1] * courierSketch.rows])
const dx = elbow[0] - shoulder[0]
const dy = elbow[1] - shoulder[1]
assert.ok(Math.abs(lateral[0] - (shoulder[0] + dx / 2 - dy / 4)) < 1e-9)
assert.ok(Math.abs(lateral[1] - (shoulder[1] + dy / 2 + dx / 4)) < 1e-9)
const curvedCourier = { ...courierSketch, pieces: courierSketch.pieces.map((part) => part.id === 'breeze-scarf'
  ? { ...part, placement: figureSketchTools.bowRibbonSegments(part.placement,
    part.placement.through.slice(1).map((_, i) => i === 0 ? .6 : 0)) } : part) }
const beforeBow = compileFigureSketch(courierSketch).parts
const afterBow = compileFigureSketch(curvedCourier).parts
const scarfBranchIds = ['scarf-return', 'scarf-return-glint']
// 冻结已编译的侧支作为对照，保持初始形状和材质一致，只切换是否跟随母带。
const freezeBranch = (parts) => parts.map((part) => scarfBranchIds.includes(part.id)
  ? beforeBow.find(({ id }) => id === part.id) : part)
assert.deepEqual(freezeBranch(beforeBow), beforeBow)
const curvedScene = compileFigureSketch(curvedCourier)
const movingBranch = drawPixelScene({ ...curvedScene, pitch: 1 }).pixels
const fixedBranch = drawPixelScene({ ...curvedScene, pitch: 1, parts: freezeBranch(curvedScene.parts) }).pixels
let changedBranchCells = 0
for (let i = 0; i < movingBranch.length; i += 4) {
  if (movingBranch[i] !== fixedBranch[i] || movingBranch[i + 1] !== fixedBranch[i + 1]
    || movingBranch[i + 2] !== fixedBranch[i + 2]) changedBranchCells++
}
assert.ok(changedBranchCells > 0)
const affectedByBow = beforeBow.filter((part, i) => JSON.stringify(part) !== JSON.stringify(afterBow[i]))
assert.deepEqual(affectedByBow.map((part) => part.id),
  ['breeze-scarf', 'scarf-border', 'scarf-fringe', 'scarf-return', 'scarf-return-glint'])
assert.strictEqual(courierSketch.pieces.find((part) => part.id === 'scarf-return'),
  curvedCourier.pieces.find((part) => part.id === 'scarf-return'))
const missingParent = { ...courierSketch, pieces: courierSketch.pieces.filter((part) =>
  !['breeze-scarf', 'scarf-border', 'scarf-fringe'].includes(part.id)) }
assert.throws(() => compileFigureSketch(missingParent), /earlier uncut ribbon: breeze-scarf/)
const seamDemo = { ...courierSketch, pieces: courierSketch.pieces.map((part) =>
  ['breeze-scarf', 'scarf-return'].includes(part.id)
    ? { ...part, outline: true, outlineStrength: 1 } : part) }
const joinedSeam = compileFigureSketch(seamDemo)
assert.equal(joinedSeam.parts.find((part) => part.id === 'scarf-return').joinsOutlineWith, 'breeze-scarf')
const separateSeam = { ...joinedSeam, parts: joinedSeam.parts.map(({ joinsOutlineWith, ...part }) => part) }
assert.notDeepEqual(drawPixelScene(joinedSeam).pixels, drawPixelScene(separateSeam).pixels)
assert.notDeepEqual(courier.data, renderFigureSketch(curvedCourier).pixels)
const neutralCourier = { ...courierSketch, paletteShift: undefined }
const comparableParts = (sketch) => compileFigureSketch(sketch).parts.map(({ materialCoordinates, ...part }) => part)
assert.deepEqual(comparableParts(courierSketch), comparableParts(neutralCourier))
assert.notDeepEqual(courier.data, renderFigureSketch(neutralCourier).pixels)
const symmetricCoat = { ...courierSketch, pieces: courierSketch.pieces.map((part) => part.id === 'coat'
  ? { ...part, contrast: 1 } : part) }
assert.notDeepEqual(courier.data, renderFigureSketch(symmetricCoat).pixels)
const withoutCenterTint = { ...courierSketch, pieces: courierSketch.pieces.map((part) => part.id === 'coat'
  ? { ...part, tintField: { ...part.tintField, center: undefined } } : part) }
assert.notDeepEqual(courier.data, renderFigureSketch(withoutCenterTint).pixels)
assert.notDeepEqual(image.data, alternate.data)
assert.notDeepEqual(courier.data, alternate.data)
assert.notDeepEqual(courier.data, image.data)
const withoutCutout = { ...alternateSketch, pieces: alternateSketch.pieces.map((piece) => piece.id === 'sash'
  ? { ...piece, placement: { ...piece.placement, cutout: undefined } } : piece) }
assert.notDeepEqual(alternate.data, renderFigureSketch(withoutCutout).pixels)
const posedParts = compileFigureSketch(alternateSketch).parts
const sharedHeadTilt = compileFigureSketch({ ...alternateSketch, pose: { ...alternateSketch.pose, faceTilt: undefined } }).parts
assert.deepEqual(posedParts.find((part) => part.id === 'hair-cap'), sharedHeadTilt.find((part) => part.id === 'hair-cap'))
assert.notDeepEqual(posedParts.find((part) => part.id === 'right-eye'), sharedHeadTilt.find((part) => part.id === 'right-eye'))
const symmetricParts = compileFigureSketch({ ...alternateSketch, pose: { ...alternateSketch.pose, legs: undefined } }).parts
for (const id of ['left-stocking', 'left-boot', 'left-boot-toe']) {
  assert.deepEqual(posedParts.find((part) => part.id === id), symmetricParts.find((part) => part.id === id))
}
for (const id of ['right-stocking', 'right-boot', 'right-boot-toe']) {
  assert.notDeepEqual(posedParts.find((part) => part.id === id), symmetricParts.find((part) => part.id === id))
}

const bytes = readFileSync('out/pixel-figure/baseline.png')
assert.equal(createHash('sha256').update(bytes).digest('hex'),
  'aeb7d71e64198155092bd304c499f9f6c53d92db51ec405b0f1bf73be2c23996')
const baseline = decodePng(bytes)
assert.equal(image.width, baseline.width)
assert.equal(image.height, baseline.height)
let total = 0
let max = 0
let occlusion = 0
let foreground = 0
let foregroundError = 0
let countAtOrAbove = 0
let colorStudyAtOrAbove = 0
let colorStudyError = 0
let fabricAtOrAbove = 0
let attachedReturnAtOrAbove = 0
const misses = { silhouetteOnly: 0, sharedForeground: 0, sharedBackground: 0 }
const missesByRenderedLayer = new Map()
const highError = new Uint8Array(image.width * image.height)
const materialHoldout = { sum: 0, count: 0, misses: 0 }
const white = (data, i) => data[i] >= 250 && data[i + 1] >= 250 && data[i + 2] >= 250
for (let i = 0; i < baseline.data.length; i += 4) {
  const a = !white(image.data, i)
  const b = !white(baseline.data, i)
  const error = Math.abs(image.data[i] - baseline.data[i]) + Math.abs(image.data[i + 1] - baseline.data[i + 1])
    + Math.abs(image.data[i + 2] - baseline.data[i + 2])
  const colorError = Math.abs(colorStudy.data[i] - baseline.data[i])
    + Math.abs(colorStudy.data[i + 1] - baseline.data[i + 1]) + Math.abs(colorStudy.data[i + 2] - baseline.data[i + 2])
  colorStudyError += colorError
  if (colorError / 765 >= .05) colorStudyAtOrAbove++
  const attachedError = Math.abs(attachedReturn.data[i] - baseline.data[i])
    + Math.abs(attachedReturn.data[i + 1] - baseline.data[i + 1])
    + Math.abs(attachedReturn.data[i + 2] - baseline.data[i + 2])
  if (attachedError / 765 >= .05) attachedReturnAtOrAbove++
  const fabricError = Math.abs(fabric.data[i] - baseline.data[i])
    + Math.abs(fabric.data[i + 1] - baseline.data[i + 1]) + Math.abs(fabric.data[i + 2] - baseline.data[i + 2])
  if (fabricError / 765 >= .05) fabricAtOrAbove++
  const column = (i / 4) % image.width
  const row = Math.floor(i / (4 * image.width))
  if ((Math.floor(column / 24) + Math.floor(row / 24)) % 3 === 0) {
    materialHoldout.sum += error
    materialHoldout.count++
    if (error / 765 >= .05) materialHoldout.misses++
  }
  if (error / 765 >= .25) highError[i / 4] = 1
  total += error
  max = Math.max(max, error)
  if (a || b) {
    foreground++
    foregroundError += error
  }
  if (a && b) occlusion++
  if (error / 765 >= .05) {
    countAtOrAbove++
    const category = a !== b ? 'silhouetteOnly' : a ? 'sharedForeground' : 'sharedBackground'
    misses[category]++
    const cell = Math.floor(row / referenceSketch.pitch) * diagnostic.cells + Math.floor(column / referenceSketch.pitch)
    const owner = trace.contributions[cell]?.at(-1)?.layer ?? trace.owner[cell]
    const layer = diagnostic.parts[owner]?.id ?? 'background'
    const counts = missesByRenderedLayer.get(layer) ?? { silhouetteOnly: 0, sharedForeground: 0, sharedBackground: 0 }
    counts[category]++
    missesByRenderedLayer.set(layer, counts)
  }
}

function largestErrorRegions(mask, width, height) {
  const regions = []
  for (let seed = 0; seed < mask.length; seed++) {
    if (!mask[seed]) continue
    const queue = [seed]
    mask[seed] = 0
    let left = width, right = 0, top = height, bottom = 0
    for (let i = 0; i < queue.length; i++) {
      const pixel = queue[i]
      const x = pixel % width
      const y = Math.floor(pixel / width)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      const neighbors = []
      if (x > 0) neighbors.push(pixel - 1)
      if (x + 1 < width) neighbors.push(pixel + 1)
      if (y > 0) neighbors.push(pixel - width)
      if (y + 1 < height) neighbors.push(pixel + width)
      for (const neighbor of neighbors) {
        if (!mask[neighbor]) continue
        mask[neighbor] = 0
        queue.push(neighbor)
      }
    }
    regions.push({ left, top, right, bottom, pixels: queue.length })
  }
  return regions.sort((a, b) => b.pixels - a.pixels).slice(0, 5)
}

const pixels = baseline.width * baseline.height
function paletteSize(image, pitch) {
  const all = new Set()
  const visible = new Set()
  for (let y = 0; y < image.height; y += pitch) for (let x = 0; x < image.width; x += pitch) {
    const i = (y * image.width + x) * 4
    const key = image.data[i] * 65536 + image.data[i + 1] * 256 + image.data[i + 2]
    all.add(key)
    if (!white(image.data, i)) visible.add(key)
  }
  return { colors: all.size, foreground: visible.size }
}
const colorCounts = {
  baseline: paletteSize(baseline, referenceSketch.pitch),
  reference: paletteSize(image, referenceSketch.pitch),
  colorStudy: paletteSize(colorStudy, referenceSketch.pitch),
  courier: paletteSize(courier, courierSketch.pitch),
  courierColor: paletteSize(courierColor, courierSketch.pitch),
}
assert.ok(colorCounts.colorStudy.foreground >= colorCounts.baseline.foreground)
assert.ok(colorCounts.courierColor.foreground > colorCounts.courier.foreground)
console.log(JSON.stringify({ pixels, referenceAndAlternateMatchSdk: true, courierMatchesSdk: true,
  mean: total / (pixels * 765), visibleMean: foregroundError / (foreground * 765),
  silhouetteIou: occlusion / foreground, worst: max / 765, pixelsAtOrAboveFivePercent: countAtOrAbove,
  misses, attachedReturnAtOrAbove, fabricAtOrAbove, changedBranchCells, courierContactShadowCells: shadowCells.size,
  missesByRenderedLayer: Object.fromEntries(missesByRenderedLayer),
  largestRegionsAtOrAbove25Percent: largestErrorRegions(highError, image.width, image.height),
  materialHoldout: { pixels: materialHoldout.count, mean: materialHoldout.sum / (materialHoldout.count * 765),
    pixelsAtOrAboveFivePercent: materialHoldout.misses },
  colorCounts, colorStudyAtOrAbove, colorStudyMean: colorStudyError / (pixels * 765),
  passed: countAtOrAbove === 0 }, null, 2))
if (countAtOrAbove) process.exitCode = 10
