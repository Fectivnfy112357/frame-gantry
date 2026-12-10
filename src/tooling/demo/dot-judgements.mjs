/**
 * 颜色三条判据 + 与答案的并排对照图。
 * 用法：node --experimental-strip-types src/tooling/demo/dot-judgements.mjs <cells.json> <outDir>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { drawFrame } from '../../../packages/sdk/api/src/authoring.ts'
import { encodePng } from '../../../packages/engine/authoring/src/rasterize/png.ts'
process.env.NO_RUN = '1'
const { shape, palette, S } = await import('./dot-chibi.mjs')

const cellsPath = process.argv[2]
const outDir = process.argv[3] ?? 'out/demo/dot-chibi'
const CELL = S / 64
let fails = 0
const ok = (name, cond, detail) => { if (!cond) fails++; console.log((cond ? '  PASS ' : '  FAIL ') + name + (detail ? '  ' + detail : '')) }

const specs = (extra = {}) => ({ id: 'j', canvas: { width: S, height: S }, cell: CELL, shape, palette, background: '#0b0f14', durationFrames: 1, upscale: 1, ...extra })
const render = (extra) => {
  const om = new Int32Array(64 * 64).fill(-1)
  const r = drawFrame(specs(extra), 0, { ownerMap: om })
  return { img: r.image, om, ids: r.ownerIds ?? [] }
}
const hexOf = (p) => '#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('')
const px = (img, i) => [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]]
const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]
const hue = (p) => {
  const r = p[0] / 255, g = p[1] / 255, b = p[2] / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  if (d === 0) return -1
  let h
  if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
  else if (mx === g) h = ((b - r) / d + 2) / 6
  else h = ((r - g) / d + 4) / 6
  return h * 360
}
const sat = (p) => { const mx = Math.max(...p), mn = Math.min(...p); return mx === 0 ? 0 : (mx - mn) / mx }

const base = render()
const bg = [0x0b, 0x0f, 0x14]
const isBg = (p) => p[0] === bg[0] && p[1] === bg[1] && p[2] === bg[2]

// 判据①：整图颜色种数
const colors = new Set()
for (let i = 0; i < 64 * 64; i++) { const p = px(base.img, i); if (!isBg(p)) colors.add(p.join(',')) }
ok('判据①: 整图不同颜色种数 >= 200', colors.size >= 200, '实测 ' + colors.size + ' 种')
// 改坏：把色带压成一个色标（两档同色）后必须红
// 改坏：所有色带压成同一个单色标（色相多样性消失）
const flatPal = { ...palette, ramps: Object.fromEntries(Object.entries(palette.ramps).map(([k, v]) => [k, [v[0], v[0]]])) }
const flat = drawFrame({ ...specs(), palette: flatPal }, 0).image
const flatColors = new Set()
for (let i = 0; i < 64 * 64; i++) { const p = px(flat, i); if (!isBg(p)) flatColors.add(p.join(',')) }
ok('判据①: 色带压成单色标后必须红', flatColors.size < 200, '实测 ' + flatColors.size + ' 种')

// 判据②：同一部件内色相跨度（头发）
{
  const hues = []
  for (let i = 0; i < 64 * 64; i++) {
    const id = base.ids[base.om[i]] ?? ''
    if (!id.startsWith('hair.back')) continue
    const h = hue(px(base.img, i))
    if (h >= 0) hues.push(h)
  }
  const lo = Math.min(...hues), hi = Math.max(...hues)
  ok('判据②: 头发内部色相跨度 >= 25 度', hues.length > 0 && hi - lo >= 25, '跨度 ' + (hi - lo).toFixed(1) + ' 度（' + lo.toFixed(0) + '..' + hi.toFixed(0) + '，' + hues.length + ' 格）')
  const flatHues = []
  for (let i = 0; i < 64 * 64; i++) {
    const id = base.ids[base.om[i]] ?? ''
    if (!id.startsWith('hair.back')) continue
    const h = hue(px(flat, i))
    if (h >= 0) flatHues.push(h)
  }
  const flo = Math.min(...flatHues), fhi = Math.max(...flatHues)
  ok('判据②: 单色标时色相跨度必须塌掉', flatHues.length === 0 || fhi - flo < 25, '跨度 ' + (fhi - flo).toFixed(1) + ' 度')
}

// 判据③：指定颜色区域出现（发带=红、饰边=棕金、围裙/亮线=近白）
{
  const all = []
  for (let i = 0; i < 64 * 64; i++) { const p = px(base.img, i); if (!isBg(p)) all.push(p) }
  const red = all.filter((p) => { const h = hue(p); return (h >= 335 || h <= 12) && sat(p) > 0.45 })
  const gold = all.filter((p) => { const h = hue(p); return h > 25 && h <= 55 && sat(p) > 0.45 && lum(p) < 200 })
  const white = all.filter((p) => sat(p) < 0.12 && lum(p) > 210)
  ok('判据③: 发带红区出现（>=8 格）', red.length >= 8, red.length + ' 格')
  ok('判据③: 棕金饰边出现（>=4 格）', gold.length >= 4, gold.length + ' 格')
  ok('判据③: 近白区（围裙/亮线）出现（>=20 格）', white.length >= 20, white.length + ' 格')
  const noRed = drawFrame({ ...specs(), shape: { ...shape, parts: shape.parts.filter((p) => !['hair.band', 'blush.left', 'blush.right', 'mouth'].includes(p.id)) } }, 0).image
  const red2 = []
  for (let i = 0; i < 64 * 64; i++) { const p = px(noRed, i); if (isBg(p)) continue; const h = hue(p); if ((h >= 335 || h <= 12) && sat(p) > 0.45) red2.push(p) }
  ok('判据③: 删掉发带后红区必须塌掉', red2.length < 8, red2.length + ' 格')
}

// 并排对照图：左=引擎 右=答案
{
  const doc = JSON.parse(readFileSync(cellsPath, 'utf8'))
  const out = new PNG({ width: 64 * 2 * 6, height: 64 * 6 })
  for (let r = 0; r < 64; r++) for (let c = 0; c < 64; c++) {
    const e = px(base.img, r * 64 + c)
    const cell = doc.cells[r][c]
    const a = cell.on ? cell.rgb : bg
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
      let di = ((r * 6 + y) * out.width + c * 6 + x) * 4
      out.data[di] = e[0]; out.data[di + 1] = e[1]; out.data[di + 2] = e[2]; out.data[di + 3] = 255
      di = ((r * 6 + y) * out.width + (64 + c) * 6 + x) * 4
      out.data[di] = a[0]; out.data[di + 1] = a[1]; out.data[di + 2] = a[2]; out.data[di + 3] = 255
    }
  }
  const p = join(outDir, '..', 'compare-ref.png')
  writeFileSync(p, encodePng({ width: out.width, height: out.height, data: out.data }))
  const { createHash } = await import('node:crypto')
  const buf = readFileSync(p)
  console.log('[compare] ' + p + ' ' + buf.length + 'B sha256=' + createHash('sha256').update(buf).digest('hex').slice(0, 16) + ' mtime=' + new Date().toISOString())
}
console.log(fails === 0 ? '[judge] ALL PASS' : '[judge] FAIL ' + fails)
process.exitCode = fails === 0 ? 0 : 1

