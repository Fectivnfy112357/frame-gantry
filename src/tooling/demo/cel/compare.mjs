import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
const [reference, ...runs] = process.argv.slice(2)
const bytes = readFileSync(reference)
const target = PNG.sync.read(bytes)
const { width, height } = target
assert.equal(width, 171)
assert.equal(height, 241)
// 区域是诊断窗口，包含底色和互相遮挡的部件。仅离线使用。
const zones = {
  full: [0, 0, width, height],
  head: [50, 13, 111, 73],
  upper: [33, 73, 126, 126],
  skirt: [38, 126, 114, 163],
  legs: [57, 163, 106, 241]
}
function measure(a, b, [x1, y1, x2, y2]) {
  let sum = 0,
    union = 0,
    both = 0,
    foreground = 0,
    changed = 0,
    over5 = 0,
    peak = 0
  for (let y = y1; y < y2; y++)
    for (let x = x1; x < x2; x++) {
      const i = (y * width + x) * 4
      const fg = (img) => Math.min(...img.data.subarray(i, i + 3)) < 240
      const u = fg(a),
        v = fg(b)
      const diff = [0, 1, 2].map((k) => Math.abs(a.data[i + k] - b.data[i + k]))
      const delta = diff.reduce((s, v) => s + v, 0) / 3
      sum += delta
      peak = Math.max(peak, ...diff)
      if (delta > 0) changed++
      if (delta >= 255 * 0.05) over5++
      if (u || v) {
        union++
        foreground += delta
      }
      if (u && v) both++
    }
  const n = (x2 - x1) * (y2 - y1)
  const round = (v) => +v.toFixed(4)
  return {
    n,
    changed,
    over5,
    peak,
    mae: round(sum / n),
    union,
    foregroundMAE: round(foreground / union),
    iou: round(both / union)
  }
}
for (const run of runs) {
  const base = 'out/cel/' + run
  const src = PNG.sync.read(readFileSync(base + '/chrome.png'))
  const k = src.width / width
  assert.ok(Number.isInteger(k) && k === src.height / height)
  const small = new PNG({ width, height })
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0
        for (let v = 0; v < k; v++)
          for (let u = 0; u < k; u++) sum += src.data[((y * k + v) * src.width + x * k + u) * 4 + c]
        small.data[(y * width + x) * 4 + c] = Math.round(sum / (k * k))
      }
  const metrics = Object.fromEntries(Object.entries(zones).map(([name, rect]) => [name, measure(target, small, rect)]))
  console.log(run)
  console.table(metrics)
  const report = {
    referenceSHA256: createHash('sha256').update(bytes).digest('hex'),
    downsample: k,
    zones,
    foreground: 'min(R,G,B)<240',
    metrics
  }
  writeFileSync(base + '/metrics.json', JSON.stringify(report, null, 2))
  writeFileSync(base + '/native.png', PNG.sync.write(small))
}
