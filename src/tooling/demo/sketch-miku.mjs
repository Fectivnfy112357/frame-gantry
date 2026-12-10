/**
 * 实测 1/2：初音未来（Hatsune Miku）半身。设定取自萌娘百科：
 *   苍绿发 #39C5BB、苍绿瞳、超长双马尾（**从根部到末端逐渐变粗**）、M 形刘海、
 *   黑底品红发圈 + 耳麦、领带、分离袖、左肩 01 标识。
 * 全文无像素坐标：位置只写 u/v（比例）、尺寸只写命名单位或格数。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/sketch-miku.mjs
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderSketch, resolveSketch } from '../../../packages/engine/authoring/src/sketch.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'sketch-miku')

const canvas = { width: 1191, height: 606 }
/** 黑底亮点：点越大越亮。所以「发暗、肤亮、眼白最亮」是角色分配的直接结果。 */
const screen = {
  kind: 'halftone',
  pitch: 10,
  angle: 0,
  dotShape: 'round',
  regions: [{ id: 'region.stage', ground: '#070b0e', ink: '#eaf4f2', radius: { min: 0, max: 0.42 }, mapping: 'ink', polarity: 'screen' }]
}

const parts = [
  // ===== 声明顺序 = 坐标系可见性顺序（只能引用更早声明的部件）；绘制顺序看 order =====
  {
    id: 'hair.back',
    order: 10,
    tone: 'mid',
    stroke: { width: { cells: 2 }, tone: 'ink' },
    shape: {
      kind: 'profile',
      frame: 'canvas',
      center: 0.5,
      ridge: [[0.05, 0.05], [0.09, 0.12], [0.15, 0.158], [0.3, 0.17], [0.45, 0.17], [0.56, 0.16], [0.64, 0.138]]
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
      ridge: [[0.12, 0.2], [0.18, 0.32], [0.28, 0.365], [0.44, 0.375], [0.58, 0.36], [0.68, 0.31], [0.78, 0.21], [0.82, 0.08]]
    }
  },
  {
    // M 形刘海：下缘「三尖两凹」，中间往上凹 = 中分；order 30 才画在脸之上
    id: 'hair.bang',
    order: 30,
    tone: 'mid',
    shape: {
      kind: 'polygon',
      pts: [
        { frame: 'face', u: 0.0, v: 0.0 },
        { frame: 'face', u: 1.0, v: 0.0 },
        { frame: 'face', u: 1.0, v: 0.24 },
        { frame: 'face', u: 0.8, v: 0.14 },
        { frame: 'face', u: 0.66, v: 0.26 },
        { frame: 'face', u: 0.5, v: 0.12 },
        { frame: 'face', u: 0.34, v: 0.26 },
        { frame: 'face', u: 0.2, v: 0.14 },
        { frame: 'face', u: 0.0, v: 0.24 }
      ]
    }
  },
  {
    id: 'neck',
    order: 15, // 必须在头发（10）之后、脸（20）之前 —— 一个标量 order 只能手排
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
    // 肩：taper（平的上缘 + 往两侧张开）。profile 两端收尖会把肩画成横贯画面的三角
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
    shape: { kind: 'ellipse', frame: 'face', u: 0.31, v: 0.46, rx: { of: 'face', dim: 'w', k: 0.11 }, ry: { of: 'face', dim: 'h', k: 0.085 } }
  },
  {
    id: 'eye.iris',
    order: 22,
    tone: 'mid',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.31, v: 0.47, rx: { of: 'face', dim: 'w', k: 0.06 }, ry: { of: 'face', dim: 'h', k: 0.072 } }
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
      to: { frame: 'face', u: 0.43, v: 0.4 },
      w0: { cells: 2 },
      w1: { cells: 2 },
      cap0: 'round',
      cap1: 'point'
    }
  },
  {
    // 高光必须在睫毛之后（诊断第一版就报了「glint 被 lash 完全盖住」）
    id: 'eye.glint',
    order: 25,
    tone: 'highlight',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'face', u: 0.295, v: 0.47, rx: { of: 'face', dim: 'w', k: 0.018 }, ry: { of: 'face', dim: 'w', k: 0.018 } }
  },
  {
    // 吊眼：外侧眉梢偏高
    id: 'brow',
    order: 26,
    tone: 'ink',
    mirror: true,
    shape: {
      kind: 'taper',
      from: { frame: 'face', u: 0.17, v: 0.33 },
      to: { frame: 'face', u: 0.42, v: 0.29 },
      w0: { cells: 2 },
      w1: { cells: 2 },
      bend: -0.06,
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
      from: { frame: 'face', u: 0.43, v: 0.72 },
      to: { frame: 'face', u: 0.57, v: 0.72 },
      w0: { cells: 2 },
      w1: { cells: 2 },
      bend: -0.18,
      cap0: 'round',
      cap1: 'round'
    }
  },
  {
    // 耳麦头梁：跨过头顶压住刘海与发块（order 31），用 ink 在 mid 发块上压暗线
    id: 'headset.band',
    order: 31,
    tone: 'ink',
    shape: {
      kind: 'taper',
      from: { frame: 'hair.back', u: 0.17, v: 0.22 },
      to: { frame: 'hair.back', u: 0.83, v: 0.22 },
      w0: { cells: 3 },
      w1: { cells: 3 },
      bend: -0.2,
      cap0: 'round',
      cap1: 'round'
    }
  },
  {
    // 分离袖：挂在肩外的两片
    id: 'sleeve',
    order: 40,
    tone: 'light',
    mirror: true,
    shape: {
      kind: 'polygon',
      pts: [
        { frame: 'canvas', u: 0.17, v: 0.72 },
        { frame: 'canvas', u: 0.33, v: 0.78 },
        { frame: 'canvas', u: 0.29, v: 1.02 },
        { frame: 'canvas', u: 0.1, v: 0.93 }
      ]
    }
  },
  {
    // 领口：白色肩片（减掉脖子）
    id: 'collar',
    order: 41,
    tone: 'light',
    shape: {
      kind: 'polygon',
      pts: [
        { frame: 'canvas', u: 0.4, v: 0.705 },
        { frame: 'canvas', u: 0.5, v: 0.755 },
        { frame: 'canvas', u: 0.6, v: 0.705 },
        { frame: 'canvas', u: 0.6, v: 0.79 },
        { frame: 'canvas', u: 0.5, v: 0.81 },
        { frame: 'canvas', u: 0.4, v: 0.79 }
      ]
    }
  },
  {
    // 领带：细长梯形
    id: 'tie',
    order: 42,
    tone: 'ink',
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
  },
  // ===== 超长双马尾：profile + rotate + mirror（taper 只能画对称楔形） =====
  {
    id: 'hair.tail',
    order: 50,
    tone: 'mid',
    mirror: true,
    stroke: { width: { cells: 2 }, tone: 'ink' },
    rotate: { about: { frame: 'hair.back', u: 0.04, v: 0.2 }, deg: 15 },
    shape: {
      kind: 'profile',
      frame: 'hair.back',
      center: 0.02,
      ridge: [[0.18, 0.012], [0.32, 0.105], [0.5, 0.16], [0.72, 0.185], [0.96, 0.175], [1.22, 0.12], [1.45, 0.02]]
    }
  },
  {
    id: 'hair.tie',
    order: 51,
    tone: 'light',
    mirror: true,
    shape: { kind: 'ellipse', frame: 'hair.back', u: 0.04, v: 0.2, rx: { of: 'hair.back', dim: 'w', k: 0.042 }, ry: { of: 'hair.back', dim: 'w', k: 0.05 } }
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
      v: 0.46,
      w: { of: 'hair.back', dim: 'w', k: 0.1 },
      h: { of: 'hair.back', dim: 'h', k: 0.13 },
      r: { cells: 1 }
    }
  },
  {
    // 麦克风臂：故意只给 1 格宽，看诊断会不会报
    id: 'headset.mic',
    order: 54,
    tone: 'ink',
    shape: {
      kind: 'taper',
      from: { frame: 'hair.back', u: 0.11, v: 0.53 },
      to: { frame: 'face', u: 0.36, v: 0.66 },
      w0: { cells: 1 },
      w1: { cells: 1 },
      bend: -0.22,
      cap0: 'round',
      cap1: 'round'
    }
  }
]

const doc = {
  kind: 'sketch',
  schemaVersion: 1,
  id: 'miku.sketch',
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

const r = renderSketch(doc, { outDir: OUT, name: 'miku' })
console.log('[render]', r.path.replace(REPO + '/', ''), r.image.width + '×' + r.image.height, r.bytes + 'B')
console.log('[render] sha256=' + r.sha256.slice(0, 16) + ' dots=' + r.dots + ' 点径 ' + r.radiusPx[0].toFixed(2) + '–' + r.radiusPx[1].toFixed(2) + 'px')
console.log('[render] ' + r.timings.totalMs + 'ms = resolve ' + r.timings.resolveMs + ' + diagnose ' + r.timings.diagnosticsMs + ' + tone ' + r.timings.toneMs + ' + screen ' + r.timings.screenMs + ' + png ' + r.timings.encodeMs)
export { doc }
