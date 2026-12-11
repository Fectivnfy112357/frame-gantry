import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { decodePng } from '../../../../packages/engine/raster/src/png.ts'
import type { RasterImage } from '../../../../packages/engine/raster/src/image.ts'

export function loadReference(path: string): RasterImage {
  const bytes = readFileSync(path)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    '34f32b80bf02acc3254c7f1f4e2431d8715e1ede9bf51e35fcf6458b7364f543', 'Original reference image required')
  return decodePng(bytes)
}

const visible = (data: Uint8ClampedArray, i: number): boolean =>
  Math.abs(data[i] - 11) > 5 || Math.abs(data[i + 1] - 15) > 5 || Math.abs(data[i + 2] - 20) > 5

export function compareCoordinates(actual: RasterImage, reference: RasterImage, split?: 'search' | 'held-out') {
  assert.equal(actual.width, reference.width)
  assert.equal(actual.height, reference.height)
  assert.equal(actual.data.length, reference.data.length)
  const a = actual.data
  const b = reference.data
  let coordinates = 0
  let overlap = 0
  let union = 0
  let pixelsAboveThreshold = 0
  let pixelsAtOrAboveFivePercent = 0
  let worstPixelError = 0
  let worstPixelIndex = -1
  let pixelsAtOrAboveFortyPercent = 0
  let totalError = 0
  let visibleError = 0
  for (let i = 0; i < a.length; i += 4) {
    if (split) {
      const pixel = i / 4
      const parity = (pixel % actual.width + Math.floor(pixel / actual.width)) % 2
      if (parity !== (split === 'search' ? 0 : 1)) continue
    }
    coordinates++
    const error = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
    const seenA = visible(a, i)
    const seenB = visible(b, i)
    totalError += error
    if (error > worstPixelError) {
      worstPixelError = error
      worstPixelIndex = i / 4
    }
    if (error > 3 * 255 * .10) pixelsAboveThreshold++
    if (error >= 3 * 255 * .05) pixelsAtOrAboveFivePercent++
    if (error >= 3 * 255 * .40) pixelsAtOrAboveFortyPercent++
    if (seenA && seenB) overlap++
    if (seenA || seenB) {
      union++
      visibleError += error
    }
  }
  return {
    comparedCoordinates: coordinates,
    normalizedError: totalError / (coordinates * 3 * 255),
    visibleNormalizedError: union ? visibleError / (union * 3 * 255) : 0,
    pixelsAboveThreshold,
    pixelsAtOrAboveFivePercent,
    pixelsAtOrAboveFortyPercent,
    worstPixelNormalizedError: worstPixelError / (3 * 255),
    worstCoordinate: worstPixelIndex < 0 ? null
      : { x: worstPixelIndex % actual.width, y: Math.floor(worstPixelIndex / actual.width) },
    silhouette: { overlap, union, iou: union ? overlap / union : 1 }
  }
}
