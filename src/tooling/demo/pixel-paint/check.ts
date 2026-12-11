import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { decodePng } from '../../../../packages/engine/raster/src/png.ts'
import { paintPixels } from './paint.ts'
import { portrait } from './portrait.ts'

const variants = ['blue', 'violet', 'shifted']
const scale = 8
const frames = variants.map((variant) => {
  const dir = 'out/pixel-paint-spike/' + variant + '/frames'
  const files = readdirSync(dir).filter((file) => file.endsWith('.png'))
  assert.equal(files.length, 1)
  const shot = decodePng(readFileSync(dir + '/' + files[0]))
  const expected = paintPixels(portrait(variant))
  assert.equal(shot.width, expected.width * scale)
  assert.equal(shot.height, expected.height * scale)
  const colors = new Set<string>()
  for (let y = 0; y < shot.height; y++) {
    for (let x = 0; x < shot.width; x++) {
      const src = (Math.floor(y / scale) * expected.width + Math.floor(x / scale)) * 4
      const dst = (y * shot.width + x) * 4
      for (let c = 0; c < 4; c++) assert.equal(shot.data[dst + c], expected.pixels[src + c])
      if (x % scale === 0 && y % scale === 0) colors.add(shot.data.slice(dst, dst + 3).join(','))
    }
  }
  return { variant, shot, colors: colors.size }
})

function checkEdit(from: number, to: number, allowed: number[]) {
  const first = portrait(variants[from])
  const second = portrait(variants[to])
  assert.equal(first.layers.length, second.layers.length)
  assert.deepEqual(first.layers.flatMap((layer, i) =>
    JSON.stringify(layer) === JSON.stringify(second.layers[i]) ? [] : [i]), allowed)

  // 用标记色重绘相同轮廓，保留轮廓线和遮挡，得到允许变化的可见区域。
  const mask = paintPixels({
    ...first,
    background: '#000000',
    layers: first.layers.map((layer, i) => ({
      path: layer.path,
      color: allowed.includes(i) ? '#ffffff' : '#000000',
      ...(layer.outline ? { outline: '#000000' } : {})
    }))
  })
  const a = frames[from].shot
  const b = frames[to].shot
  let changedCells = 0
  let outOfMask = 0
  for (let y = 0; y < first.height; y++) {
    for (let x = 0; x < first.width; x++) {
      const i = ((y * scale) * a.width + x * scale) * 4
      if (a.data.slice(i, i + 4).every((value, c) => b.data[i + c] === value)) continue
      changedCells++
      if (mask.pixels[(y * first.width + x) * 4] !== 255) outOfMask++
    }
  }
  assert.ok(changedCells > 0)
  assert.equal(outOfMask, 0)
  return { from: variants[from], to: variants[to], changedCells, outOfMask }
}

console.log(JSON.stringify({
  frames: frames.map(({ variant, colors }) => ({ variant, colors })),
  edits: [checkEdit(0, 1, [2, 3, 4, 14]), checkEdit(1, 2, [14])]
}, null, 2))
