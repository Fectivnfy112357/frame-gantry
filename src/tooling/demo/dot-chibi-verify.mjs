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

console.log(fails === 0 ? '[verify] ALL PASS' : '[verify] FAIL ' + fails)
process.exitCode = fails === 0 ? 0 : 1
