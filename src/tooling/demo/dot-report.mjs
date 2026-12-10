/**
 * 逐格对照诊断：引擎从作者声明算出的每格颜色 vs 答案色场，按部件归类。
 *
 * 归属（每格属于哪个部件）由 drawFrame 的 ownerMap 给出——它与成像走同一次落色判定，
 * 不存在第二份呈现逻辑。
 *
 * 用法：node --experimental-strip-types src/tooling/demo/dot-report.mjs <cells.json> [outPng]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { drawFrame } from '../../../packages/sdk/api/src/authoring.ts'
import { encodePng } from '../../../packages/engine/authoring/src/rasterize/png.ts'
import { parseHex } from '../../../packages/engine/authoring/src/shading/palette.ts'
process.env.NO_RUN = '1'
const { shape, palette, S } = await import('./dot-chibi.mjs')

const cellsPath = process.argv[2]
const outPng = process.argv[3]
if (!cellsPath) {
  console.error('usage: dot-report.mjs <cells.json> [outPng]')
  process.exit(2)
}
const CELL = S / 64
const doc = JSON.parse(readFileSync(cellsPath, 'utf8'))
const ans = doc.cells // [row][col] = { on, rgb, hex, cover }
const bgHex = doc.meta.bg
const bg = parseHex(bgHex)

const ownerMap = new Int32Array(64 * 64).fill(-1)
const res = drawFrame({ id: 'r', canvas: { width: S, height: S }, cell: CELL, shape, palette, background: bgHex, durationFrames: 1, upscale: 1 }, 0, { ownerMap })
const img = res.image
const ids = res.ownerIds ?? []
const px = (i) => [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]]

// 引擎格：owner>=0 视为有墨；颜色取该格像素
const eng = new Array(64 * 64).fill(null)
for (let i = 0; i < 64 * 64; i++) {
  if (ownerMap[i] < 0) continue
  eng[i] = { owner: ownerMap[i], rgb: px(i) }
}

// ---------- 全局口径 ----------
let both = 0, onlyEng = 0, onlyAns = 0
for (let r = 0; r < 64; r++) {
  for (let c = 0; c < 64; c++) {
    const i = r * 64 + c
    const e = eng[i] !== null
    const a = ans[r][c].on
    if (e && a) both++
    else if (e && !a) onlyEng++
    else if (!e && a) onlyAns++
  }
}
const iou = both / (both + onlyEng + onlyAns)
let exact = 0, near = 0, colorSum = 0, colorMax = 0, colorN = 0
for (let i = 0; i < 64 * 64; i++) {
  if (!eng[i]) continue
  const r = (i / 64) | 0, c = i % 64
  if (!ans[r][c].on) continue
  const d = Math.max(...[0, 1, 2].map((k) => Math.abs(eng[i].rgb[k] - ans[r][c].rgb[k])))
  if (d === 0) exact++
  if (d <= 8) near++
  colorSum += d
  if (d > colorMax) colorMax = d
  colorN++
}
// 第二个取样点：768 成品图（有 present 时）按格中心取样，同一组数
{
  const spec768 = { ...{ id: 'p', canvas: { width: S, height: S }, cell: CELL, shape, palette, background: bgHex, durationFrames: 1, upscale: 12 }, present: { mode: 'square', gap: 1, gradient: { normal: [0, -1] } } }
  const img768 = drawFrame(spec768, 0).image
  const isBg768 = (q) => Math.abs(q[0] - bg.r) + Math.abs(q[1] - bg.g) + Math.abs(q[2] - bg.b) < 10
  const px768 = (x, y) => { const i = (y * img768.width + x) * 4; return [img768.data[i], img768.data[i + 1], img768.data[i + 2]] }
  let b2 = 0, o2 = 0, a2 = 0, n2 = 0, x2 = 0, s2 = 0, m2 = 0
  const cs2 = new Set()
  for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
    const q = px768(c * 12 + 6, r * 12 + 6)
    const e2 = !isBg768(q)
    const cell = ans[r][c]
    if (e2 && cell.on) {
      b2++
      cs2.add(q.join(','))
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(q[k] - cell.rgb[k])))
      if (d === 0) x2++
      if (d <= 8) n2++
      s2 += d
      if (d > m2) m2 = d
    } else if (e2 && !cell.on) o2++
    else if (!e2 && cell.on) a2++
  }
  console.log('[取样点②] 768 成品图格中心：IoU=' + (b2 / (b2 + o2 + a2)).toFixed(3) + ' 完全相同=' + x2 + ' 容差<=8=' + n2 + '/' + b2 + ' 平均Δ=' + (b2 ? (s2 / b2).toFixed(1) : '-') + ' 最大Δ=' + m2 + ' 颜色=' + cs2.size + '（只引擎 ' + o2 + ' 只答案 ' + a2 + '）')
}

console.log('=== 全局（取样点①：64×64 格图每格 1 像素）===')
console.log('覆盖 IoU=' + iou.toFixed(3) + '（共同 ' + both + '，只引擎 ' + onlyEng + '，只答案 ' + onlyAns + '）')
const colorSet = new Set()
for (let i = 0; i < 64 * 64; i++) { if (!eng[i]) continue; colorSet.add(eng[i].rgb.join(',')) }
console.log('同时有墨的格 ' + colorN + '：完全相同 ' + exact + '，容差<=8 ' + near + '，平均通道差 ' + (colorSum / colorN).toFixed(1) + '，最大 ' + colorMax)
console.log('整图颜色种数 ' + colorSet.size + '（口径：64×64 格图每格取 1 像素 = 格中心；有墨判定不限色，只按归属表）')

// ---------- 按部件 ----------
const byOwner = new Map()
for (let i = 0; i < 64 * 64; i++) {
  if (!eng[i]) continue
  const e = eng[i]
  const r = (i / 64) | 0, c = i % 64
  const k = e.owner
  if (!byOwner.has(k)) byOwner.set(k, { cells: 0, ansOn: 0, dsum: 0, dmax: 0 })
  const rec = byOwner.get(k)
  rec.cells++
  if (ans[r][c].on) {
    rec.ansOn++
    const d = Math.max(...[0, 1, 2].map((x) => Math.abs(e.rgb[x] - ans[r][c].rgb[x])))
    rec.dsum += d
    if (d > rec.dmax) rec.dmax = d
  }
}

const classify = (cells, ansOn, dmean) => {
  const extra = cells - ansOn
  if (cells <= 8) return '细节密度'
  if (extra / cells > 0.25) return '形体覆盖'
  if (ansOn > 0 && dmean > 12) return '明暗取色'
  return '基本对齐'
}
const rows = [...byOwner.entries()].map(([k, v]) => {
  const dmean = v.ansOn ? v.dsum / v.ansOn : 0
  return { id: ids[k] ?? '#' + k, cells: v.cells, ansOn: v.ansOn, extra: v.cells - v.ansOn, dmean, dmax: v.dmax, cls: classify(v.cells, v.ansOn, dmean) }
}).sort((a, b) => b.cells - a.cells)

const pad = (s, n) => String(s).padEnd(n)
const num = (v, n) => String(v).padStart(n)
console.log('=== 按部件（按占格排序）===')
console.log(pad('部件', 22) + num('格', 5) + num('答案有墨', 8) + num('多占', 6) + num('平均Δ', 7) + num('最大Δ', 7) + '  归类')
for (const r of rows) {
  if (r.cells === 0) continue
  console.log(pad(r.id, 22) + num(r.cells, 5) + num(r.ansOn, 8) + num(r.extra, 6) + num(r.dmean.toFixed(1), 7) + num(r.dmax, 7) + '  ' + r.cls)
}
const tally = new Map()
for (const r of rows) tally.set(r.cls, (tally.get(r.cls) ?? 0) + 1)
console.log('归类小计：' + [...tally.entries()].map(([k, v]) => k + ' ' + v + ' 件').join('，'))

// ---------- 差异图：引擎 / 答案 / 差异 ----------
if (outPng) {
  const W = 64 * 3
  const out = new PNG({ width: W * 12, height: 64 * 12 })
  for (let r = 0; r < 64; r++) {
    for (let c = 0; c < 64; c++) {
      const i = r * 64 + c
      const e = eng[i] ? eng[i].rgb : [bg.r, bg.g, bg.b]
      const a = ans[r][c].on ? ans[r][c].rgb : [bg.r, bg.g, bg.b]
      const d = eng[i] && ans[r][c].on ? Math.max(...[0, 1, 2].map((k) => Math.abs(eng[i].rgb[k] - ans[r][c].rgb[k]))) : -1
      const cls = !eng[i] && ans[r][c].on ? [255, 60, 60] : eng[i] && !ans[r][c].on ? [60, 160, 255] : d > 12 ? [255, 220, 0] : d > 8 ? [120, 200, 120] : [bg.r, bg.g, bg.b]
      for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 12; x++) {
          const put = (col, ox) => {
            const di = ((r * 12 + y) * out.width + (c + ox) * 12 + x) * 4
            out.data[di] = col[0]; out.data[di + 1] = col[1]; out.data[di + 2] = col[2]; out.data[di + 3] = 255
          }
          put(e, 0)
          put(a, 64)
          put(eng[i] && ans[r][c].on ? [e[0], e[1], e[2]] : cls, 128)
        }
      }
    }
  }
  // 第三格叠差异色：有墨且差>12 涂黄，只引擎涂蓝，只答案涂红
  for (let r = 0; r < 64; r++) {
    for (let c = 0; c < 64; c++) {
      const i = r * 64 + c
      const e = eng[i] ? eng[i].rgb : [bg.r, bg.g, bg.b]
      const a = ans[r][c].on ? ans[r][c].rgb : [bg.r, bg.g, bg.b]
      let col = [e[0], e[1], e[2]]
      if (eng[i] && ans[r][c].on) {
        const d = Math.max(...[0, 1, 2].map((k) => Math.abs(eng[i].rgb[k] - ans[r][c].rgb[k])))
        if (d > 12) col = [255, 220, 0]
        else if (d > 8) col = [120, 200, 120]
      } else if (eng[i] && !ans[r][c].on) col = [60, 160, 255]
      else if (!eng[i] && ans[r][c].on) col = [255, 60, 60]
      for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
        const di = ((r * 12 + y) * out.width + (128 + c) * 12 + x) * 4
        out.data[di] = col[0]; out.data[di + 1] = col[1]; out.data[di + 2] = col[2]; out.data[di + 3] = 255
      }
    }
  }
  writeFileSync(outPng, encodePng({ width: out.width, height: out.height, data: out.data }))
  console.log('[diff] ' + outPng + '（左=引擎 中=答案 右=差异：黄=取色差>12 绿=8..12 蓝=多占 红=漏画）')
}

