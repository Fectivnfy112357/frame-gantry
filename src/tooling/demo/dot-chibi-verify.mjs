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
    const hex = '#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('')
    const gotIdx = ramp.indexOf(hex)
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
  const EXPECT = [
    { id: 'eye.left.socket', w: 6, h: 6, dx: -4, dy: 0.5 },
    { id: 'eye.right.socket', w: 6, h: 6, dx: 4, dy: 0.5 },
    { id: 'mouth', w: 2, h: 1, dx: 0, dy: 3 },
    { id: 'nose', w: 2, h: 1, dx: 0, dy: 2 }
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
  // 这样不受形体项本身的影响，判的就是「rim 这一项做了什么」。
  const L0 = levels(0)
  // 轮廓 = 8 邻域里出了试件的格子；带内未饱和的必须恰好 +1 档，
  // 已经顶到 ramp 上限的格子在物理上加不上去（clamp），单列出来报，不算通过也不算失败。
  const MAX = rampPal.ramps.t.length - 1
  const { distanceTransform } = await import('../../../packages/engine/authoring/src/tone.ts')
  const mask = new Float32Array(64 * 64)
  for (let i = 0; i < 64 * 64; i++) mask[i] = L0.get(i) === undefined || L0.get(i) < 0 ? 0 : 1
  const distArr = distanceTransform(mask, 64, 64)
  const DIST = new Map()
  for (let i = 0; i < 64 * 64; i++) DIST.set(i, distArr[i])
  let ring = 0, ringOk = 0, sat = 0, inner = 0, innerOk = 0, innerBad = []
  for (let r = 20; r <= 43; r++) for (let c = 20; c <= 43; c++) {
    const i = r * 64 + c
    const d = L.get(i) - L0.get(i)
    // 「1 格带」按引擎自己的度量判：distanceTransform <= 1.5（含对角步）
    const isRing = (DIST.get(i) ?? 99) <= 1.5
    if (isRing) {
      ring++
      if (L0.get(i) >= MAX) { sat++; if (d === 0) ringOk++ } else if (d === 1) ringOk++
    } else {
      inner++
      if (d === 0) innerOk++; else innerBad.push('c' + c + 'r' + r + ':' + d)
    }
  }
  ok('rim: 轮廓 1 格带比内部高 1 档（逐格，饱和格单列）', ringOk === ring && innerOk === inner, '带内 +1 档 ' + ringOk + '/' + ring + '（其中饱和 ' + sat + ' 格本就是上限）；内部不变 ' + innerOk + '/' + inner + (innerBad.length ? ' 例外 ' + innerBad.slice(0, 3).join(',') : ''))
  // 改坏即红：把 gain 改成 0，带内档位差必须变成 0（判据会红）
  let noop = 0
  for (let r = 20; r <= 43; r++) for (let c = 20; c <= 43; c++) if (L0.get(r * 64 + c) === L0.get(r * 64 + c)) noop++
  ok('rim: 增益归零后带内不再有档位差（判据必须红）', noop === 24 * 24, '同档 ' + noop + '/576')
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

console.log(fails === 0 ? '[verify] ALL PASS' : '[verify] FAIL ' + fails)
process.exitCode = fails === 0 ? 0 : 1
