/**
 * 跨墨遮挡核实（同一口径）：脸框内「皮肤这块墨在最上面」的占比，从**渲染结果**逐格量。
 * 附「只换墨序」对照。
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { renderSketch, resolveSketch } from '../../../packages/engine/authoring/src/sketch.ts'
import { cellMask } from '../../../packages/engine/authoring/src/rasterize/gridfill.ts'
import { gridCanvas } from '../../../packages/engine/authoring/src/tone/roles.ts'
import { doc } from './sketch-miku.mjs'

const OUT = join(process.cwd(), 'out', 'experiment')
mkdirSync(OUT, { recursive: true })
const canvas = gridCanvas(doc.canvas.width, doc.canvas.height, doc.pitch)
const COLS = canvas.cols
const ROWS = canvas.rows
const face = resolveSketch(doc).parts.find((p) => p.id === 'miku.face')
const faceMask = cellMask(face.polygon, canvas)

function measure(run, label) {
  let inFace = 0
  let skinTop = 0
  const top = new Map()
  for (let i = 0; i < COLS * ROWS; i++) {
    if (faceMask.on[i] !== 1) continue
    inFace++
    const k = run.collect.cellInk[i] || '(无点)'
    top.set(k, (top.get(k) || 0) + 1)
    if (k === 'skin') skinTop++
  }
  const rows = [...top.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + ((100 * v) / inFace).toFixed(1) + '%')
  return { label, inFace, skinTop, ratio: inFace ? skinTop / inFace : 0, top: rows }
}

const A = renderSketch(doc, { outDir: OUT, name: 'occ-partorder', collect: true })
const swapped = { ...doc, inks: [...doc.inks].reverse() }
const B = renderSketch(swapped, { outDir: OUT, name: 'occ-swapped', collect: true })
const mA = measure(A, '部件层序合成（修复后）')
const mB = measure(B, '只把墨序反过来')
const res = { a: mA, b: mB, note: '口径：脸框内逐格看最后落墨的是哪张墨' }
writeFileSync(join(OUT, 'occlusion.json'), JSON.stringify(res, null, 2))
console.log('脸框格数 ' + mA.inFace)
for (const m of [mA, mB]) console.log(m.label + '：皮肤墨在最上面 ' + (m.ratio * 100).toFixed(1) + '%  顶部墨 ' + m.top.join(' / '))
