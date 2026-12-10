/**
 * 外部色场 → 成品画面（方块版 / 圆点版），并与点阵反渲染的参照逐像素对照。
 *
 * 输入（运行时读取，不进仓库、不写死）：--cells <icon-preview-cells.json>
 * 用法：
 *   node --experimental-strip-types src/tooling/demo/dot-field.mjs \
 *     <cells.json> <outDir> <refDir>
 *
 * 这一步只证明：**给定每格颜色场，引擎能输出与参照一致的成品画面**；
 * 不证明引擎能自己从作者声明画出这种水平（那是另一条链路，见 dot-chibi.mjs）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { presentCellField } from '../../../packages/engine/raster/src/cells.ts'
import { encodePng } from '../../../packages/engine/authoring/src/rasterize/png.ts'

const [cellsPath, outArg, refArg] = process.argv.slice(2)
if (!cellsPath || !outArg || !refArg) {
  console.error('usage: dot-field.mjs <cells.json> <outDir> <refDir>')
  process.exit(2)
}
const OUT = outArg
const REF = refArg
mkdirSync(OUT, { recursive: true })

const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const doc = JSON.parse(readFileSync(cellsPath, 'utf8'))
const cols = doc.meta.grid.cols
const rows = doc.meta.grid.rows
const cellPx = doc.meta.cell_px
const bg = hex2rgb(doc.meta.bg)
console.log('[input]', cellsPath.split('/').slice(-1)[0], cols + 'x' + rows, 'cell=' + cellPx, 'bg=' + doc.meta.bg, 'cells=' + doc.cells.length * doc.cells[0].length)

// 色场：on=1 → 该格颜色；on=0 → alpha 0（由 background 填）
const field = new Uint8ClampedArray(cols * rows * 4)
for (const row of doc.cells) {
  for (const c of row) {
    if (!c.on) continue
    const i = (c.row * cols + c.col) * 4
    field[i] = c.rgb[0]
    field[i + 1] = c.rgb[1]
    field[i + 2] = c.rgb[2]
    field[i + 3] = 255
  }
}

// 呈现两次（只计量呈现这一步，不含 JSON 解析与 PNG 编码）
const t0 = process.hrtime.bigint()
const sq = presentCellField({ cols, rows, data: field }, { scale: cellPx, mode: 'square', gap: 1, background: bg })
const t1 = process.hrtime.bigint()
const dt = presentCellField({ cols, rows, data: field }, { scale: cellPx, mode: 'dot', radius: doc.meta.dot_ratio / 2, samples: 8, background: bg })
const t2 = process.hrtime.bigint()
const msSq = Number(t1 - t0) / 1e6
const msDot = Number(t2 - t1) / 1e6

const files = { square: join(OUT, 'field-squares.png'), dot: join(OUT, 'field-dots.png') }
writeFileSync(files.square, encodePng({ width: sq.width, height: sq.height, data: sq.data }))
writeFileSync(files.dot, encodePng({ width: dt.width, height: dt.height, data: dt.data }))
console.log('[present] square', msSq.toFixed(1) + 'ms', 'dot', msDot.toFixed(1) + 'ms', '（两次呈现合计 ' + (msSq + msDot).toFixed(1) + 'ms）')

// ---------- 逐像素对照 ----------
const load = (p) => PNG.sync.read(readFileSync(p))
const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

function diffPixels(engine, refPath) {
  const ref = load(refPath)
  const w = Math.min(engine.width, ref.width)
  const h = Math.min(engine.height, ref.height)
  let n = 0
  let maxDelta = 0
  const deltas = new Map()
  const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]] }
  let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = px(engine, x, y)
      const b = px(ref, x, y)
      const d = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
      if (d === 0) continue
      n++
      if (d > maxDelta) maxDelta = d
      deltas.set(d, (deltas.get(d) || 0) + 1)
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  const total = w * h
  const top = [...deltas.entries()].sort((p, q) => q[1] - p[1]).slice(0, 5).map(([d, k]) => 'Δ' + d + '×' + k).join(' ')
  console.log('  diff=' + n + '/' + total + ' (' + ((100 * n) / total).toFixed(3) + '%) maxΔ=' + maxDelta + ' bbox=[' + minX + ',' + minY + '..' + maxX + ',' + maxY + '] 主要差值: ' + top)
  return { n, total, maxDelta, deltas }
}

// ---------- 分步定位 ----------
function cellColorCheck(engine, refPath) {
  const ref = load(refPath)
  let bad = 0
  let maxd = 0
  const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]] }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = doc.cells[r][c]
      if (!cell.on) continue
      const x = c * cellPx + (cellPx >> 1)
      const y = r * cellPx + (cellPx >> 1)
      const a = px(engine, x, y)
      const b = px(ref, x, y)
      const d = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
      if (d > 0) { bad++; if (d > maxd) maxd = d }
    }
  }
  console.log('  格色（每格中心）：不符 ' + bad + ' 格，maxΔ=' + maxd)
}

function geometryCheck(engine, refPath, label) {
  const ref = load(refPath)
  const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]] }
  const isBg = (p) => same(p, bg)
  const widths = (img) => {
    const acc = []
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!doc.cells[r][c].on) continue
        const y = r * cellPx + (cellPx >> 1)
        let w = 0
        for (let x = c * cellPx; x < (c + 1) * cellPx; x++) if (!isBg(px(img, x, y))) w++
        acc.push(w)
      }
    }
    acc.sort((a, b) => a - b)
    return { p50: acc[(acc.length * 0.5) | 0], p05: acc[(acc.length * 0.05) | 0], p95: acc[(acc.length * 0.95) | 0] }
  }
  const a = widths(engine)
  const b = widths(ref)
  console.log('  ' + label + ' 横向占宽（格心行，p5/p50/p95）：引擎 ' + a.p05 + '/' + a.p50 + '/' + a.p95 + '  参照 ' + b.p05 + '/' + b.p50 + '/' + b.p95)
}

function aaCheck(engine, refPath, label) {
  const ref = load(refPath)
  const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]] }
  const palette = new Set()
  for (const row of doc.cells) for (const c of row) if (c.on) palette.add(c.rgb.join(','))
  const count = (img) => {
    let n = 0
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const p = px(img, x, y)
      if (same(p, bg)) continue
      if (palette.has(p.join(','))) continue
      n++
    }
    return n
  }
  console.log('  ' + label + ' 混合像素（既非底色也非格色）：引擎 ' + count(engine) + '  参照 ' + count(ref))
}


// 只比每格「内部 8x8」：排除格边界 ±2px，用来证明差异是否只在边上
function innerDiff(engine, refPath, label) {
  const ref = load(refPath)
  const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]] }
  let n = 0, total = 0, maxDelta = 0
  for (let y = 0; y < engine.height; y++) {
    for (let x = 0; x < engine.width; x++) {
      const ix = x % cellPx, iy = y % cellPx
      if (ix < 2 || ix > cellPx - 3 || iy < 2 || iy > cellPx - 3) continue
      total++
      const a = px(engine, x, y), b = px(ref, x, y)
      const d = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
      if (d) { n++; if (d > maxDelta) maxDelta = d }
    }
  }
  console.log('  ' + label + ' 去掉格边界 ±2px 后：diff=' + n + '/' + total + ' (' + ((100 * n) / total).toFixed(4) + '%) maxΔ=' + maxDelta)
}

console.log('[compare] 方块版 vs icon-preview-squares.png')
diffPixels(sq, join(REF, 'icon-preview-squares.png'))
cellColorCheck(sq, join(REF, 'icon-preview-squares.png'))
geometryCheck(sq, join(REF, 'icon-preview-squares.png'), '方块')
aaCheck(sq, join(REF, 'icon-preview-squares.png'), '方块')
innerDiff(sq, join(REF, 'icon-preview-squares.png'), '方块')
console.log('[compare] 圆点版 vs icon-preview-dots.png')
diffPixels(dt, join(REF, 'icon-preview-dots.png'))
cellColorCheck(dt, join(REF, 'icon-preview-dots.png'))
geometryCheck(dt, join(REF, 'icon-preview-dots.png'), '圆点')
aaCheck(dt, join(REF, 'icon-preview-dots.png'), '圆点')
innerDiff(dt, join(REF, 'icon-preview-dots.png'), '圆点')
console.log('[out]', files.square, files.dot)

