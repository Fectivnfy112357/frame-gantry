import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createImage, upscaleNearest } from '../../../../packages/engine/raster/src/image.ts'
import { decodePng, encodePng } from '../../../../packages/engine/raster/src/png.ts'
import { sampleGrid } from '../../../../packages/engine/raster/src/sample.ts'

const bytes = readFileSync(process.argv[2])
const original = decodePng(bytes)
const grid = { cell: 12, anchor: [0, 0] as [number, number] }
const sampled = sampleGrid(original, { x: 0, y: 0, w: original.width, h: original.height }, grid, 'area')
const gridImage = createImage(sampled.cols, sampled.rows)
for (let i = 0; i < gridImage.data.length; i += 4) {
  const alpha = sampled.color[i + 3] / 255
  for (let c = 0; c < 3; c++) gridImage.data[i + c] = sampled.color[i + c] * alpha + 255 * (1 - alpha)
  gridImage.data[i + 3] = 255
}
const png = encodePng(upscaleNearest(gridImage, 6))
const digest = (input: Uint8Array) => createHash('sha256').update(input).digest('hex')
mkdirSync('out/pixel-figure', { recursive: true })
writeFileSync('out/pixel-figure/baseline.png', png)
writeFileSync('out/pixel-figure/baseline.json', JSON.stringify({
  sourceSha256: digest(bytes), baselineSha256: digest(png),
  cell: grid.cell, filter: 'area', upscale: 6, columns: sampled.cols, rows: sampled.rows
}, null, 2))
