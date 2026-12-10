/**
 * 复刻主指标（统一口径）：**成品图 768×768 上按格中心取样**（x*12+6, y*12+6），
 * 与答案逐格比对。脚本名与口径写进报告，保证每轮可比。
 */
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { drawFrame } from '../../../packages/sdk/api/src/authoring.ts'
import { encodePng } from '../../../packages/engine/authoring/src/rasterize/png.ts'
process.env.NO_RUN = '1'
const { shape, palette, S } = await import('./dot-chibi.mjs')

const cellsPath = process.argv[2]
const which = process.argv[3] ?? 'dot'
const doc = JSON.parse(readFileSync(cellsPath, 'utf8'))
const CELLPX = 12
const spec = { id: 's', canvas: { width: S, height: S }, cell: S / 64, shape, palette, background: doc.meta.bg, durationFrames: 1, upscale: CELLPX, present: which === 'square' ? { mode: 'square', gap: 1, gradient: { normal: [0, -1] } } : { mode: 'dot', radius: 0.4, samples: 8 } }
const img = drawFrame(spec, 0).image
const px = (x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]] }
const bg = doc.meta.bg.match(/../g).map((h) => parseInt(h, 16))
const isBg = (p) => p[0] === bg[0] && p[1] === bg[1] && p[2] === bg[2]

let both = 0, onlyE = 0, onlyA = 0, exact = 0, near = 0, sum = 0, maxd = 0
for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
  const p = px(c * CELLPX + (CELLPX >> 1), r * CELLPX + (CELLPX >> 1))
  const cell = doc.cells[r][c]
  const e = !isBg(p)
  if (e && cell.on) {
    both++
    const d = Math.max(...[0, 1, 2].map((k) => Math.abs(p[k] - cell.rgb[k])))
    if (d === 0) exact++
    if (d <= 8) near++
    sum += d
    if (d > maxd) maxd = d
  } else if (e && !cell.on) onlyE++
  else if (!e && cell.on) onlyA++
}
const iou = both / (both + onlyE + onlyA)
console.log('[score:' + which + ' 格中心 12px 采样] IoU=' + iou.toFixed(4) + ' 完全相同=' + exact + ' 容差<=8=' + near + '/' + both + ' 平均Δ=' + (both ? (sum / both).toFixed(1) : '-') + ' 最大Δ=' + maxd + ' （只引擎 ' + onlyE + ' 只答案 ' + onlyA + '）')

