/**
 * 实测 2/2：洛天依（Luo Tianyi）半身。设定取自萌娘百科：
 *   灰发、绿瞳、环形辫、束鬓、下双马尾、项部配碧玉、中国风领（水波纹）、耳机、代表色天依蓝。
 * 全文无像素坐标。
 *
 * 与初音那份文档的骨架是同一套（画布、头部剖面、五官、颈肩比例都照抄再改数值）——
 * 这正是「缺可复用部件组 / 跨文档 include」的证据：只能复制粘贴。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/sketch-luotianyi.mjs
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderSketch, resolveSketch } from '../../../packages/engine/authoring/src/sketch.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'sketch-luotianyi')

const canvas = { width: 1191, height: 606 }
const screen = {
  kind: 'halftone',
  pitch: 10,
  angle: 0,
  dotShape: 'round',
  regions: [{ id: 'region.night', ground: '#070a10', ink: '#eef2f6', radius: { min: 0, max: 0.42 }, mapping: 'ink', polarity: 'screen' }]
}

const parts = [
  {
    id: 'hair.back',
    order: 10,
    tone: 'mid',
    stroke: { width: { cells: 2 }, tone: 'ink' },
    shape: {
      kind: 'profile',
      frame: 'canvas',
      center: 0.5,
      ridge: [[0.05, 0.05], [0.09, 0.12], [0.15, 0.158], [0.3, 0.172], [0.46, 0.172], [0.56, 0.162], [0.64, 0.14]]
    }
  },
  {
    id: 'face',
    order: 20,
    tone: 'light',
    shape: {
      kind: 'profile',
      frame: 'hair.back',
      center: 0.5,
      ridge: [[0.12, 0.2], [0.18, 0.32], [0.28, 0.365], [0.44, 0.375], [0.58, 0.36], [0.68, 0.315], [0.78, 0.22], [0.82, 0.09]]
    }
  },
  {
    // 齐刘海：下缘几乎是平的，只有中间一个小凹（中分）
    id: 'hair.bang',
    order: 30,
    tone: 'mid',
    shape: {
      kind: 'polygon',
      pts: [
        { frame: 'face', u: 0.0, v: 0.0 },
        { frame: 'face', u: 1.0, v: 0.0 },
        { frame: 'face', u: 1.0, v: 0.2 },
        { frame: 'face', u: 0.62, v: 0.235 },
        { frame: 'face', u: 0.5, v: 0.18 },
        { frame: 'face', u: 0.38, v: 0.235 },
        { frame: 'face', u: 0.0, v: 0.2 }
      ]
    }
  },
  {
    // 束鬓：从鬓角垂到下颌的两束（镜像），用旋转的 profile
    id: 'hair.sidelock',
    order: 35,
    tone: 'mid',
    mirror: true,
    rotate: { about: { frame: 'face', u: 0.06, v: 0.16 }, deg: 7 },
    stroke: { width: { cells: 2 }, tone: 'ink' },
    shape: {
      kind: 'profile',
      frame: 'face',
      center: 0.03,
      ridge: [[0.14, 0.01], [0.22, 0.05], [0.4, 0.07], [0.6, 0.065], [0.78, 0.04], [0.9, 0.008]]
    }
  },
  {
    // 环形辫：椭圆减椭圆 = 一个环。洞用 ink 角色画（暗底上几乎没有点），
    // 环用 subtract 把它挖掉 —— 布尔差在网点上的真实用例。
    id: 'braid.hole',
    order: 36,
    tone: 'ink',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'hair.back', u: 0.08, v: 0.26, rx: { of: 'hair.back', dim: 'w', k: 0.055 }, ry: { of: 'hair.back', dim: 'w', k: 0.055 } }
  },
  {
    id: 'braid.ring',
    order: 37,
    tone: 'mid',
    mirror: true,
    subtract: ['braid.hole'],
    stroke: { width: { cells: 2 }, tone: 'ink' },
    shape: { kind: 'ellipse', frame: 'hair.back', u: 0.08, v: 0.26, rx: { of: 'hair.back', dim: 'w', k: 0.098 }, ry: { of: 'hair.back', dim: 'w', k: 0.098 } }
  },
  {
    // 下双马尾：从耳后往下，比初音短、往内收一点
    id: 'hair.tail',
    order: 50,
    tone: 'mid',
    mirror: true,
    rotate: { about: { frame: 'hair.back', u: 0.03, v: 0.6 }, deg: 8 },
    stroke: { width: { cells: 2 }, tone: 'ink' },
    shape: {
      kind: 'profile',
      frame: 'hair.back',
      center: 0.02,
      ridge: [[0.5, 0.01], [0.6, 0.06], [0.8, 0.095], [1.05, 0.1], [1.3, 0.07], [1.5, 0.012]]
    }
  },
  {
    id: 'neck',
    order: 15,
    tone: 'shadow',
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.5, v: 0.78 },
      to: { frame: 'canvas', u: 0.5, v: 0.68 },
      w0: { of: 'face', dim: 'w', k: 0.33 },
      w1: { of: 'face', dim: 'w', k: 0.4 },
      cap0: 'flat',
      cap1: 'flat'
    }
  },
  {
    id: 'body',
    order: 7,
    tone: 'mid',
    shape: {
      kind: 'taper',
      from: { frame: 'canvas', u: 0.5, v: 0.55 },
      to: { frame: 'canvas', u: 0.5, v: 1.04 },
      w0: { of: 'face', dim: 'w', k: 0.66 },
      w1: { of: 'canvas', dim: 'w', k: 0.98 },
      cap0: 'flat',
      cap1: 'flat'
    }
  },
  {
    id: 'eye.white',
    order: 21,
    tone: 'highlight',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.31, v: 0.46, rx: { of: 'face', dim: 'w', k: 0.105 }, ry: { of: 'face', dim: 'h', k: 0.082 } }
  },
  {
    // 绿瞳：虹膜用 mid，瞳孔用 ink
    id: 'eye.iris',
    order: 22,
    tone: 'mid',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.31, v: 0.47, rx: { of: 'face', dim: 'w', k: 0.058 }, ry: { of: 'face', dim: 'h', k: 0.07 } }
  },
  {
    id: 'eye.pupil',
    order: 23,
    tone: 'ink',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.31, v: 0.48, rx: { of: 'face', dim: 'w', k: 0.026 }, ry: { of: 'face', dim: 'w', k: 0.026 } }
  },
  {
    id: 'eye.lash',
    order: 24,
    tone: 'ink',
    mirror: true,
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.19, v: 0.42 },
      to: { frame: 'face', u: 0.43, v: 0.41 },
      w0: { cells: 2 },
      w1: { cells: 2 },
      cap0: 'round',
      cap1: 'point'
    }
  },
  {
    id: 'eye.glint',
    order: 25,
    tone: 'highlight',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.295, v: 0.47, rx: { of: 'face', dim: 'w', k: 0.018 }, ry: { of: 'face', dim: 'w', k: 0.018 } }
  },
  {
    // 平眉（天依不是吊眼）
    id: 'brow',
    order: 26,
    tone: 'ink',
    mirror: true,
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.18, v: 0.325 },
      to: { frame: 'face', u: 0.42, v: 0.318 },
      w0: { cells: 2 },
      w1: { cells: 2 },
      bend: -0.04,
      cap0: 'round',
      cap1: 'round'
    }
  },
  {
    id: 'nose',
    order: 27,
    tone: 'shadow',
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.5, v: 0.58 },
      to: { frame: 'face', u: 0.5, v: 0.64 },
      w0: { cells: 1 },
      w1: { cells: 1 },
      cap0: 'round',
      cap1: 'flat'
    }
  },
  {
    id: 'mouth',
    order: 28,
    tone: 'ink',
    clipTo: 'face',
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.44, v: 0.72 },
      to: { frame: 'face', u: 0.56, v: 0.72 },
      w0: { cells: 2 },
      w1: { cells: 2 },
      bend: -0.1,
      cap0: 'round',
      cap1: 'round'
    }
  },
  {
    // 中国风交领：V 字领 + 一条斜襟
    id: 'collar.left',
    order: 41,
    tone: 'light',
    shape: {
      kind: 'polygon',
      pts: [
        { frame: 'canvas', u: 0.5, v: 0.7 },
        { frame: 'canvas', u: 0.62, v: 0.66 },
        { frame: 'canvas', u: 0.66, v: 0.85 },
        { frame: 'canvas', u: 0.5, v: 0.79 }
      ]
    }
  },
  {
    id: 'collar.right',
    order: 42,
    tone: 'light',
    shape: {
      kind: 'polygon',
      pts: [
        { frame: 'canvas', u: 0.5, v: 0.7 },
        { frame: 'canvas', u: 0.38, v: 0.66 },
        { frame: 'canvas', u: 0.34, v: 0.85 },
        { frame: 'canvas', u: 0.5, v: 0.79 }
      ]
    }
  },
  {
    // 项部配碧玉：一颗亮点 + 描边
    id: 'jade',
    order: 45,
    tone: 'highlight',
    shape: { kind: 'ellipse', frame: 'canvas', u: 0.5, v: 0.755, rx: { cells: 2 }, ry: { cells: 2 } }
  },
  {
    id: 'headset.cup',
    order: 53,
    tone: 'ink',
    mirror: true,
    shape: {
      kind: 'rrect',
      frame: 'hair.back',
      u: 0.07,
      v: 0.44,
      w: { of: 'hair.back', dim: 'w', k: 0.1 },
      h: { of: 'hair.back', dim: 'h', k: 0.12 },
      r: { cells: 1 }
    }
  }
]

const doc = {
  kind: 'sketch',
  schemaVersion: 1,
  id: 'luotianyi.sketch',
  canvas,
  light: [-0.55, -0.83],
  screen,
  minCells: 2,
  minDotDeltaPx: 0.5,
  units: { head: { of: 'hair.back', dim: 'h' } },
  baseTone: 0,
  parts
}

const resolved = resolveSketch(doc)
console.log('[sketch]', doc.id, canvas.width + '×' + canvas.height, 'pitch=' + screen.pitch, 'parts=' + resolved.parts.length)
for (const p of resolved.parts) {
  console.log('   ' + p.id.padEnd(13) + p.role.padEnd(10) + p.cells.min.toFixed(2).padStart(6) + ' 格   ' + (p.norm * screen.pitch).toFixed(2).padStart(5) + 'px   ±' + (p.spread * screen.pitch).toFixed(2) + 'px')
}
console.log('[adjust] ' + resolved.adjustments.length + ' 条')
console.log('[diagnose] ' + resolved.diagnostics.length + ' 条')
for (const d of resolved.diagnostics) {
  console.log('   ' + d.code + ' [' + d.subjects.join(', ') + ']  实测 ' + d.measured + ' / 判据 ' + d.limit)
  console.log('      改法 ' + d.fix)
}

const r = renderSketch(doc, { outDir: OUT, name: 'luotianyi' })
console.log('[render]', r.path.replace(REPO + '/', ''), r.image.width + '×' + r.image.height, r.bytes + 'B')
console.log('[render] sha256=' + r.sha256.slice(0, 16) + ' dots=' + r.dots + ' 点径 ' + r.radiusPx[0].toFixed(2) + '–' + r.radiusPx[1].toFixed(2) + 'px')
console.log('[render] ' + r.timings.totalMs + 'ms = resolve ' + r.timings.resolveMs + ' + diagnose ' + r.timings.diagnosticsMs + ' + tone ' + r.timings.toneMs + ' + screen ' + r.timings.screenMs + ' + png ' + r.timings.encodeMs)
export { doc }
