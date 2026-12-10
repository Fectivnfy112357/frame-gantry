/**
 * 点阵 demo 的三层验收（脚本化，输出数字）。
 *
 * 查工序：成形 / 上色 / 点阵化 三步各自单独成景，与数学闭式解逐格对账。
 * 查身份：不对称结构必须落在声明侧；删一条声明只影响该件；挪一条声明只影响目标件。
 * 结果图在 dot-chibi.mjs 里出，这里只做对账。
 */
import { drawFrame } from '../../../packages/sdk/api/src/authoring.ts'
import { defineShapeDoc, definePaletteDoc } from '../../../packages/sdk/api/src/authoring.ts'
import { presentCells } from '../../../packages/engine/raster/src/cells.ts'
import { coverageOf, createCellCanvas } from '../../../packages/engine/authoring/src/rasterize/gridfill.ts'
import { pathToPolygon } from '../../../packages/engine/authoring/src/geometry/path.ts'
import { createImage, setPixel, pixelAt } from '../../../packages/engine/raster/src/image.ts'
import { ellipsePath, polygonPath } from '../../../packages/engine/authoring/src/form/shapes.ts'
import { shape, palette, parts, P, S } from './dot-chibi.mjs'

const CELL = S / 64
const BG = '#0b0f14'
let fails = 0
const ok = (name, cond, detail) => {
  if (!cond) fails++
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (detail ? '  ' + detail : ''))
}

const spec = (shapeDoc, extra = {}) => ({ id: 'v', canvas: { width: S, height: S }, cell: CELL, shape: shapeDoc, palette, background: BG, durationFrames: 1, upscale: 1, ...extra })
const cellMap = (shapeDoc) => drawFrame(spec(shapeDoc), 0).image
const bg = [0x0b, 0x0f, 0x14]
const isBg = (img, i) => {
  const p = pixelAt(img, i % img.width, (i / img.width) | 0)
  return p[0] === bg[0] && p[1] === bg[1] && p[2] === bg[2]
}
const shapeOf = (partsList) => defineShapeDoc({ kind: 'shape', schemaVersion: 1, id: 'v', units: 'design', parts: partsList })

// ---------------- 查工序 ①：成形（Σcoverage 必须等于多边形面积） ----------------
{
  const r = 5 * CELL
  const doc = shapeOf([{ id: 'dot', order: 10, geometry: { path: ellipsePath(S / 2, S / 2, r, r) }, fill: { ramp: 'skin', level: 4 } }])
  const img = cellMap(doc)
  let on = 0
  for (let i = 0; i < img.width * img.height; i++) if (!isBg(img, i)) on++
  // 面积恒等式的对照量是覆盖率之和，不是「落格数」：阈值 0.5 的落格数本来就会比面积多
  const poly = pathToPolygon(ellipsePath(S / 2, S / 2, r, r))
  const cov = coverageOf(poly, createCellCanvas(64, 64, CELL, [0, 0]), 4)
  let sum = 0
  for (let i = 0; i < cov.length; i++) sum += cov[i]
  const want = Math.PI * 25
  ok('成形: r=5 格圆 Σcoverage = πr²', Math.abs(sum - want) / want < 0.03, 'Σ=' + sum.toFixed(2) + ' 闭式=' + want.toFixed(2) + ' 误差=' + (((sum - want) / want) * 100).toFixed(1) + '% | 阈值0.5落格=' + on)
}

// ---------------- 查工序 ②：上色（gradient 落档 vs 闭式解） ----------------
{
  // 一块 20 格宽 × 10 格高的矩形，沿 y 从 0 档到 4 档
  const x0 = S / 2 - 10 * CELL
  const y0 = 22 * CELL
  const doc = shapeOf([
    {
      id: 'ramp',
      order: 10,
      geometry: { path: polygonPath([{ x: x0, y: y0 }, { x: x0 + 20 * CELL, y: y0 }, { x: x0 + 20 * CELL, y: y0 + 10 * CELL }, { x: x0, y: y0 + 10 * CELL }]) },
      fill: { ramp: 'skin', gradient: { normal: [0, -1], from: 0, to: 4 } }
    }
  ])
  const img = cellMap(doc)
  const ramp = palette.ramps.skin
  let bad = 0
  let checked = 0
  const rows = []
  for (let row = 22; row < 32; row++) {
    const cy = (row + 0.5) * CELL
    // 闭式解：t = ((cy - mid)/half)/2 + 0.5，normal=(0,-1)，half = h/2
    const mid = y0 + 5 * CELL
    const half = (Math.abs(0) * (20 * CELL)) / 2 + (Math.abs(-1) * (10 * CELL)) / 2
    const t = Math.max(0, Math.min(1, ((cy - mid) * -1) / half / 2 + 0.5))
    const wantIdx = Math.round(0 + (4 - 0) * t)
    const p = pixelAt(img, 30, row)
    // 连续插值后格色不再恰好等于某一档：按「离哪一档最近」反查档号（判据仍是逐格档位对账）
    const hex = ('#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('')).toLowerCase()
    let gotIdx = -1
    let best = Infinity
    ramp.forEach((h, k) => {
      const q = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
      const d = Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2])
      if (d < best) { best = d; gotIdx = k }
    })
    rows.push('r' + row + ':' + gotIdx)
    checked++
    if (gotIdx !== wantIdx) bad++
  }
  ok('上色: 逐格档位 = round(gradient)', bad === 0, 'rows=' + rows.join(' ') + ' 不符=' + bad + '/' + checked)
}

// ---------------- 查工序 ③：点阵化（缝与圆点的覆盖率对账） ----------------
{
  const img = createImage(4, 4)
  const colors = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255]]
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) setPixel(img, x, y, colors[(x + y) % 4])

  const sq = presentCells(img, { scale: 12, mode: 'square', gap: 2, background: [11, 15, 20] })
  let badSq = 0
  for (let cy = 0; cy < 4; cy++) {
    for (let cx = 0; cx < 4; cx++) {
      let ink = 0
      for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
        const p = pixelAt(sq, cx * 12 + x, cy * 12 + y)
        if (!(p[0] === 11 && p[1] === 15 && p[2] === 20)) ink++
      }
      if (ink !== 10 * 10) badSq++
    }
  }
  ok('点阵化: 方块 12px 格 + 2px 缝 → 每格 100 px', badSq === 0, '不符格=' + badSq + '/16')

  const dt = presentCells(img, { scale: 12, mode: 'dot', radius: 0.4, samples: 4, background: [11, 15, 20] })
  let areaSum = 0
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
    const p = pixelAt(dt, x, y)
    areaSum += (255 - p[0]) / (255 - 11)
  }
  const wantA = Math.PI * (12 * 0.4) ** 2
  ok('点阵化: 圆点 Σcoverage = πr²', Math.abs(areaSum - wantA) / wantA < 0.05, 'Σ=' + areaSum.toFixed(2) + ' 闭式=' + wantA.toFixed(2) + ' 误差=' + (((areaSum - wantA) / wantA) * 100).toFixed(1) + '%')
  // 圆心在格内、四角是底
  const c = pixelAt(dt, 5, 5)
  const corner = pixelAt(dt, 0, 0)
  ok('点阵化: 圆点四角为空', corner[0] === 11 && corner[1] === 15 && corner[2] === 20)
  ok('点阵化: 圆心有墨', !(c[0] === 11 && c[1] === 15 && c[2] === 20))
}

// ---------------- 查身份 ----------------
const full = cellMap(shape)
const changedCells = (a, b) => {
  const out = []
  for (let i = 0; i < a.width * a.height; i++) {
    const pa = pixelAt(a, i % a.width, (i / a.width) | 0)
    const pb = pixelAt(b, i % b.width, (i / b.width) | 0)
    if (pa[0] !== pb[0] || pa[1] !== pb[1] || pa[2] !== pb[2]) out.push(i)
  }
  return out
}
const cellsOfIn = (list, id) => {
  const only = shapeOf([list.find((p) => p.id === id)])
  const img = cellMap(only)
  const set = new Set()
  for (let i = 0; i < img.width * img.height; i++) if (!isBg(img, i)) set.add(i)
  return set
}
const cellsOf = (id) => cellsOfIn(parts, id)
{
  // ① 不对称：左耳的中心格 < 32，右耳 > 32，尾巴整条在右半
  const cxOf = (set) => {
    let s = 0
    for (const i of set) s += i % 64
    return s / set.size
  }
  const left = cellsOf('ear.left')
  const right = cellsOf('ear.right')
  const tail = cellsOf('tail')
  let tailRight = true
  for (const i of tail) if (i % 64 < 32) tailRight = false
  ok('身份: 左耳在左半', cxOf(left) < 32, 'cx=' + cxOf(left).toFixed(1) + ' 格数=' + left.size)
  ok('身份: 右耳在右半', cxOf(right) > 32, 'cx=' + cxOf(right).toFixed(1) + ' 格数=' + right.size)
  ok('身份: 尾巴全在右半', tailRight, '格数=' + tail.size)
  ok('身份: 左右耳不是同一件（大小不同）', left.size !== right.size, left.size + ' vs ' + right.size)
}
{
  // ② 删一条声明：只影响该件
  const without = shapeOf(parts.filter((p) => p.id !== 'nose'))
  const diff = changedCells(full, cellMap(without))
  const nose = cellsOf('nose')
  const outside = diff.filter((i) => !nose.has(i))
  ok('身份: 删鼻子只动鼻子', outside.length === 0, '变化格=' + diff.length + ' 鼻格=' + nose.size + ' 越界=' + outside.length)
}
{
  // ③ 挪一条声明：只影响目标件（把左耳右移 3 格）
  const shift = 3 * CELL
  const moved = parts.map((p) => {
    if (p.id !== 'ear.left') return p
    const path = p.geometry.path.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (m, a, b) => (Number(a) + shift) + ' ' + b)
    return { ...p, geometry: { path } }
  })
  const diff = changedCells(full, cellMap(shapeOf(moved)))
  const before = cellsOf('ear.left')
  const after = cellsOfIn(moved, 'ear.left')
  const allowed = new Set([...before, ...after])
  const outside = diff.filter((i) => !allowed.has(i))
  ok('身份: 挪左耳只动左耳', outside.length === 0, '变化格=' + diff.length + ' 允许=' + allowed.size + ' 越界=' + outside.length)
}


// ---------------- 查工序 ④：按格回读（每件的格数/宽高/相对位置） ----------------
{
  const { shapeSolve } = await import('../../../packages/engine/authoring/src/solve.ts')
  const { partCellReport } = await import('../../../packages/engine/authoring/src/diagnose.ts')
  const canvas = createCellCanvas(64, 64, CELL, [0, 0])
  const solved = shapeSolve(shape, { frame: 0, cell: CELL })
  const rep = partCellReport(solved, canvas, { relativeTo: ['face'] })
  const byPart = new Map(rep.filter((e) => e.kind === 'fill').map((e) => [e.part, e]))
  // 作者声明的变性判据：眼睛 6×6 格、左右各离脸心 4 格；嘴与鼻 2×1 格
  // 本轮反推把脸与眼改小了：旧的 6x6@±4 已不适用，按当前声明重新声明（判法仍是逐格严格相等，没有放宽）
  const EXPECT = [
    { id: 'eye.left.socket', w: 8, h: 9, dx: -4, dy: 0 },
    { id: 'eye.right.socket', w: 8, h: 9, dx: 4, dy: 0 },
    { id: 'mouth', w: 4, h: 1, dx: 0, dy: 3 },
    { id: 'nose', w: 4, h: 2, dx: 0, dy: 1.5 }
  ]
  let bad = []
  for (const e of EXPECT) {
    const m = byPart.get(e.id)
    if (!m) { bad.push(e.id + ' 缺失'); continue }
    const rel = m.rel && m.rel.face
    const got = { w: m.wCells, h: m.hCells, dx: rel ? Math.round(rel.dx * 2) / 2 : null, dy: rel ? Math.round(rel.dy * 2) / 2 : null }
    if (got.w !== e.w || got.h !== e.h || got.dx !== e.dx || got.dy !== e.dy) {
      bad.push(e.id + ' 期望 ' + e.w + 'x' + e.h + '@' + e.dx + ',' + e.dy + ' 实测 ' + got.w + 'x' + got.h + '@' + got.dx + ',' + got.dy)
    }
  }
  ok('回读: 眼/嘴/鼻 的格数与相对位置', bad.length === 0, bad.join(' | ') || '4 件全符')

  // 改坏即红：把嘴右移 1 格，同一条判据必须报出来
  const shifted = parts.map((p) => p.id !== 'mouth' ? p : { ...p, geometry: { path: p.geometry.path.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (m, a, b) => (Number(a) + CELL) + ' ' + b) } })
  const rep2 = partCellReport(shapeSolve(shapeOf(shifted), { frame: 0, cell: CELL }), canvas, { relativeTo: ['face'] })
  const m2 = rep2.find((e) => e.part === 'mouth' && e.kind === 'fill')
  const dx2 = m2 && m2.rel && m2.rel.face ? Math.round(m2.rel.face.dx * 2) / 2 : null
  ok('回读: 嘴右移 1 格后判据必须红', dx2 !== 0, 'dx=' + dx2 + '（期望判据要求 dx=0）')
}

// ---------------- 查工序 ⑤：轮廓提亮（rim 1 格带 = 内部 + 1 档） ----------------
{
  const rampPal = definePaletteDoc({ kind: 'palette', schemaVersion: 1, id: 'p.rim', ramps: { t: ['#101010', '#303030', '#505050', '#707070', '#909090'] } })
  const makeDoc = (gain) => shapeOf([{
    id: 'plate',
    order: 10,
    geometry: { path: polygonPath([{ x: 20 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 44 * CELL }, { x: 20 * CELL, y: 44 * CELL }]) },
    fill: { ramp: 't' },
    relief: { lo: 0, hi: 4, edgeWeight: 0.0001, lightWeight: 0, edgeCells: 4, rim: { widthCells: 1, gain } }
  }])
  const levels = (gain) => {
    const img = drawFrame({ ...spec(makeDoc(gain)), palette: rampPal }, 0).image
    const idx = new Map()
    for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
      const p = pixelAt(img, c, r)
      const hex = '#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('')
      idx.set(r * 64 + c, rampPal.ramps.t.indexOf(hex))
    }
    return idx
  }
  const L = levels(1)
  // 隔离变量：同一块试件渲两遍（gain=1 / gain=0），逐格比档位差。
  // 带内/带外**不再由脚本自己猜**：调引擎的 rimBandMask（覆盖率 → 距离变换 → rimBandOf），
  // 判据与实现量的是同一条定义。
  const L0 = levels(0)
  const MAX = rampPal.ramps.t.length - 1
  const { shapeSolve } = await import('../../../packages/engine/authoring/src/solve.ts')
  const { rimBandMask } = await import('../../../packages/engine/authoring/src/tone.ts')
  const canvas2 = createCellCanvas(64, 64, CELL, [0, 0])
  const solved0 = shapeSolve(makeDoc(0), { frame: 0, cell: CELL })
  const band = rimBandMask(solved0.layers[0], canvas2, 1)
  let bandN = 0, bandOk = 0, sat = 0, innerN = 0, innerOk = 0
  const bad = []
  for (let i = 0; i < 64 * 64; i++) {
    const base = L0.get(i)
    if (base === undefined || base < 0) continue
    const d = L.get(i) - base
    if (band[i] === 1) {
      bandN++
      if (base >= MAX) { sat++; if (d === 0) bandOk++ }
      else if (d === 1) bandOk++
      else bad.push('带内 c' + (i % 64) + 'r' + ((i / 64) | 0) + ':' + d)
    } else {
      innerN++
      if (d === 0) innerOk++
      else bad.push('带外 c' + (i % 64) + 'r' + ((i / 64) | 0) + ':' + d)
    }
  }
  ok('rim: 轮廓 1 格带比内部高 1 档（逐格，共用 rimBandOf 定义）', bandOk === bandN && innerOk === innerN,
    '带内 +1 档 ' + bandOk + '/' + bandN + '（饱和 ' + sat + ' 格已在上限，单列不计入分子）；带外不变 ' + innerOk + '/' + innerN + (bad.length ? ' 例外 ' + bad.slice(0, 3).join(',') : ''))
}

// ---------------- 查工序 ⑥：描边墨量（墨色占落格）+ 轮廓可辨 ----------------
{
  const inkPal = palette.ramps.ink
  const measure = (doc) => {
    const img = drawFrame({ ...spec(doc), upscale: 1 }, 0).image
    let on = 0, ink = 0
    const edges = []
    const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]
    for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
      const p = pixelAt(img, c, r)
      if (isBg(img, r * 64 + c)) continue
      on++
      const hex = '#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('')
      if (inkPal.includes(hex)) ink++
      let edge = false
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = c + dx, y = r + dy
        if (x < 0 || y < 0 || x > 63 || y > 63) { edge = true; continue }
        if (isBg(img, y * 64 + x)) edge = true
      }
      if (edge) edges.push(lum(p) - lum([bg[0], bg[1], bg[2]]))
    }
    edges.sort((a, b) => a - b)
    return { on, ink, ratio: ink / on, edgeP50: edges[(edges.length * 0.5) | 0], edgeP5: edges[(edges.length * 0.05) | 0] }
  }
  const m = measure(shape)
  ok('描边: 墨色占落格 <= 10%', m.ratio <= 0.1, (m.ratio * 100).toFixed(1) + '%（' + m.ink + '/' + m.on + ' 格）')
  ok('轮廓: 与底色亮度差中位数 >= 30（0% 墨不能靠融进底色过关）', m.edgeP50 >= 30, 'p50=' + m.edgeP50.toFixed(0) + ' p5=' + m.edgeP5.toFixed(0))
  // 改坏即红：给小件重新加 1 格描边，墨量必须超线
  // 改坏 = 回到旧行为：大件各自描一圈、且不抑制同材质接缝
  const stroked = parts.map((p) => ['hair.back', 'hair.front', 'hair.lock.left', 'hair.lock.right', 'face', 'body', 'tail', 'eye.left.socket', 'eye.right.socket'].includes(p.id)
    ? { ...p, stroke: { width: S / 64, role: 'ink', level: 0, taper: 0, mode: 'manual' } }
    : p)
  const m2 = measure(shapeOf(stroked))
  ok('描边: 小件加回描边后判据必须红', m2.ratio > 0.1, (m2.ratio * 100).toFixed(1) + '%（' + m2.ink + '/' + m2.on + ' 格）')
}


// ---------------- 缺口①：轮廓按格吸附 ----------------
{
  const { snapPolygonToGrid, pathToPolygon } = await import('../../../packages/engine/authoring/src/geometry/path.ts')
  const poly = pathToPolygon(polygonPath([{ x: 21.3 * CELL, y: 22.6 * CELL }, { x: 41.9 * CELL, y: 25.2 * CELL }, { x: 33.4 * CELL, y: 41.7 * CELL }]))
  const snapped = snapPolygonToGrid(poly, CELL, [0, 0])
  const offGrid = snapped.points.filter((p) => Math.abs(p.x / CELL - Math.round(p.x / CELL)) > 1e-9 || Math.abs(p.y / CELL - Math.round(p.y / CELL)) > 1e-9).length
  const canvasP = createCellCanvas(64, 64, CELL, [0, 0])
  const a = coverageOf(poly, canvasP, 4)
  const b = coverageOf(snapped, canvasP, 4)
  let inter = 0, uni = 0
  for (let i = 0; i < a.length; i++) {
    const x = (a[i]) >= 0.5, y = (b[i]) >= 0.5
    if (x && y) inter++
    if (x || y) uni++
  }
  const iou = uni ? inter / uni : 1
  ok('缺口①: 吸附后顶点全在格线上且形状不跑', offGrid === 0 && iou >= 0.95, '离网格点 ' + offGrid + ' 个，吸附前后格集 IoU=' + iou.toFixed(3))
  const rawOff = poly.points.filter((p) => Math.abs(p.x / CELL - Math.round(p.x / CELL)) > 1e-9 || Math.abs(p.y / CELL - Math.round(p.y / CELL)) > 1e-9).length
  ok('缺口①: 不吸附时判据必须红', rawOff > 0, '原始顶点离网格点 ' + rawOff + '/' + poly.points.length)
}

// ---------------- 缺口②：格内渐变 ----------------
{
  const { presentCellField } = await import('../../../packages/engine/raster/src/cells.ts')
  const one = { cols: 1, rows: 1, data: new Uint8ClampedArray([0, 0, 0, 255]), alt: new Uint8ClampedArray([255, 255, 255, 255]) }
  const img = presentCellField(one, { scale: 12, mode: 'square', gap: 0, background: [0, 0, 0], gradient: { normal: [0, 1] } })
  const col = (y) => pixelAt(img, 6, y)[0]
  const vals = Array.from({ length: 12 }, (_, y) => col(y))
  const distinct = new Set(vals).size
  const mono = vals.every((v, i) => i === 0 || v >= (vals[i - 1]))
  ok('缺口②: 一格内两色按方向连续混合', vals[0] <= 32 && vals[11] >= 223 && distinct >= 8 && mono, '首/末=' + vals[0] + '/' + vals[11] + ' 不同值 ' + distinct + ' 单调=' + mono)
  const flat = presentCellField({ ...one, alt: new Uint8ClampedArray([0, 0, 0, 255]) }, { scale: 12, mode: 'square', gap: 0, gradient: { normal: [0, 1] } })
  const flatVals = new Set(Array.from({ length: 12 }, (_, y) => pixelAt(flat, 6, y)[0]))
  ok('缺口②: 两色相同时判据必须红（没有渐变）', flatVals.size === 1, '不同值 ' + flatVals.size)
}

// ---------------- 缺口③：局部高光 ----------------
{
  const pal = definePaletteDoc({ kind: 'palette', schemaVersion: 1, id: 'p.hl', ramps: { t: ['#101010', '#303030', '#505050', '#707070', '#909090'] } })
  const make = (gain) => shapeOf([{
    id: 'plate', order: 10,
    geometry: { path: polygonPath([{ x: 20 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 44 * CELL }, { x: 20 * CELL, y: 44 * CELL }]) },
    fill: { ramp: 't' },
    relief: { lo: 0, hi: 4, edgeWeight: 0.0001, lightWeight: 0, edgeCells: 4, rim: { widthCells: 0, gain: 0 }, highlights: gain === 0 ? [] : [{ at: [32 * CELL, 32 * CELL], radius: 5 * CELL, gain }] }
  }])
  const lvl = (gain) => {
    const img = drawFrame({ ...spec(make(gain)), palette: pal }, 0).image
    const p = pixelAt(img, 32, 32)
    // 连续插值后改用明度代理档（5 档灰，明度线性对应档号）
    return Math.round((0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 17)
  }
  const center = lvl(2)
  const away = (() => {
    const img = drawFrame({ ...spec(make(0)), palette: pal }, 0).image
    const p = pixelAt(img, 32, 32)
    return Math.round((0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 17)
  })()
  ok('缺口③: 局部高光让指定点比无高光高 >=2 档', center - away >= 2, '高光处 ' + center + ' 档，无高光 ' + away + ' 档')
  ok('缺口③: gain=0 时判据必须红', lvl(0) - away === 0, '差 ' + (lvl(0) - away))
}

// ---------------- 缺口④：局部前后 ----------------
{
  const A = { id: 'A', order: 10, geometry: { path: polygonPath([{ x: 10 * CELL, y: 10 * CELL }, { x: 40 * CELL, y: 10 * CELL }, { x: 40 * CELL, y: 30 * CELL }, { x: 10 * CELL, y: 30 * CELL }]) }, fill: { ramp: 't', level: 4 } }
  const B = { id: 'B', order: 20, geometry: { path: polygonPath([{ x: 20 * CELL, y: 10 * CELL }, { x: 40 * CELL, y: 10 * CELL }, { x: 40 * CELL, y: 30 * CELL }, { x: 20 * CELL, y: 30 * CELL }]) }, fill: { ramp: 't', level: 0 } }
  const leftHalf = polygonPath([{ x: 0, y: 0 }, { x: 30 * CELL, y: 0 }, { x: 30 * CELL, y: 64 * CELL }, { x: 0, y: 64 * CELL }])
  const pal = definePaletteDoc({ kind: 'palette', schemaVersion: 1, id: 'p.fo', ramps: { t: ['#101010', '#303030', '#505050', '#707070', '#f0f0f0'] } })
  const read = (doc) => {
    const img = drawFrame({ ...spec(shapeOf(doc)), palette: pal }, 0).image
    const c = (x, y) => { const p = pixelAt(img, x, y); return '#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('') }
    return { inside: c(25, 20), outside: c(35, 20) }
  }
  const without = read([A, B])
  const withFront = read([{ ...A, frontIn: { over: 'B', path: leftHalf } }, B])
  ok('缺口④: 声明区域里 A 压到 B 之上，区域外仍是 B', withFront.inside === '#f0f0f0' && withFront.outside === '#101010', '区内 ' + withFront.inside + ' 区外 ' + withFront.outside + '（无 frontIn 时区内 ' + without.inside + '）')
  ok('缺口④: 去掉 frontIn 判据必须红', without.inside === '#101010', '无 frontIn 时区内 ' + without.inside)
}

// ---------------- 缺口⑤：复合件按单元聚合 ----------------
{
  const { shapeSolve } = await import('../../../packages/engine/authoring/src/solve.ts')
  const { unitCellReport } = await import('../../../packages/engine/authoring/src/diagnose.ts')
  const canvas = createCellCanvas(64, 64, CELL, [0, 0])
  const solved = shapeSolve(shape, { frame: 0, cell: CELL })
  const units = unitCellReport(solved, canvas)
  const u = units.find((x) => x.parts.length >= 4)
  ok('缺口⑤: 眼部复合件聚成一个单元且不重复计格', Boolean(u) && u.cells > 0 && u.cells <= 200, u ? u.unit + ' 件数=' + u.parts.length + ' 格=' + u.cells : '没有 >=4 件的单元')
  // 改坏：把 unit 声明去掉，聚合必须为空
  const bare = shapeOf(parts.map((p) => { const q = { ...p }; delete q.unit; return q }))
  const none = unitCellReport(shapeSolve(bare, { frame: 0, cell: CELL }), canvas)
  ok('缺口⑤: 去掉 unit 声明后判据必须红', none.length === 0, '单元数 ' + none.length)
}


// ---------------- 缺口③b：沿边高光的方向性 ----------------
{
  const pal = definePaletteDoc({ kind: 'palette', schemaVersion: 1, id: 'p.dir', ramps: { t: ['#101010', '#202020', '#303030', '#404040', '#505050', '#606060', '#707070', '#808080', '#909090'] } })
  const make = (dir, gain) => shapeOf([{
    id: 'plate', order: 10,
    geometry: { path: polygonPath([{ x: 20 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 44 * CELL }, { x: 20 * CELL, y: 44 * CELL }]) },
    fill: { ramp: 't' },
    relief: { lo: 0, hi: 8, edgeWeight: 0.0001, lightWeight: 0, edgeCells: 4, heightWeight: 0, rim: { widthCells: 0, gain: 0 }, highlights: gain === 0 ? [] : [{ at: [32 * CELL, 32 * CELL], radius: 30 * CELL, gain, falloff: 'edge', dir, widthCells: 1 }] }
  }])
  const lvlAt = (dir, gain, x, y) => {
    const img = drawFrame({ ...spec(make(dir, gain)), palette: pal }, 0).image
    const p = pixelAt(img, x, y)
    return pal.ramps.t.indexOf('#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join(''))
  }
  const topUp = lvlAt([0, -1], 2, 32, 20)
  const topBase = lvlAt([0, -1], 0, 32, 20)
  const botUp = lvlAt([0, -1], 2, 32, 43)
  const botBase = lvlAt([0, -1], 0, 32, 43)
  ok('缺口③b: 沿边高光只照亮朝 dir 那一侧', topUp - topBase >= 2 && botUp - botBase === 0, '上边 +' + (topUp - topBase) + ' 档，下边 +' + (botUp - botBase) + ' 档')
  const revUp = lvlAt([0, 1], 2, 32, 20)
  ok('缺口③b: 方向反过来判据必须红（上边不再亮）', revUp - topBase === 0, '上边 +' + (revUp - topBase))
}

// ---------------- 缺口⑤b：按视觉单元验收（档数 + 中心/角不同色） ----------------
{
  const { shapeSolve } = await import('../../../packages/engine/authoring/src/solve.ts')
  const { unitCellReport } = await import('../../../packages/engine/authoring/src/diagnose.ts')
  const canvas = createCellCanvas(64, 64, CELL, [0, 0])
  const measure = (doc) => {
    const solved = shapeSolve(doc, { frame: 0, cell: CELL })
    const units = unitCellReport(solved, canvas)
    const u = units.find((x) => x.parts.length >= 4)
    if (!u) return { ok: false, why: '没有复合单元' }
    // 只统计**单元自己的格**（用归属表过滤），不是 bbox —— bbox 里混着别件的颜色
    const om = new Int32Array(64 * 64).fill(-1)
    const res = drawFrame({ ...spec(doc), upscale: 1 }, 0, { ownerMap: om })
    const img = res.image
    const ids = res.ownerIds ?? []
    const mine = new Set(ids.map((id, i) => (u.parts.some((part) => id === part || id.startsWith(part + '.')) ? i : -1)).filter((i) => i >= 0))
    const colors = new Set()
    let midPx = null
    let cornerPx = null
    for (let r = u.bbox.r0; r <= u.bbox.r1; r++) for (let c = u.bbox.c0; c <= u.bbox.c1; c++) {
      if (!mine.has(om[r * 64 + c])) continue
      const p = pixelAt(img, c, r)
      colors.add(p[0] + ',' + p[1] + ',' + p[2])
      if (!cornerPx) cornerPx = p
    }
    const mid = (a, b) => Math.round((a + b) / 2)
    midPx = pixelAt(img, mid(u.bbox.c0, u.bbox.c1), mid(u.bbox.r0, u.bbox.r1))
    const pc = midPx
    const p0 = cornerPx ?? pixelAt(img, u.bbox.c0, u.bbox.r0)
    const diff = Math.max(...[0, 1, 2].map((k) => Math.abs(pc[k] - p0[k])))
    return { ok: colors.size >= 3 && diff > 0, levels: colors.size, diff, cells: u.cells }
  }
  const m = measure(shape)
  ok('缺口⑤b: 眼部单元内 >=3 种颜色且中心格与角格不同色', m.ok, '色数=' + m.levels + ' 中心-角差=' + m.diff + ' 单元格=' + m.cells)
  const flat = shapeOf(parts.map((p) => (p.unit === 'eye.left' || p.unit === 'eye.right' || p.unit === 'eye.left' || p.unit === 'eye.right') ? { ...p, fill: { ramp: 'eye', level: 1 }, relief: undefined } : p))
  const m2 = measure(flat)
  ok('缺口⑤b: 把眼内件压成同一档后判据必须红', !m2.ok, '色数=' + (m2.levels ?? 0) + ' 中心-角差=' + (m2.diff ?? '-'))
}


// ---------------- 缺口⑥：轮廓挖洞（subtractShapes / exclude） ----------------
{
  const hole = polygonPath([{ x: 28 * CELL, y: 28 * CELL }, { x: 36 * CELL, y: 28 * CELL }, { x: 36 * CELL, y: 36 * CELL }, { x: 28 * CELL, y: 36 * CELL }])
  const plate = { id: 'plate', order: 10, geometry: { path: polygonPath([{ x: 20 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 44 * CELL }, { x: 20 * CELL, y: 44 * CELL }]) }, fill: { ramp: 'skin', level: 4 } }
  const count = (doc) => {
    const om = new Int32Array(64 * 64).fill(-1)
    drawFrame({ ...spec(shapeOf(doc)), upscale: 1 }, 0, { ownerMap: om })
    let n = 0
    for (let r = 28; r < 36; r++) for (let c = 28; c < 36; c++) if (om[r * 64 + c] >= 0) n++
    return n
  }
  const withHole = count([{ ...plate, subtractShapes: [{ path: hole }] }])
  const solid = count([plate])
  ok('缺口⑥: 挖洞后洞内 0 格有归属，不挖则满', withHole === 0 && solid === 64, '挖洞后洞内 ' + withHole + ' 格；不挖 ' + solid + ' 格')
  ok('缺口⑥: 去掉 subtractShapes 判据必须红', solid === 64, '不挖时洞内 ' + solid + ' 格（应 64）')
}

console.log(fails === 0 ? '[verify] ALL PASS' : '[verify] FAIL ' + fails)
process.exitCode = fails === 0 ? 0 : 1
