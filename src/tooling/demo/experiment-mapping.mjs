/**
 * 导出诊断实验：只改「颜色深浅 → 点大小」这一处映射（把输入区间单调压缩），其余不动。
 * 导出四样 + 五项指标，并做 10 次连渲的确定性检查。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/experiment-mapping.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { renderSketch, resolveSketch } from '../../../packages/engine/authoring/src/sketch.ts'
import { cellMask } from '../../../packages/engine/authoring/src/rasterize/gridfill.ts'
import { gridCanvas } from '../../../packages/engine/authoring/src/tone/roles.ts'
import { doc } from './sketch-miku.mjs'

const OUT = join(process.cwd(), 'out', 'experiment')
mkdirSync(OUT, { recursive: true })
const PITCH = doc.pitch
const canvas = gridCanvas(doc.canvas.width, doc.canvas.height, PITCH)
const COLS = canvas.cols
const ROWS = canvas.rows
const resolved = resolveSketch(doc)
const face = resolved.parts.find((p) => p.id === 'miku.face')
const faceMask = cellMask(face.polygon, canvas)
const faceCells = []
for (let i = 0; i < faceMask.on.length; i++) if (faceMask.on[i] === 1) faceCells.push(i)

const LEVELS = 6
const quant = (v, lo, hi) => Math.min(LEVELS - 1, Math.max(0, Math.floor(((v - lo) / Math.max(1e-9, hi - lo)) * LEVELS)))

/** (a) 相邻格差两档以上的格子对占比；(b) 等色带宽度分布 */
function bandMetrics(grid, values, lo, hi) {
  const lv = new Float32Array(values.length)
  for (let i = 0; i < values.length; i++) lv[i] = grid[i] ? quant(values[i], lo, hi) : -1
  let pairs = 0
  let jump = 0
  for (const i of faceCells) {
    const c = i % COLS
    const r = (i - c) / COLS
    if (c + 1 < COLS && faceMask.on[i + 1] === 1) {
      pairs++
      if (Math.abs(lv[i] - lv[i + 1]) >= 2) jump++
    }
    if (r + 1 < ROWS && faceMask.on[i + COLS] === 1) {
      pairs++
      if (Math.abs(lv[i] - lv[i + COLS]) >= 2) jump++
    }
  }
  // 水平等色带
  const runs = []
  const rows = new Set(faceCells.map((i) => (i - (i % COLS)) / COLS))
  for (const r of rows) {
    let start = -1
    let cur = -2
    for (let c = 0; c <= COLS; c++) {
      const i = r * COLS + c
      const inside = c < COLS && faceMask.on[i] === 1
      const v = inside ? lv[i] : -9
      if (v !== cur) {
        if (cur >= 0 && start >= 0) runs.push({ width: c - start, row: r, col: start, level: cur })
        start = inside ? c : -1
        cur = v
      }
    }
  }
  runs.sort((a, b) => b.width - a.width)
  return {
    pairs,
    jumpRatio: pairs ? jump / pairs : 0,
    maxBand: runs[0]?.width ?? 0,
    maxBandAt: runs[0] ? 'row ' + runs[0].row + ' col ' + runs[0].col : '',
    bands5plus: runs.filter((x) => x.width >= 5).length
  }
}

function stats(arr) {
  const a = arr.slice().sort((x, y) => x - y)
  const mean = a.reduce((s, v) => s + v, 0) / Math.max(1, a.length)
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, a.length))
  return { min: a[0], max: a[a.length - 1], mean, sd }
}

function writePgm(path, w, h, data, lo, hi) {
  const buf = Buffer.alloc(w * h)
  for (let i = 0; i < w * h; i++) {
    const v = Math.max(0, Math.min(1, ((data[i] ?? 0) - lo) / Math.max(1e-9, hi - lo)))
    buf[i] = Math.round(v * 255)
  }
  writeFileSync(path, Buffer.concat([Buffer.from('P5\n' + w + ' ' + h + '\n255\n', 'ascii'), buf]))
}

function analyse(run, label, radiusMax) {
  // 脸：声明范围内的**输入场**（判断形体本身是否近乎常数）
  const field = run.collect.reliefOf['miku.face']
  const fieldVals = faceCells.map((i) => (field ? field[i] : 0))
  // 脸：渲出来的点径（判断映射是否把取值截断）
  const radVals = faceCells.map((i) => run.collect.cellRadius[i])
  const radStats = stats(radVals)
  const fieldStats = stats(fieldVals)
  // 截断：点径落在最大点径上的比例（全体落点格，不只是脸）
  let painted = 0
  let clipped = 0
  for (let i = 0; i < COLS * ROWS; i++) {
    const r = run.collect.cellRadius[i]
    if (r > 0.25) {
      painted++
      if (r >= radiusMax - 0.02) clipped++
    }
  }
  const m = bandMetrics(faceMask.on, radVals, 0, Math.max(0.01, radStats.max))
  return {
    label,
    faceField: fieldStats,
    faceRadius: radStats,
    jumpRatio: m.jumpRatio,
    pairs: m.pairs,
    maxBand: m.maxBand,
    maxBandAt: m.maxBandAt,
    bands5plus: m.bands5plus,
    clippedRatio: painted ? clipped / painted : 0,
    painted
  }
}

// ---- 两次渲染 ----
const A = renderSketch(doc, { outDir: OUT, name: 'baseline', collect: true })
const B = renderSketch(doc, { outDir: OUT, name: 'compress', collect: true, mapping: 'compress' })
void A

// ---- 导出 ----
for (const [tag, run] of [['baseline', A], ['compress', B]]) {
  for (const t of run.collect.platesTone) {
    writePgm(join(OUT, tag + '.tone.' + t.ink + '.pgm'), t.width, t.height, t.data, 0, 1)
  }
  const lines = ['col,row,topPart,radiusPx,coverage']
  for (let i = 0; i < COLS * ROWS; i++) {
    const col = i % COLS
    const row = (i - col) / COLS
    lines.push(col + ',' + row + ',' + (run.collect.topPart[i] || '-') + ',' + run.collect.cellRadius[i].toFixed(3) + ',' + run.collect.cellCoverage[i].toFixed(4))
  }
  writeFileSync(join(OUT, tag + '.cells.csv'), lines.join('\n'))
}

// 可见性与遮挡（几何属性，两轮相同）
const vis = A.collect.visibility
writeFileSync(join(OUT, 'visible.json'), JSON.stringify(vis, null, 2))
const declMap = new Map(vis.map((v) => [v.id, v]))
const mismatched = vis.filter((v) => v.declared > 20 && v.ratio < 0.5)

// ---- 细线：实测最窄处 + 是否断裂 ----
const lines = []
for (const p of resolved.parts) {
  const thin = p.material === 'line' || (p.stroke && p.stroke.cells <= 2)
  if (!thin) continue
  let x0 = 1e9
  let x1 = -1
  let y0 = 1e9
  let y1 = -1
  const colsHit = new Set()
  for (let i = 0; i < COLS * ROWS; i++) {
    const m = cellMask(p.polygon, canvas)
    void m
    break
  }
  const m = cellMask(p.polygon, canvas)
  const isGap = p.material === 'line'
  for (let i = 0; i < COLS * ROWS; i++) {
    if (m.on[i] !== 1) continue
    // 线在暗底上是「缝」：看擦除掩码；有描边的件看自己的点
    if (isGap ? A.collect.knockMask[i] < 0.5 : A.collect.cellRadius[i] <= 0.25) continue
    const col = i % COLS
    const row = (i - col) / COLS
    colsHit.add(col)
    x0 = Math.min(x0, col)
    x1 = Math.max(x1, col)
    y0 = Math.min(y0, row)
    y1 = Math.max(y1, row)
  }
  if (x1 < 0) {
    lines.push({ id: p.id, narrowestPx: 0, continuity: 0 })
    continue
  }
  const span = Math.min(x1 - x0 + 1, y1 - y0 + 1)
  const longAxis = Math.max(x1 - x0 + 1, y1 - y0 + 1)
  void span
  lines.push({ id: p.id, narrowestPx: span * PITCH, continuity: colsHit.size / longAxis })
}

// ---- 确定性：连渲 10 次 ----
const shas = []
for (let k = 0; k < 10; k++) shas.push(renderSketch(doc, { outDir: join(OUT, 'det'), name: 'r' + k }).sha256)
const uniqueSha = new Set(shas).size

const mA = analyse(A, 'baseline', A.radiusPx[1])
const mB = analyse(B, 'compress', B.radiusPx[1])
const out = { metrics: [mA, mB], lines, visibility: { total: vis.length, underHalf: mismatched.map((v) => ({ id: v.id, ratio: Number(v.ratio.toFixed(3)), occluders: v.occluders })) }, determinism: { runs: shas.length, uniqueSha } }
writeFileSync(join(OUT, 'metrics.json'), JSON.stringify(out, null, 2))

const f2 = (v) => (v * 100).toFixed(1) + '%'
console.log('=== 导出目录 ===', OUT.replace(process.cwd() + '/', ''))
console.log('文件：baseline.png / compress.png / *.tone.<ink>.pgm / *.cells.csv / visible.json / metrics.json')
console.log('')
console.log('=== 五项指标（基线 → 压缩） ===')
console.log('脸·输入场  极差 ' + mA.faceField.min.toFixed(3) + '–' + mA.faceField.max.toFixed(3) + '（sd ' + mA.faceField.sd.toFixed(3) + '）')
console.log('脸·渲染点径 极差 ' + mA.faceRadius.min.toFixed(2) + '–' + mA.faceRadius.max.toFixed(2) + 'px  →  ' + mB.faceRadius.min.toFixed(2) + '–' + mB.faceRadius.max.toFixed(2) + 'px')
console.log('(1) 相邻格差两档以上：' + f2(mA.jumpRatio) + ' → ' + f2(mB.jumpRatio))
console.log('(2) 最宽等色带：' + mA.maxBand + ' 格（' + mA.maxBandAt + '） → ' + mB.maxBand + ' 格（' + mB.maxBandAt + '）')
console.log('     ≥5 格等色带条数：' + mA.bands5plus + ' → ' + mB.bands5plus)
console.log('(3) 截断（点径顶在最大值）占比：' + f2(mA.clippedRatio) + ' → ' + f2(mB.clippedRatio) + '  下降 ' + f2(1 - mB.clippedRatio / Math.max(1e-9, mA.clippedRatio)))
console.log('(4) 可见面积低于声明 50% 的件：' + mismatched.length + ' / ' + vis.length)
for (const v of out.visibility.underHalf) console.log('    ' + v.id.padEnd(12) + ' 可见 ' + f2(v.ratio) + '  主遮挡 ' + (v.occluders[0] ? v.occluders[0].id + ' ' + v.occluders[0].cells + ' 格' : '-'))
console.log('(5) 细线：' + lines.length + ' 条')
for (const l of lines) console.log('    ' + l.id.padEnd(12) + ' 最窄 ' + l.narrowestPx + 'px  连续度 ' + f2(l.continuity))
console.log('(6) 连渲 ' + shas.length + ' 次：唯一 sha ' + uniqueSha)
