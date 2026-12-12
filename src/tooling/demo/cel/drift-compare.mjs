import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
const [reference, ...runs] = process.argv.slice(2)
const read = (p) => PNG.sync.read(readFileSync(p))
const ref = read(reference)
assert.ok(ref.width === 392 && ref.height === 234)
const windows = {
  all: [0, 0, 392, 234],
  leftWater: [0, 0, 120, 234],
  subject: [150, 15, 392, 231],
  head: [282, 25, 341, 76],
  bodice: [261, 69, 316, 108],
  apron: [193, 98, 282, 176],
  hem: [151, 150, 289, 225],
  hairLeft: [178, 40, 268, 94],
  hairRight: [327, 71, 388, 145],
  hand: [300, 133, 334, 178],
  tail: [332, 145, 392, 207]
}
// 分区矩形包含遮挡与底色，不作为角色区域的分割掩码。只比较同尺寸实测图。
function measure(im, [x0, y0, x1, y1]) {
  let error = 0,
    count = 0,
    over = 0,
    peak = 0
  const bias = [0, 0, 0]
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * ref.width + x) * 4
      let d = 0
      for (let c = 0; c < 3; c++) {
        const v = im.data[i + c] - ref.data[i + c]
        bias[c] += v
        d += Math.abs(v) / 3
      }
      peak = Math.max(d, peak)
      error += d
      count++
      if (d >= 12.75) over++
    }
  return {
    mae: +(error / count).toFixed(3),
    count,
    over,
    peak: +peak.toFixed(1),
    bias: bias.map((n) => +(n / count).toFixed(1))
  }
}
for (const name of runs) {
  const path = 'out/cel/' + name + '/'
  const file = existsSync(path + 'chrome.png') ? 'chrome.png' : 'node.png'
  const im = read(path + file)
  assert.equal(im.width, ref.width)
  assert.equal(im.height, ref.height)
  const scores = Object.fromEntries(Object.entries(windows).map(([k, box]) => [k, measure(im, box)]))
  const board = new PNG({ width: ref.width * 2 + 8, height: ref.height })
  board.data.fill(255)
  PNG.bitblt(ref, board, 0, 0, ref.width, ref.height, 0, 0)
  PNG.bitblt(im, board, 0, 0, ref.width, ref.height, ref.width + 8, 0)
  writeFileSync(path + 'pair.png', PNG.sync.write(board))
  writeFileSync(path + 'errors.json', JSON.stringify({ file, windows, scores }, null, 2))
  console.log(name, ...Object.values(scores).map((s) => s.mae))
}
