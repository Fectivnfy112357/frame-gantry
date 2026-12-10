/**
 * 洛天依（Luo Tianyi）半身 —— 四墨套印。
 *
 * 与初音共用同一个部件组（characters/figure-group.mjs），这里只写参数与独有部件：
 * 束鬓、环形辫（椭圆减**内联**椭圆，不再造一件假「洞」）、下双马尾、交领、碧玉。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/sketch-luotianyi.mjs
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderSketch, resolveSketch } from '../../../packages/engine/authoring/src/sketch.ts'
import { figureGroups } from './characters/figure-group.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'sketch-luotianyi')

export const doc = {
  kind: 'sketch',
  schemaVersion: 1,
  id: 'luotianyi.sketch',
  canvas: { width: 1191, height: 606 },
  pitch: 10,
  paper: '#f7f8fb',
  inks: [
    { id: 'skin', color: '#f4cdb6', angle: 15 },
    { id: 'hair', color: '#b9c3cd', angle: 45 },
    { id: 'eye', color: '#4a9a64', angle: 30 },
    { id: 'cloth', color: '#66ccff', angle: 75 },
    { id: 'line', color: '#0e1420', angle: 0, radius: { min: 0, max: 0.36 } }
  ],
  light: [-0.55, -0.83],
  minCells: 2,
  minDotDeltaPx: 0.5,
  units: { head: { of: 'tianyi.hair', dim: 'h' } },
  groups: figureGroups,
  parts: [
    {
      use: 'figure',
      as: 'tianyi',
      params: {
        hairInk: 'hair',
        skinInk: 'skin',
        clothInk: 'cloth',
        lineInk: 'line',
        eyeInk: 'eye',
        hairHalf: 0.176,
        faceHalf: 0.33,
        chinTight: 0.17,
        eyeU: 0.3,
        eyeV: 0.47,
        eyeRx: 0.095,
        eyeRy: 0.072,
        browV: 0.325,
        browBend: -0.03,
        mouthV: 0.73,
        bodyV: 0.56,
        bandBend: 0.17,
        reliefFace: 3.2,
        reliefHair: 2.2
      }
    },
    // ---------- 天依独有 ----------
    {
      // 环形辫：一个椭圆减掉**内联**椭圆 → 真正的环，没有「洞」这件假部件
      id: 'braid',
      order: { before: 'tianyi.cup' },
      tone: 'mid',
      ink: 'hair',
      mirror: true,
      stroke: { width: { cells: 2 }, tone: 'ink' },
      subtract: [
        { kind: 'ellipse', frame: 'tianyi.hair', u: 0.085, v: 0.24, rx: { of: 'tianyi.hair', dim: 'w', k: 0.052 }, ry: { of: 'tianyi.hair', dim: 'w', k: 0.052 } }
      ],
      shape: {
        kind: 'ellipse',
        frame: 'tianyi.hair',
        u: 0.085,
        v: 0.24,
        rx: { of: 'tianyi.hair', dim: 'w', k: 0.098 },
        ry: { of: 'tianyi.hair', dim: 'w', k: 0.098 }
      }
    },
    {
      // 束鬓：从鬓角垂到下颌的一束（ribbon 三点，向内收）
      id: 'sidelock',
      order: { after: 'tianyi.face' },
      tone: 'mid',
      ink: 'hair',
      mirror: true,
      relief: 1.4,
      stroke: { width: { cells: 2 }, tone: 'ink' },
      shape: {
        kind: 'ribbon',
        spine: [
          { frame: 'tianyi.face', u: 0.04, v: 0.14 },
          { frame: 'tianyi.face', u: 0.02, v: 0.45 },
          { frame: 'tianyi.face', u: 0.03, v: 0.72 }
        ],
        widths: [{ of: 'tianyi.face', dim: 'w', k: 0.1 }, { of: 'tianyi.face', dim: 'w', k: 0.12 }, { cells: 2 }],
        cap0: 'round',
        cap1: 'point'
      }
    },
    {
      // 下双马尾：从耳后往下，比初音短
      id: 'tail',
      order: { before: 'tianyi.cup' },
      tone: 'mid',
      ink: 'hair',
      mirror: true,
      relief: 1.4,
      stroke: { width: { cells: 2 }, tone: 'ink' },
      shape: {
        kind: 'ribbon',
        spine: [
          { frame: 'tianyi.hair', u: 0.04, v: 0.58 },
          { frame: 'canvas', u: 0.14, v: 0.74 },
          { frame: 'canvas', u: 0.12, v: 0.95 }
        ],
        widths: [{ cells: 2 }, { of: 'tianyi.hair', dim: 'w', k: 0.1 }, { of: 'tianyi.hair', dim: 'w', k: 0.07 }],
        cap0: 'flat',
        cap1: 'point'
      }
    },
    {
      // 中国风交领：两片 V 领
      id: 'collarL',
      order: 61,
      tone: 'highlight',
      ink: 'cloth',
      shape: {
        kind: 'polygon',
        pts: [
          { frame: 'canvas', u: 0.5, v: 0.71 },
          { frame: 'canvas', u: 0.62, v: 0.67 },
          { frame: 'canvas', u: 0.66, v: 0.85 },
          { frame: 'canvas', u: 0.5, v: 0.8 }
        ]
      }
    },
    {
      id: 'collarR',
      order: 62,
      tone: 'highlight',
      ink: 'cloth',
      shape: {
        kind: 'polygon',
        pts: [
          { frame: 'canvas', u: 0.5, v: 0.71 },
          { frame: 'canvas', u: 0.38, v: 0.67 },
          { frame: 'canvas', u: 0.34, v: 0.85 },
          { frame: 'canvas', u: 0.5, v: 0.8 }
        ]
      }
    },
    {
      // 项部碧玉：一颗亮点（深色墨在浅纸上，用 highlight 角色 = 几乎没有点）
      id: 'jade',
      order: 63,
      tone: 'highlight',
      ink: 'eye',
      shape: { kind: 'ellipse', frame: 'canvas', u: 0.5, v: 0.765, rx: { cells: 2 }, ry: { cells: 2 } }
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

const r = renderSketch(doc, { outDir: OUT, name: 'luotianyi' })
console.log('[render]', r.path.replace(REPO + '/', ''), r.image.width + '×' + r.image.height, r.bytes + 'B', 'plates=' + r.plates.join('+'))
console.log('[render] sha256=' + r.sha256.slice(0, 16) + ' dots=' + r.dots + ' 点径 ' + r.radiusPx[0].toFixed(2) + '–' + r.radiusPx[1].toFixed(2) + 'px')
console.log('[render] ' + r.timings.totalMs + 'ms = resolve ' + r.timings.resolveMs + ' + diagnose ' + r.timings.diagnosticsMs + ' + tone/screen ' + r.timings.toneMs + ' + png ' + r.timings.encodeMs)
