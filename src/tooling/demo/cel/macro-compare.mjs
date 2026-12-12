// 仅离线诊断。保留原尺寸和网点相位，矩形窗口包含背景和重叠的图层。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
const out = 'out/cel/macro/'
const read = (file) => PNG.sync.read(readFileSync(file))
const ref = read(process.argv[2]),
  eye = read(out + 'eye.png')
const { width, height } = eye
assert.deepEqual([ref.width, ref.height], [width, height])
const pair = new PNG({ width, height: 2 * height })
for (const [i, source] of [ref, eye].entries()) PNG.bitblt(source, pair, 0, 0, width, height, 0, i * height)
writeFileSync(out + 'pair.png', PNG.sync.write(pair))
const areas = {
  frame: [0, 0, width, height],
  iris: [622, 225, 1088, 682],
  upperLid: [369, 128, 1364, 358],
  fringe: [1340, 0, width, height],
  reticle: [727, 313, 987, 573]
}
const results = {}
for (const [name, rect] of Object.entries(areas)) {
  const [left, top, right, bottom] = rect
  let sum = 0
  for (let y = top; y < bottom; y++)
    for (let x = left; x < right; x++) {
      const k = (y * width + x) * 4
      for (let i = k; i < k + 3; i++) sum += Math.abs(ref.data[i] - eye.data[i])
    }
  results[name] = { rect, rgbMAE: +(sum / (3 * (right - left) * (bottom - top))).toFixed(3) }
}
console.table(results)
writeFileSync(out + 'metrics.json', JSON.stringify(results, null, 2) + '\n')
