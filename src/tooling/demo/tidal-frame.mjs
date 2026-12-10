/**
 * demo：用引擎的 raster.halftone（网点屏）复刻参考帧的版式。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/tidal-frame.mjs
 * 产物：out/demo/tidal-frame/tidal-frame.png
 *
 * 这一版**没有任何手画点**：所有网点都由 applyScreens 按文档参数（pitch / radius / polarity /
 * curve / mask / ground / ink）从「已经渲染好的一帧」里算出来。内容只提供那张音调图（人像剪影）与
 * 两个区各自的底色/点色；网点位置、点径、明暗映射、斜切作用域全部是引擎参数。
 */
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdirSync, statSync } from 'node:fs'
import {
  composeProject,
  checkDoc,
  defineShapeDoc,
  definePaletteDoc,
  renderFrames
} from '../../../packages/sdk/api/src/authoring.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'tidal-frame')

const d = (segs) => segs.map(([cmd, ...n]) => cmd + (n.length ? ' ' + n.join(' ') : '')).join(' ')
const K = 0.5522847498
const ellipse = (cx, cy, rx, ry) => [
  ['M', cx + rx, cy],
  ['C', cx + rx, cy + ry * K, cx + rx * K, cy + ry, cx, cy + ry],
  ['C', cx - rx * K, cy + ry, cx - rx, cy + ry * K, cx - rx, cy],
  ['C', cx - rx, cy - ry * K, cx - rx * K, cy - ry, cx, cy - ry],
  ['C', cx + rx * K, cy - ry, cx + rx, cy - ry * K, cx + rx, cy],
  ['Z']
]

let order = 0
const part = (spec) => ({ ...spec, order: (order += 10) })
const parts = []

// 底色场（决定两个区里「空处」的点径：不能全黑，否则左区一片死黑）
parts.push(part({
  id: 'field',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 0, 0], ['L', 1200, 0], ['L', 1200, 608], ['L', 0, 608], ['Z']]) },
  fill: { ramp: 'paper', level: 1, gradient: { normal: [-0.4, -0.9], from: 0.6, to: 1.8 } }
}))

// 发团（后），落在头骨之外一圈
parts.push(part({
  id: 'hairBack',
  bind: { joint: 'root' },
  geometry: { path: d(ellipse(640, 250, 172, 182)) },
  fill: { ramp: 'hair', level: 1, gradient: { normal: [-0.5, -0.86], from: 0, to: 2 } }
}))
// 长发垂到肩后
parts.push(part({
  id: 'hairFall',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 736, 250],
      ['C', 810, 300, 872, 380, 900, 470],
      ['C', 926, 540, 938, 580, 940, 608],
      ['L', 780, 608],
      ['C', 792, 520, 790, 430, 760, 350],
      ['Z']
    ])
  },
  fill: { ramp: 'hair', level: 1, gradient: { normal: [-0.2, -0.98], from: 0, to: 1.8 } }
}))
// 肩
parts.push(part({
  id: 'shoulder',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 250, 608],
      ['C', 320, 512, 420, 462, 540, 450],
      ['L', 760, 450],
      ['C', 880, 462, 972, 520, 1020, 608],
      ['Z']
    ])
  },
  fill: { ramp: 'cloth', level: 2, gradient: { normal: [-0.6, -0.8], from: 1, to: 3.6 } }
}))
// 颈
parts.push(part({
  id: 'neck',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 596, 372], ['L', 706, 372], ['L', 712, 468], ['L', 592, 468], ['Z']]) },
  fill: { ramp: 'skin', level: 1 }
}))
// 脸（侧脸朝左：鼻、唇、下颌在左侧轮廓上）
parts.push(part({
  id: 'face',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 640, 92],
      ['C', 700, 92, 760, 140, 778, 200],
      ['C', 792, 248, 788, 300, 772, 340],
      ['C', 754, 372, 726, 396, 694, 404],
      ['C', 660, 412, 620, 402, 596, 380],
      ['C', 578, 356, 566, 340, 562, 322],
      ['C', 556, 312, 556, 304, 562, 298],
      ['C', 548, 288, 532, 274, 530, 258],
      ['C', 528, 246, 536, 238, 546, 234],
      ['C', 540, 200, 548, 156, 578, 126],
      ['C', 598, 106, 618, 92, 640, 92],
      ['Z']
    ])
  },
  fill: { ramp: 'skin', level: 3, gradient: { normal: [-0.55, -0.84], from: 0.8, to: 4 } }
}))
// 五官用暗色：在网点里表现为「点变小/消失」，正是参考帧脸部读法的来源
parts.push(part({
  id: 'eye',
  bind: { joint: 'root' },
  geometry: { path: d(ellipse(650, 252, 24, 13)) },
  fill: { ramp: 'dark' }
}))
parts.push(part({
  id: 'brow',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 604, 220], ['C', 626, 208, 664, 206, 682, 214], ['L', 680, 226], ['C', 660, 218, 626, 220, 606, 230], ['Z']]) },
  fill: { ramp: 'dark' }
}))
parts.push(part({
  id: 'lips',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 550, 300], ['C', 560, 296, 572, 298, 576, 306], ['C', 570, 314, 556, 314, 550, 306], ['Z']]) },
  fill: { ramp: 'dark' }
}))
// 刘海（压在额头上）
parts.push(part({
  id: 'hairFront',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 546, 236],
      ['C', 538, 190, 558, 140, 600, 112],
      ['C', 640, 88, 706, 88, 746, 112],
      ['C', 782, 132, 800, 170, 802, 212],
      ['L', 778, 216],
      ['C', 768, 172, 740, 142, 700, 128],
      ['C', 658, 114, 610, 122, 582, 152],
      ['C', 562, 174, 554, 204, 558, 234],
      ['Z']
    ])
  },
  fill: { ramp: 'hair', level: 2, gradient: { normal: [-0.5, -0.86], from: 0.6, to: 3 } }
}))

// 构图：把主体整体右移，让侧脸主要落在右区（亮底片），左区留给肩与发尾——
// 参考帧左区是「洋红底 + 暗点」，暗点与洋红底本来就低对比，主体放右区才读得出来。
const SHIFT_X = 130
for (const p of parts) p.bind = { joint: 'root', offset: [SHIFT_X, 0] }

parts.push(part({
  id: 'hairStreak',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 600, 120],
      ['C', 660, 96, 736, 104, 776, 140],
      ['C', 742, 122, 676, 118, 620, 138],
      ['Z']
    ])
  },
  fill: { ramp: 'skin', level: 4 }
}))

const shape = defineShapeDoc({
  kind: 'shape',
  schemaVersion: 1,
  id: 'shape.tidal-bust',
  units: 'design',
  parts
})

const palette = definePaletteDoc({
  kind: 'palette',
  schemaVersion: 1,
  id: 'tidal-palette',
  ramps: {
    // 面积映射下 ramp 的灰度值 = 目标墨量（0..1），不是"看起来的亮度"
    paper: ['#101010', '#161616', '#1c1c1c', '#222222', '#282828'],
    hair: ['#1a1a1a', '#242424', '#303030', '#3e3e3e', '#4e4e4e'],
    skin: ['#3a3a3a', '#4e4e4e', '#6a6a6a', '#8c8c8c', '#b2b2b2'],
    cloth: ['#282828', '#343434', '#444444', '#565656', '#686868'],
    dark: ['#000000', '#040404', '#080808'],
    tide: ['#e00080', '#e00080', '#e00080'],
    tideInk: ['#990854', '#990854', '#990854'],
    noir: ['#121413', '#121413', '#121413'],
    chalk: ['#c7c8c7', '#c7c8c7', '#c7c8c7'],
    seam: ['#22181e', '#22181e', '#22181e'],
    seamMask: ['#000000', '#000000', '#000000']
  }
})

// ---- 斜切：参考帧实测 x = -0.267*y + 730（1191x606）。本图 1200x608，同比换算到输出像素 ----
const slope = -0.267
const xAtY0 = 730 * (1200 / 1191)
const len = Math.hypot(slope, 1)
const normal = [1 / len, -slope / len] // 指向右区
const onLine = [xAtY0, 0] // 边界上一点（y=0 处）

const screens = [
  {
    id: 'screen.tide',
    pitch: 10,
    angle: 0,
    phase: [5.5, 5.5],
    polarity: 'screen',
    radius: { min: 0, max: 0.38 },
    mapping: 'area',
    curve: { gamma: 1.0, contrast: 1.0 },
    dotShape: 'round',
    ground: 'tide',
    ink: 'tideInk',
    // 左区 = 法线取反的一侧，边界点同一条线
    mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [-normal[0], -normal[1]] }
  },
  {
    id: 'screen.noir',
    pitch: 10,
    angle: 0,
    phase: [5.5, 5.5],
    polarity: 'screen',
    radius: { min: 0, max: 0.38 },
    mapping: 'area',
    curve: { gamma: 1.0, contrast: 1.0 },
    dotShape: 'round',
    ground: 'noir',
    ink: 'chalk',
    mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [normal[0], normal[1]] },
    divider: { width: 3, color: 'seam' }
  }
]

const project = composeProject({
  id: 'demo.tidal-frame',
  fps: 24,
  canvas: { width: 1200, height: 608 },
  cell: 2,
  upscale: 2,
  shape,
  palette,
  durationFrames: 1,
  background: '#3f3f3f',
  screens
})

const checks = { shape: checkDoc(shape, 'shape', palette), palette: checkDoc(palette) }
for (const [k, v] of Object.entries(checks)) {
  console.log('[check]', k, v.ok ? 'ok' : 'FAILED', 'errors=' + v.errors.length)
  for (const e of v.errors) console.log('   ', e.code, e.pointer, '-', e.detail)
}
if (Object.values(checks).some((v) => !v.ok)) {
  console.log('[check] 有文档校验失败，终止渲染')
  process.exit(1)
}

mkdirSync(OUT, { recursive: true })
const t0 = Date.now()
const result = await renderFrames(project, { outDir: OUT, range: 0 })
console.log('[render]', (Date.now() - t0) + 'ms', 'layers=' + result.observations.layers)
for (const f of result.frames) {
  const st = statSync(f.path)
  console.log('[render]', f.path.replace(REPO + '/', ''), st.size + 'B', 'sha256=' + f.sha256.slice(0, 16))
}
console.log('[screen]', result.observations.warnings.join(' | '))

// 落一份参数清单，便于核对「哪些由引擎算」
console.log('[params] pitch=10 radius=[0,0.38] polarity=screen divider=3px slope=-0.267 x0=' + xAtY0.toFixed(1))
