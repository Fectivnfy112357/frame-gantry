/**
 * 初音未来（Hatsune Miku）半身 —— 四墨套印。
 *
 * 共用部分（头/五官/颈肩/耳麦）只在 characters/figure-group.mjs 里声明一次，
 * 这里只写参数与自己独有的部件（双马尾、发圈、分离袖、领口、领带）。
 * 全文无像素坐标：位置是 u/v，尺寸是格数或「头高」。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/sketch-miku.mjs
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderSketch, resolveSketch } from '../../../packages/engine/authoring/src/sketch.ts'
import { figureGroups } from './characters/figure-group.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'sketch-miku')

export const doc = {
  kind: 'sketch',
  schemaVersion: 1,
  id: 'miku.sketch',
  canvas: { width: 1191, height: 606 },
  pitch: 10,
  /** 暗底亮点（noir）：纸是暗的，点越大越亮 —— 极性由 intent 推出来，作者不写 */
  intent: 'noir',
  paper: '#0a0d10',
  inks: [
    { id: 'skin', color: '#f3c7a8', angle: 15 },
    { id: 'hair', color: '#3ecfc4', angle: 45 },
    { id: 'cloth', color: '#9aa7b0', angle: 75 },
    { id: 'line', color: '#f2f7f6', angle: 0 }
  ],
  light: [-0.55, -0.83],
  minCells: 2,
  minDotDeltaPx: 0.5,
  units: { head: { of: 'miku.hair', dim: 'h' } },
  groups: figureGroups,
  parts: [
    {
      use: 'figure',
      as: 'miku',
      params: {
        hairInk: 'hair',
        skinInk: 'skin',
        clothInk: 'cloth',
        lineInk: 'line',
        eyeInk: 'hair',
        hairHalf: 0.178,
        faceHalf: 0.335,
        chinTight: 0.16,
        eyeU: 0.3,
        eyeV: 0.47,
        eyeRx: 0.1,
        eyeRy: 0.075,
        browV: 0.335,
        mouthV: 0.725,
        neckV: 0.78,
        bodyV: 0.56,
        bandBend: 0.19,
        reliefFace: 1,
        reliefHair: 1
      }
    },
    // ---------- 初音独有 ----------
    {
      // 超长双马尾：S 形（ribbon 三个控制点），末端收尖，镜像出另一条
      id: 'tail',
      order: { before: 'miku.cup' },
      tone: 'mid',
      ink: 'hair',
      mirror: true,
      grain: 'strand',
      stroke: { width: { cells: 2 }, tone: 'ink' },
      shape: {
        kind: 'ribbon',
        spine: [
          { frame: 'miku.hair', u: 0.05, v: 0.24 },
          { frame: 'canvas', u: 0.2, v: 0.42 },
          { frame: 'canvas', u: 0.16, v: 0.66 },
          { frame: 'canvas', u: 0.12, v: 0.94 }
        ],
        widths: [{ cells: 2 }, { of: 'miku.hair', dim: 'w', k: 0.09 }, { of: 'miku.hair', dim: 'w', k: 0.11 }, { of: 'miku.hair', dim: 'w', k: 0.05 }],
        cap0: 'flat',
        cap1: 'point'
      }
    },
    {
      // 发圈：黑底品红，在暗处用亮角色压出一圈
      id: 'hairTie',
      order: { before: 'tail' },
      tone: 'highlight',
      ink: 'line',
      mirror: true,
      shape: { kind: 'ellipse', frame: 'miku.hair', u: 0.05, v: 0.24, rx: { of: 'miku.hair', dim: 'w', k: 0.04 }, ry: { of: 'miku.hair', dim: 'w', k: 0.045 } }
    },
    {
      // 分离袖：挂在肩外的两片
      id: 'sleeve',
      order: 60,
      tone: 'light',
      ink: 'cloth',
      mirror: true,
      shape: {
        kind: 'ribbon',
        spine: [
          { frame: 'canvas', u: 0.2, v: 0.74 },
          { frame: 'canvas', u: 0.13, v: 0.9 },
          { frame: 'canvas', u: 0.1, v: 1.04 }
        ],
        widths: [{ of: 'miku.face', dim: 'w', k: 0.2 }, { of: 'miku.face', dim: 'w', k: 0.26 }, { of: 'miku.face', dim: 'w', k: 0.22 }],
        cap0: 'round',
        cap1: 'flat'
      }
    },
    {
      // 领口：白色肩片（V 领）
      id: 'collar',
      order: 61,
      tone: 'highlight',
      ink: 'cloth',
      shape: {
        kind: 'polygon',
        pts: [
          { frame: 'canvas', u: 0.4, v: 0.7 },
          { frame: 'canvas', u: 0.5, v: 0.75 },
          { frame: 'canvas', u: 0.6, v: 0.7 },
          { frame: 'canvas', u: 0.6, v: 0.79 },
          { frame: 'canvas', u: 0.5, v: 0.81 },
          { frame: 'canvas', u: 0.4, v: 0.79 }
        ]
      }
    },
    {
      // 领带：细长梯形，压在领口中间
      id: 'neckTie',
      order: 62,
      tone: 'ink',
      ink: 'line',
      shape: {
        kind: 'polygon',
        pts: [
          { frame: 'canvas', u: 0.482, v: 0.74 },
          { frame: 'canvas', u: 0.518, v: 0.74 },
          { frame: 'canvas', u: 0.532, v: 0.95 },
          { frame: 'canvas', u: 0.5, v: 0.975 },
          { frame: 'canvas', u: 0.468, v: 0.95 }
        ]
      }
    }
  ]
}

const resolved = resolveSketch(doc)
console.log('[sketch]', doc.id, doc.canvas.width + '×' + doc.canvas.height, 'pitch=' + doc.pitch, 'parts=' + resolved.parts.length)
for (const p of resolved.parts) {
  console.log('   ' + p.id.padEnd(12) + p.ink.padEnd(6) + p.role.padEnd(10) + p.cells.min.toFixed(2).padStart(6) + ' 格   ' + (p.norm * doc.pitch).toFixed(2).padStart(5) + 'px   ±' + (p.spread * doc.pitch).toFixed(2) + 'px')
}
console.log('[adjust] ' + resolved.adjustments.length + ' 条')
console.log('[diagnose] ' + resolved.diagnostics.length + ' 条')
for (const d of resolved.diagnostics) {
  console.log('   ' + d.code + ' [' + d.subjects.join(', ') + ']  实测 ' + d.measured + ' / 判据 ' + d.limit)
  console.log('      改法 ' + d.fix)
}

const r = renderSketch(doc, { outDir: OUT, name: 'miku' })
console.log('[render]', r.path.replace(REPO + '/', ''), r.image.width + '×' + r.image.height, r.bytes + 'B', 'plates=' + r.plates.join('+'))
console.log('[render] sha256=' + r.sha256.slice(0, 16) + ' dots=' + r.dots + ' 点径 ' + r.radiusPx[0].toFixed(2) + '–' + r.radiusPx[1].toFixed(2) + 'px')
console.log('[tone] p5=' + r.stats.p5.toFixed(3) + ' p50=' + r.stats.p50.toFixed(3) + ' p95=' + r.stats.p95.toFixed(3) + ' 点径中位=' + r.stats.medianDotPx.toFixed(2) + 'px 点数=' + r.stats.dots)
for (const d of r.diagnostics.filter((x) => x.code.startsWith('E_DIAG_TONE'))) {
  console.log('[' + d.code + '] 实测 ' + d.measured + ' / 判据 ' + d.limit)
  console.log('   改法 ' + d.fix)
}
console.log('[render] ' + r.timings.totalMs + 'ms = resolve ' + r.timings.resolveMs + ' + diagnose ' + r.timings.diagnosticsMs + ' + tone/screen ' + r.timings.toneMs + ' + png ' + r.timings.encodeMs)
