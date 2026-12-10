/**
 * 只补测「颜色能不能被位置表达」这一条结论。不改引擎、不改声明、不出成品图。
 *
 * 口径：Δ 同时给**三通道最大差**（主）与**三通道均值**（辅）；容差按最大差 <=8 判。
 * 区域定义沿用引擎归属表（只覆盖 1979 个共同格；310 个错位格不参与，结论适用范围到此为止）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { drawFrame } from '../../../packages/sdk/api/src/authoring.ts'
process.env.NO_RUN = '1'
const { shape, palette, S } = await import('./dot-chibi.mjs')

const CELL = S / 64
const doc = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const ans = doc.cells
const bg = [parseInt(doc.meta.bg.slice(1, 3), 16), parseInt(doc.meta.bg.slice(3, 5), 16), parseInt(doc.meta.bg.slice(5, 7), 16)]
const om = new Int32Array(64 * 64).fill(-1)
const res = drawFrame({ id: 'd', canvas: { width: S, height: S }, cell: CELL, shape, palette, background: doc.meta.bg, durationFrames: 1, upscale: 1 }, 0, { ownerMap: om })
const ids = res.ownerIds ?? []
const partOf = (id) => (id ?? '').replace(/\.(band\d+|front|outline|inset)$/, '')

const dmax = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
const dmean = (a, b) => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3
const stats = (pairs) => {
  let sx = 0, sn = 0, near = 0
  for (const [p, q] of pairs) { sx += dmax(p, q); sn += dmean(p, q); if (dmax(p, q) <= 8) near++ }
  return { n: pairs.length, max: sx / pairs.length, mean: sn / pairs.length, near }
}

// 区域
const regions = new Map()
for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
  const i = r * 64 + c
  if (om[i] < 0 || !ans[r][c].on) continue
  const key = partOf(ids[om[i]])
  if (!regions.has(key)) regions.set(key, [])
  regions.get(key).push({ c, r, rgb: ans[r][c].rgb })
}

// ---- 最小二乘（中心化 + 缩放到 [-1,1] + 岭）----
function lstsq(rows, basis) {
  const k = basis.length
  const A = Array.from({ length: k }, () => new Array(k + 3).fill(0))
  for (const q of rows) {
    const f = basis.map((fn) => fn(q))
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) A[i][j] += f[i] * f[j]
      for (let t = 0; t < 3; t++) A[i][k + t] += f[i] * q.rgb[t]
    }
  }
  for (let i = 0; i < k; i++) A[i][i] += 1e-6 * rows.length // 岭
  for (let col = 0; col < k; col++) {
    let piv = col
    for (let r2 = col + 1; r2 < k; r2++) if (Math.abs(A[r2][col]) > Math.abs(A[piv][col])) piv = r2
    ;[A[col], A[piv]] = [A[piv], A[col]]
    const d = A[col][col] || 1e-9
    for (let j = col; j < k + 3; j++) A[col][j] /= d
    for (let r2 = 0; r2 < k; r2++) {
      if (r2 === col) continue
      const f = A[r2][col]
      if (!f) continue
      for (let j = col; j < k + 3; j++) A[r2][j] -= f * A[col][j]
    }
  }
  return Array.from({ length: k }, (_, i) => [A[i][k], A[i][k + 1], A[i][k + 2]])
}
const nx = (q) => (q.c - 32) / 32
const ny = (q) => (q.r - 32) / 32
const plane = [(q) => 1, (q) => nx(q), (q) => ny(q)]
const quad = [(q) => 1, (q) => nx(q), (q) => ny(q), (q) => nx(q) ** 2, (q) => ny(q) ** 2, (q) => nx(q) * ny(q)]
const fitEval = (rows, basis) => {
  const w = lstsq(rows, basis)
  return stats(rows.map((q) => [basis.map((fn) => Math.round(w.reduce((s, wk, i) => s + wk[0] * 0 + 0, 0)) && 0, 0), q.rgb])).n === 0 ? null : null
}
const fitPairs = (rows, basis) => {
  // 先解权重，再逐格预测
  const k = basis.length
  const A = Array.from({ length: k }, () => new Array(k + 3).fill(0))
  for (const q of rows) {
    const f = basis.map((fn) => fn(q))
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) A[i][j] += f[i] * f[j]
      for (let t = 0; t < 3; t++) A[i][k + t] += f[i] * q.rgb[t]
    }
  }
  for (let i = 0; i < k; i++) A[i][i] += 1e-6 * rows.length
  for (let col = 0; col < k; col++) {
    let piv = col
    for (let r2 = col + 1; r2 < k; r2++) if (Math.abs(A[r2][col]) > Math.abs(A[piv][col])) piv = r2
    ;[A[col], A[piv]] = [A[piv], A[col]]
    const d = A[col][col] || 1e-9
    for (let j = col; j < k + 3; j++) A[col][j] /= d
    for (let r2 = 0; r2 < k; r2++) {
      if (r2 === col) continue
      const f = A[r2][col]
      if (!f) continue
      for (let j = col; j < k + 3; j++) A[r2][j] -= f * A[col][j]
    }
  }
  const w = Array.from({ length: k }, (_, i) => [A[i][k], A[i][k + 1], A[i][k + 2]])
  return stats(rows.map((q) => {
    const f = basis.map((fn) => fn(q))
    const pred = [0, 1, 2].map((t) => Math.round(w.reduce((s, wk, i) => s + wk[t] * f[i], 0)))
    return [pred, q.rgb]
  }))
}

// ---- 局部均值（只看同区域、有墨的邻居；不含自己）----
const localMean = (rows, k) => {
  const at = new Map(rows.map((q) => [q.r * 64 + q.c, q]))
  const half = (k - 1) / 2
  return stats(rows.map((q) => {
    const acc = [0, 0, 0]
    let n = 0
    for (let dr = -half; dr <= half; dr++) for (let dc = -half; dc <= half; dc++) {
      const nb = at.get((q.r + dr) * 64 + (q.c + dc))
      if (!nb) continue
      acc[0] += nb.rgb[0]; acc[1] += nb.rgb[1]; acc[2] += nb.rgb[2]; n++
    }
    return [acc.map((v) => v / n), q.rgb]
  }))
}

// ---- 沿轴/角度的 K 档色带 ----
const bandFit = (rows, K, kind) => {
  const cx = rows.reduce((s, q) => s + q.c, 0) / rows.length
  const cy = rows.reduce((s, q) => s + q.r, 0) / rows.length
  const val = (q) => kind === 'x' ? q.c : kind === 'y' ? q.r : Math.atan2(q.r - cy, q.c - cx)
  const vs = rows.map(val)
  const lo = Math.min(...vs), hi = Math.max(...vs)
  const sum = Array.from({ length: K }, () => [0, 0, 0, 0])
  rows.forEach((q, i) => {
    const t = hi > lo ? (vs[i] - lo) / (hi - lo) : 0
    const b = Math.min(K - 1, Math.floor(t * K))
    sum[b][0] += q.rgb[0]; sum[b][1] += q.rgb[1]; sum[b][2] += q.rgb[2]; sum[b][3]++
  })
  const m = sum.map((s) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : [0, 0, 0]))
  return stats(rows.map((q, i) => {
    const t = hi > lo ? (vs[i] - lo) / (hi - lo) : 0
    const b = Math.min(K - 1, Math.floor(t * K))
    return [m[b].map(Math.round), q.rgb]
  }))
}
const topK = (rows, K) => {
  const cnt = new Map()
  for (const q of rows) { const k = q.rgb.join(','); cnt.set(k, (cnt.get(k) || 0) + 1) }
  const pal = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, K).map(([k]) => k.split(',').map(Number))
  return stats(rows.map((q) => {
    let best = null, bd = Infinity
    for (const p of pal) { const d = dmax(p, q.rgb); if (d < bd) { bd = d; best = p } }
    return [best, q.rgb]
  }))
}
// 方差解释份额（用最平滑那一族 = 二次拟合）
const varShare = (rows) => {
  const k = quad.length
  const A = Array.from({ length: k }, () => new Array(k + 3).fill(0))
  for (const q of rows) {
    const f = quad.map((fn) => fn(q))
    for (let i = 0; i < k; i++) { for (let j = 0; j < k; j++) A[i][j] += f[i] * f[j]; for (let t = 0; t < 3; t++) A[i][k + t] += f[i] * q.rgb[t] }
  }
  for (let i = 0; i < k; i++) A[i][i] += 1e-6 * rows.length
  for (let col = 0; col < k; col++) {
    let piv = col
    for (let r2 = col + 1; r2 < k; r2++) if (Math.abs(A[r2][col]) > Math.abs(A[piv][col])) piv = r2
    ;[A[col], A[piv]] = [A[piv], A[col]]
    const d = A[col][col] || 1e-9
    for (let j = col; j < k + 3; j++) A[col][j] /= d
    for (let r2 = 0; r2 < k; r2++) { if (r2 === col) continue; const f = A[r2][col]; if (!f) continue; for (let j = col; j < k + 3; j++) A[r2][j] -= f * A[col][j] }
  }
  const w = Array.from({ length: k }, (_, i) => [A[i][k], A[i][k + 1], A[i][k + 2]])
  let tot = 0, res = 0
  for (const q of rows) {
    const f = quad.map((fn) => fn(q))
    const pred = [0, 1, 2].map((t) => w.reduce((s, wk, i) => s + wk[t] * f[i], 0))
    for (let t = 0; t < 3; t++) { res += (q.rgb[t] - pred[t]) ** 2 }
  }
  for (const q of rows) for (let t = 0; t < 3; t++) tot += (q.rgb[t] - 0) ** 2
  // 用「以均值中心」的方差：先算通道均值
  const mu = [0, 1, 2].map((t) => rows.reduce((s, q) => s + q.rgb[t], 0) / rows.length)
  tot = 0
  for (const q of rows) for (let t = 0; t < 3; t++) tot += (q.rgb[t] - mu[t]) ** 2
  return { explained: tot > 0 ? 1 - res / tot : 0, totalVar: tot, residVar: res }
}

console.log('Δ = 三通道最大差（主）；mean = 三通道均值（辅）；near = 容差<=8 的格数')
console.log('区域      格数 | 平面Δ/near/mean | 二次Δ/near/mean | 3×3局部 Δ/near | 5×5局部 Δ/near | x16 | y16 | 角16 | 角32 | 径向32 | Top16')
const out = {}
for (const [key, rows] of [...regions.entries()].sort((a, b) => b[1].length - a[1].length)) {
  if (rows.length < 60) continue
  const pl = fitPairs(rows, plane)
  const qd = fitPairs(rows, quad)
  const l3 = localMean(rows, 3)
  const l5 = localMean(rows, 5)
  const bx = bandFit(rows, 16, 'x')
  const by = bandFit(rows, 16, 'y')
  const ba16 = bandFit(rows, 16, 'a')
  const ba32 = bandFit(rows, 32, 'a')
  const br32 = (() => {
    const cx = rows.reduce((s, q) => s + q.c, 0) / rows.length
    const cy = rows.reduce((s, q) => s + q.r, 0) / rows.length
    const q2 = rows.map((q) => ({ ...q, rad: Math.hypot(q.c - cx, q.r - cy) }))
    const lo = Math.min(...q2.map((q) => q.rad)), hi = Math.max(...q2.map((q) => q.rad))
    const K = 32
    const sum = Array.from({ length: K }, () => [0, 0, 0, 0])
    q2.forEach((q) => { const t = hi > lo ? (q.rad - lo) / (hi - lo) : 0; const b = Math.min(K - 1, Math.floor(t * K)); sum[b][0] += q.rgb[0]; sum[b][1] += q.rgb[1]; sum[b][2] += q.rgb[2]; sum[b][3]++ })
    const m = sum.map((s) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : [0, 0, 0]))
    return stats(q2.map((q) => { const t = hi > lo ? (q.rad - lo) / (hi - lo) : 0; const b = Math.min(K - 1, Math.floor(t * K)); return [m[b].map(Math.round), q.rgb] }))
  })()
  const t16 = topK(rows, 16)
  const vs = varShare(rows)
  out[key] = { n: rows.length, plane: pl, quad: qd, l3, l5, bx, by, ba16, ba32, br32, t16, varShare: vs.explained }
  const f = (r) => r.max.toFixed(1) + '/' + r.near + '/' + r.mean.toFixed(1)
  console.log(key.padEnd(10) + String(rows.length).padStart(6) + ' | ' + f(pl) + ' | ' + f(qd) + ' | ' + l3.max.toFixed(1) + '/' + l3.near + ' | ' + l5.max.toFixed(1) + '/' + l5.near + ' | ' + bx.max.toFixed(1) + ' | ' + by.max.toFixed(1) + ' | ' + ba16.max.toFixed(1) + ' | ' + ba32.max.toFixed(1) + ' | ' + br32.max.toFixed(1) + ' | ' + t16.max.toFixed(1) + '/' + t16.near)
  console.log('   位置能解释的方差份额（二次拟合）：' + (100 * vs.explained).toFixed(1) + '%')
}
mkdirSync('out/demo/diag', { recursive: true })
writeFileSync('out/demo/diag/position.json', JSON.stringify(out, null, 1))
console.log('[diag] out/demo/diag/position.json')

