/**
 * 产物 vs 原图：按 10px 网格量墨量场，逐区域给相关系数与 RMSE。
 *
 * 跑法：
 *   node --experimental-strip-types src/tooling/demo/compare-ref.mjs \
 *        /tmp/refanalysis/ref-rgb.raw out/demo/tidal-b4/frame-00000.png
 * 原图是 JPEG 解的裸 RGB（解码不属于引擎，见 README）。
 *
 * 墨量定义（与原图实测口径一致）：
 *   左区（x 在斜切左侧）= 暗点，亮度 < 0.25
 *   右区                 = 亮点，亮度 > 0.55
 */
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

const [refPath, minePath] = process.argv.slice(2)
const W = 1191
const H = 606
const P = 10
const slope = -0.267
const len = Math.hypot(slope, 1)
const nx = 1 / len
const ny = -slope / len
const x0 = 730
const inRight = (x, y) => nx * (x - x0) + ny * y >= 0

function decodePng(path) {
  const buf = readFileSync(path)
  let off = 8
  let w = 0
  let h = 0
  const idat = []
  while (off < buf.length) {
    const l = buf.readUInt32BE(off)
    const t = buf.toString('ascii', off + 4, off + 8)
    if (t === 'IHDR') { w = buf.readUInt32BE(off + 8); h = buf.readUInt32BE(off + 12) }
    if (t === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + l))
    off += 12 + l
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = w * 4 + 1
  return { w, h, px: (x, y) => { const b = y * stride + 1 + x * 4; return [raw[b], raw[b + 1], raw[b + 2]] } }
}

const refRaw = readFileSync(refPath)
const refPx = (x, y) => { const i = (y * W + x) * 3; return [refRaw[i], refRaw[i + 1], refRaw[i + 2]] }
const mine = decodePng(minePath)

const lum = (c) => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255

function inkField(getPx, width, height) {
  const cols = Math.floor(width / P)
  const rows = Math.floor(height / P)
  const f = new Float32Array(cols * rows)
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const right = inRight(cx * P + P / 2, cy * P + P / 2)
      let hit = 0
      for (let y = cy * P; y < cy * P + P; y++) {
        for (let x = cx * P; x < cx * P + P; x++) {
          const l = lum(getPx(x, y))
          hit += right ? (l > 0.55 ? 1 : 0) : (l < 0.25 ? 1 : 0)
        }
      }
      f[cy * cols + cx] = hit / (P * P)
    }
  }
  return { f, cols, rows }
}

const A = inkField(refPx, W, H)
const B = inkField(mine.px, mine.w, mine.h)

function pearson(a, b, idx) {
  const n = idx.length
  let sa = 0, sb = 0
  for (const i of idx) { sa += a[i]; sb += b[i] }
  const ma = sa / n, mb = sb / n
  let num = 0, da = 0, db = 0, se = 0
  for (const i of idx) {
    const x = a[i] - ma, y = b[i] - mb
    num += x * y; da += x * x; db += y * y; se += (a[i] - b[i]) * (a[i] - b[i])
  }
  const r = da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0
  return { r, rmse: Math.sqrt(se / n), meanA: ma, meanB: mb }
}

function region(name, xa, xb, ya, yb, verdict) {
  const idx = []
  for (let cy = Math.floor(ya / P); cy < Math.floor(yb / P); cy++) {
    for (let cx = Math.floor(xa / P); cx < Math.floor(xb / P); cx++) {
      if (cy < 0 || cx < 0 || cy >= A.rows || cx >= A.cols) continue
      idx.push(cy * A.cols + cx)
    }
  }
  if (idx.length === 0) return { name, r: 0, rmse: 0, n: 0 }
  const m = pearson(A.f, B.f, idx)
  // 轮廓 IoU：ink>0.12 视为"有形体"；主体不同时它比逐格相关更能说明"位置与体量对不对"
  let inter = 0, uni = 0
  for (const i of idx) {
    const a = A.f[i] > 0.12, b = B.f[i] > 0.12
    if (a && b) inter++
    if (a || b) uni++
  }
  m.iou = uni > 0 ? inter / uni : 0
  // 眼部可读性：区域内墨量的标准差（越大说明明暗层次越多）
  let s = 0, s2 = 0
  for (const i of idx) { s += B.f[i]; s2 += B.f[i] * B.f[i] }
  const mean = s / idx.length
  const sd = Math.sqrt(Math.max(0, s2 / idx.length - mean * mean))
  return { name, r: m.r, rmse: m.rmse, iou: m.iou, n: idx.length, meanA: m.meanA, meanB: m.meanB, sdB: sd, verdict }
}

const rows = [
  region('左人物整体', 120, 500, 60, 590, 'r>=0.55'),
  region('左脸+五官', 190, 420, 120, 420, 'r>=0.55'),
  region('左眼区', 205, 395, 235, 305, 'sd>=0.12'),
  region('左发', 130, 480, 60, 200, 'r>=0.45'),
  region('右人物整体', 720, 1160, 40, 600, 'r>=0.6'),
  region('右脸+五官', 760, 1060, 100, 430, 'r>=0.6'),
  region('右眼区', 800, 920, 240, 320, 'sd>=0.12'),
  region('右发', 760, 1080, 60, 260, 'r>=0.5'),
  region('左背景', 30, 160, 60, 560, 'r>=0.3'),
  region('全幅', 0, 1190, 0, 600, 'r>=0.6')
]
console.log('区域        |  格数 | 原图墨量 | 产物墨量 |    r   |  IoU  |  RMSE  | 产物σ | 判定')
for (const r of rows) {
  const m2 = /^([rs][d]?)([><]=)([0-9.]+)$/.exec(r.verdict)
  const thr = m2 ? Number(m2[3]) : 0
  const val = m2 && m2[1].startsWith('r') ? r.r : (r.sdB ?? 0)
  const ok = m2 ? (m2[2] === '>=' ? val >= thr : val <= thr) : false
  console.log(
    r.name.padEnd(12) +
    '| ' + String(r.n).padStart(5) +
    ' | ' + (r.meanA ?? 0).toFixed(3) +
    '    | ' + (r.meanB ?? 0).toFixed(3) +
    '    | ' + r.r.toFixed(3) +
    ' | ' + (r.iou ?? 0).toFixed(3) +
    ' | ' + r.rmse.toFixed(3) +
    ' | ' + (r.sdB ?? 0).toFixed(3) +
    ' | ' + (ok ? 'PASS' : 'FAIL') + ' ' + r.verdict
  )
}
