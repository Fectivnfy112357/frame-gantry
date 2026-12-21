import { PNG } from 'pngjs'
import { readFileSync } from 'node:fs'

export type PixelBox = { x: number; y: number; w: number; h: number }
export function checkMarkerMovement(
  before: string,
  after: string,
  marker: readonly [number, number, number],
  delta: number,
  rect: PixelBox | undefined,
  protectedBoxes: readonly PixelBox[]
) {
  const a = PNG.sync.read(readFileSync(before)),
    b = PNG.sync.read(readFileSync(after))
  const { width, height } = a
  if (
    width !== b.width ||
    height !== b.height ||
    !Number.isSafeInteger(delta) ||
    !delta ||
    !protectedBoxes.length ||
    marker.length !== 3 ||
    marker.some((v) => !Number.isInteger(v) || v < 0 || v > 255)
  )
    throw Error('invalid marker, displacement or protected regions')
  const region = rect ?? { x: 0, y: 0, w: width, h: height }
  for (const { x, y, w, h } of [region, ...protectedBoxes]) {
    if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height)
      throw Error('region outside original')
  }
  const inside = (box: PixelBox, x: number, y: number) =>
    x >= box.x && y >= box.y && x < box.x + box.w && y < box.y + box.h
  const marked = (pixels: Buffer, i: number) => marker.every((c, k) => pixels[i + k] === c)
  let oldCount = 0,
    newCount = 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const local = inside(region, x, y)
      if (!local || protectedBoxes.some((box) => inside(box, x, y))) {
        if (a.data.readUInt32LE(i) !== b.data.readUInt32LE(i)) throw Error('changed protected pixel ' + x + ',' + y)
      }
      if (local && marked(b.data, i)) newCount++
      if (local && marked(a.data, i)) {
        oldCount++
        if (!inside(region, x, y + delta) || !marked(b.data, i + delta * width * 4))
          throw Error('marker missing at ' + x + ',' + (y + delta))
      }
    }
  if (!oldCount || oldCount !== newCount) throw Error('missing marker or changed silhouette')
  return { width, height, oldCount, newCount, delta }
}
