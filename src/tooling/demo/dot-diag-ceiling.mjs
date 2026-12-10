/**
 * 只诊断、不改任何东西。四个问题的数全在这里算。
 * 用法：node --experimental-strip-types src/tooling/demo/dot-diag-ceiling.mjs <cells.json>
 * 产物：out/demo/diag/ceiling.json（中间数据），控制台打印全部结论数。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { drawFrame } from '../../../packages/sdk/api/src/authoring.ts'
import { coverageOf, createCellCanvas } from '../../../packages/engine/authoring/src/rasterize/gridfill.ts'
process.env.NO_RUN = '1'
const { shape, palette, S } = await import('./dot-chibi.mjs')

const CELL = S / 64
const doc = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const ans = doc.cells
const bg = [parseInt(doc.meta.bg.slice(1, 3), 16), parseInt(doc.meta.bg.slice(3, 5), 16), parseInt(doc.meta.bg.slice(5, 7), 16)]

const om = new Int32Array(64 * 64).fill(-1)
const res = drawFrame({ id: 'd', canvas: { width: S, height: S }, cell: CELL, shape, palette, background: doc.meta.bg, durationFrames: 1, upscale: 1 }, 0, { ownerMap: om })
const eng = res.image
const ids = res.ownerIds ?? []
const eRGB = (i) => [eng.data[i * 4], eng.data[i * 4 + 1], eng.data[i * 4 + 2]]
const aRGB = (r, c) => ans[r][c].rgb
const dmax = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
const isBgByColor = (p) => Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]) < 10
const partOf = (id) => (id ?? '').split('.')[0] === 'hair' ? 'hair' : (id ?? '').replace(/\.(band\d+|front|outline|inset)$/, '')

// ---------- 问题①：答案颜色能否由「位置的光滑函数」表达 ----------
const regions = new Map()
for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
  const i = r * 64 + c
  if (om[i] < 0 || !ans[r][c].on) continue
  const key = partOf(ids[om[i]])
  if (!regions.has(key)) regions.set(key, [])
  regions.get(key).push([c, r, aRGB(r, c)])
}
const solveLS = (rows, basis) => {
  // 正规方程：basis 是 [x,y] → 基函数数组
  const n = basis[0](0, 0).length
  const A = Array.from({ length: n }, () => new Array(n).fill(0))
  const B = Array.from({ length: n }, () => [0, 0, 0])
  for (const [x, y, rgb] of rows) {
    const f = basis.map((fn) => fn(x, y))
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) A[i][j] += f[i] * f[j]
      for (let k = 0; k < 3; k++) B[i][k] += f[i] * rgb[k]
    }
  }
  // 高斯消元
  const M = A.map((row, i) => [...row, ...B[i]])
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r2 = col + 1; r2 < n; r2++) if (Math.abs(M[r2][col]) > Math.abs(M[piv][col])) piv = r2
    ;[M[col], M[piv]] = [M[piv], M[col]]
    const d = M[col][col] || 1e-9
    for (let j = col; j < n + 3; j++) M[col][j] /= d
    for (let r2 = 0; r2 < n; r2++) {
      if (r2 === col) continue
      const f = M[r2][col]
      if (!f) continue
      for (let j = col; j < n + 3; j++) M[r2][j] -= f * M[col][j]
    }
  }
  return M.map((row) => [row[n], row[n + 1], row[n + 2]])
}
const evalFit = (rows, basis) => {
  const w = solveLS(rows, basis)
  let sum = 0, near = 0, worst = 0
  const resid = []
  for (const [x, y, rgb] of rows) {
    const f = basis.map((fn) => fn(x, y))
    const pred = [0, 1, 2].map((k) => Math.round(w.reduce((s, wk, i) => s + wk[k] * f[i], 0)))
    const d = dmax(pred, rgb)
    sum += d
    if (d <= 8) near++
    if (d > worst) worst = d
    resid.push(d)
  }
  resid.sort((a, b) => a - b)
  return { mean: sum / rows.length, near, n: rows.length, p50: resid[(resid.length * 0.5) | 0], p95: resid[(resid.length * 0.95) | 0], worst }
}
const nx = (x) => (x - 32) / 32
const ny = (y) => (y - 32) / 32
const basisPlane = [(x, y) => [1, nx(x), ny(y)]]
const basisQuad = [(x, y) => [1, nx(x), ny(y), nx(x) * nx(x), ny(y) * ny(y), nx(x) * ny(y)]]
const bandsFit = (rows, K, axis) => {
  // 沿单轴分成 K 段，每段取该段答案颜色的均值
  const vals = rows.map((q) => (axis === 'x' ? q[0] : Math.hypot(q[0] - 32, q[1] - 32)))
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const sums = Array.from({ length: K }, () => [0, 0, 0, 0])
  rows.forEach((q, idx) => {
    const t = hi > lo ? (vals[idx] - lo) / (hi - lo) : 0
    const k = Math.min(K - 1, Math.floor(t * K))
    sums[k][0] += q[2][0]; sums[k][1] += q[2][1]; sums[k][2] += q[2][2]; sums[k][3]++
  })
  const means = sums.map((s) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : [0, 0, 0]))
  let sum = 0, near = 0
  rows.forEach((q, idx) => {
    const t = hi > lo ? (vals[idx] - lo) / (hi - lo) : 0
    const k = Math.min(K - 1, Math.floor(t * K))
    const d = dmax(means[k].map(Math.round), q[2])
    sum += d
    if (d <= 8) near++
  })
  return { mean: sum / rows.length, near, n: rows.length }
}
const topKFit = (rows, K) => {
  const cnt = new Map()
  for (const q of rows) { const k = q[2].join(','); cnt.set(k, (cnt.get(k) || 0) + 1) }
  const pal = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, K).map(([k]) => k.split(',').map(Number))
  let sum = 0, near = 0
  for (const q of rows) {
    let best = Infinity
    for (const p of pal) best = Math.min(best, dmax(p, q[2]))
    sum += best
    if (best <= 8) near++
  }
  return { mean: sum / rows.length, near, n: rows.length }
}

console.log('=== 问题①：答案颜色能否被「位置的光滑函数」表达 ===')
console.log('区域(按引擎部件分组)  格数 | 平面拟合 Δ/near | 二次拟合 Δ/near | 16档径向 Δ/near | 32档径向 Δ/near | top16色 Δ/near')
const q1 = {}
for (const [key, rows] of [...regions.entries()].sort((a, b) => b[1].length - a[1].length)) {
  if (rows.length < 60) continue
  const pl = evalFit(rows, basisPlane)
  const qd = evalFit(rows, basisQuad)
  const b16 = bandsFit(rows, 16, 'r')
  const b32 = bandsFit(rows, 32, 'r')
  const t16 = topKFit(rows, 16)
  q1[key] = { n: rows.length, plane: pl, quad: qd, band16: b16, band32: b32, top16: t16 }
  console.log(key.padEnd(16) + String(rows.length).padStart(6) + ' | ' + pl.mean.toFixed(1) + '/' + pl.near + ' | ' + qd.mean.toFixed(1) + '/' + qd.near + ' | ' + b16.mean.toFixed(1) + '/' + b16.near + ' | ' + b32.mean.toFixed(1) + '/' + b32.near + ' | ' + t16.mean.toFixed(1) + '/' + t16.near)
}

// ---------- 问题②：形状的可表达上限（用答案掩码做剪影，只测栅格化这一段） ----------
const canvas = createCellCanvas(64, 64, CELL, [0, 0])
const maskPoly = (simplify) => {
  // marching squares → 边界点（格坐标）→ 隔 simplify 取一个 → 多边形
  const on = (x, y) => x >= 0 && y >= 0 && x < 64 && y < 64 && ans[y][x].on
  const pts = []
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    if (!on(x, y)) continue
    if (!on(x - 1, y)) pts.push([x, y])
    if (!on(x + 1, y)) pts.push([x + 1, y])
    if (!on(x, y - 1)) pts.push([x, y])
    if (!on(x, y + 1)) pts.push([x, y + 1])
  }
  // 按角度排序成凸包近似（下界用：凸包只能高不能低）
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length
  const sorted = pts.map((p) => [Math.atan2(p[1] - cy, p[0] - cx), p]).sort((a, b) => a[0] - b[0]).map((q) => q[1])
  const step = Math.max(1, Math.floor(sorted.length / simplify))
  const poly = []
  for (let i = 0; i < sorted.length; i += step) poly.push({ x: sorted[i][0] * CELL, y: sorted[i][1] * CELL })
  return poly.length >= 3 ? { points: poly, closed: true } : null
}
console.log('\n=== 问题②：形状表达上限（用答案掩码的边界做多边形，只测栅格化这一段）===')
for (const V of [64, 160, 400, 900]) {
  const poly = maskPoly(V)
  if (!poly) continue
  const cov = coverageOf(poly, canvas, 4)
  let inter = 0, uni = 0, extra = 0, miss = 0
  for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
    const on = ans[r][c].on
    const mine = cov[r * 64 + c] >= 0.5
    if (on && mine) inter++
    if (on || mine) uni++
    if (mine && !on) extra++
    if (!mine && on) miss++
  }
  console.log('顶点约 ' + poly.points.length + '：IoU=' + (inter / uni).toFixed(3) + '（多 ' + extra + ' 少 ' + miss + '）')
}

// ---------- 问题③：误差拆成「格子错位」与「取色偏差」，并量化两套有墨判定 ----------
console.log('\n=== 问题③：误差拆分 + 两套「有墨」判定 ===')
let bothN = 0, onlyE = 0, onlyA = 0, colorSum = 0, near = 0, exact = 0
let bothByColor = 0, onlyEByColor = 0, onlyAByColor = 0, colorSumByColor = 0
for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
  const i = r * 64 + c
  const e = om[i] >= 0
  const a = ans[r][c].on
  const p = eRGB(i)
  const eByColor = !isBgByColor(p)
  if (e && a) { bothN++; const d = dmax(p, aRGB(r, c)); colorSum += d; if (d <= 8) near++; if (d === 0) exact++ }
  else if (e && !a) onlyE++
  else if (!e && a) onlyA++
  if (eByColor && a) { bothByColor++; colorSumByColor += dmax(p, aRGB(r, c)) }
  else if (eByColor && !a) onlyEByColor++
  else if (!eByColor && a) onlyAByColor++
}
console.log('归属表判定：共同 ' + bothN + '（Δ合计 ' + colorSum + '，平均 ' + (colorSum / bothN).toFixed(1) + '，容差≤8 ' + near + '，完全相同 ' + exact + '）只引擎 ' + onlyE + ' 只答案 ' + onlyA)
console.log('底色距离判定：共同 ' + bothByColor + '（Δ合计 ' + colorSumByColor + '，平均 ' + (colorSumByColor / bothByColor).toFixed(1) + '）只引擎 ' + onlyEByColor + ' 只答案 ' + onlyAByColor)
console.log('两套共同的格数差 = ' + (bothByColor - bothN) + '；只引擎差 = ' + (onlyEByColor - onlyE) + '；只答案差 = ' + (onlyAByColor - onlyA))
console.log('错位贡献：只引擎 ' + onlyE + ' 格 + 只答案 ' + onlyA + ' 格 = ' + (onlyE + onlyA) + ' 格（占答案 ' + (100 * (onlyE + onlyA) / bothN).toFixed(1) + '%）')
let meanCh = 0
for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
  const i = r * 64 + c
  if (om[i] < 0 || !ans[r][c].on) continue
  const p = eRGB(i)
  const q = aRGB(r, c)
  meanCh += (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2])) / 3
}
console.log('取色贡献：共同格 Δ 合计 ' + colorSum + '（最大通道差平均 ' + (colorSum / bothN).toFixed(1) + '；三通道平均差 ' + (meanCh / bothN).toFixed(1) + '）')

// ---------- 逐部件：错位 vs 取色 ----------
console.log('\n部件        共同  只引擎  只答案  平均Δ')
const perPart = new Map()
for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
  const i = r * 64 + c
  const key = om[i] >= 0 ? partOf(ids[om[i]]) : '(无)'
  if (!perPart.has(key)) perPart.set(key, { both: 0, extra: 0, miss: 0, sum: 0 })
  const rec = perPart.get(key)
  const e = om[i] >= 0
  const a = ans[r][c].on
  if (e && a) { rec.both++; rec.sum += dmax(eRGB(i), aRGB(r, c)) }
  else if (e && !a) rec.extra++
}
for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
  if (!ans[r][c].on || om[r * 64 + c] >= 0) continue
  const rec = perPart.get('(无)')
  rec.miss++
}
for (const [k, v] of [...perPart.entries()].sort((a, b) => b[1].both - a[1].both)) {
  if (v.both < 40 && v.extra < 20) continue
  console.log(k.padEnd(12) + String(v.both).padStart(5) + String(v.extra).padStart(7) + String(v.miss).padStart(7) + (v.both ? (v.sum / v.both).toFixed(1) : '-').padStart(7))
}

mkdirSync('out/demo/diag', { recursive: true })
writeFileSync('out/demo/diag/ceiling.json', JSON.stringify({ q1, bothN, onlyE, onlyA, colorSum, near, exact, bothByColor, onlyEByColor, onlyAByColor, colorSumByColor }, null, 1))
console.log('\n[diag] out/demo/diag/ceiling.json')

