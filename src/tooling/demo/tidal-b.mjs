/**
 * 路径 B：纯参数化（不读任何位图）——人物明暗由造型原语 + 程序化场 + 形体光照算出。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/tidal-b.mjs
 * 产物：out/demo/tidal-b/frame-00000.png
 *
 * 与参考帧的关系：版式（网点间距/两区掩码/斜切/配色）同源，人物是重画的近似，
 * 不是参考帧那张照片。这里没有任何外部素材，也没有手画点。
 */
import { mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  composeProject,
  checkDoc,
  defineShapeDoc,
  definePaletteDoc,
  defineRasterChainDoc,
  renderFrames
} from '../../../packages/sdk/api/src/authoring.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'tidal-b')

const WIDTH = 1191
const HEIGHT = 606
const slope = -0.267
const len = Math.hypot(slope, 1)
const normal = [1 / len, -slope / len]
const onLine = [730, 0]

const K = 0.5522847498
const d = (segs) => segs.map(([cmd, ...n]) => cmd + (n.length ? ' ' + n.join(' ') : '')).join('')
const ellipse = (cx, cy, rx, ry) => [
  ['M', cx + rx, cy],
  ['C', cx + rx, cy + ry * K, cx + rx * K, cy + ry, cx, cy + ry],
  ['C', cx - rx * K, cy + ry, cx - rx, cy + ry * K, cx - rx, cy],
  ['C', cx - rx, cy - ry * K, cx - rx * K, cy - ry, cx, cy - ry],
  ['C', cx + rx * K, cy - ry, cx + rx, cy - ry * K, cx + rx, cy],
  ['Z']
]

// 全场统一的程序化主光：上方中间最亮，向四周衰减。所有部件共用同一个场 → 明暗一致。
const keyLight = { kind: 'radial', center: [560, 60], radius: 900, a: 1, b: 0.35, falloff: 'smooth' }
const rim = { widthCells: 5, level: 0 }

let order = 0
const part = (spec) => ({ ...spec, order: (order += 10) })
const parts = []

const field = (mode, amount) => ({ spec: keyLight, mode, amount })

// ---------- 左：正面人物 ----------
parts.push(part({
  id: 'L.hair',
  bind: { joint: 'root' },
  geometry: { path: d(ellipse(300, 268, 152, 178)) },
  fill: { ramp: 'hair', level: 2, gradient: { normal: [-0.5, -0.86], from: 0, to: 3 } },
  field: field('mix', 0.2),
  insetShade: rim
}))
parts.push(part({
  id: 'L.shoulder',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 90, 606], ['C', 120, 500, 200, 448, 300, 440],
      ['L', 300, 440], ['C', 400, 448, 480, 500, 510, 606], ['Z']
    ])
  },
  fill: { ramp: 'cloth', level: 2, gradient: { normal: [-0.6, -0.8], from: 1, to: 3.4 } },
  field: field('mix', 0.2)
}))
parts.push(part({
  id: 'L.neck',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 268, 380], ['L', 332, 380], ['L', 336, 452], ['L', 264, 452], ['Z']]) },
  fill: { ramp: 'skin', level: 1 },
  field: field('mix', 0.2)
}))
parts.push(part({
  id: 'L.face',
  bind: { joint: 'root' },
  geometry: { path: d(ellipse(300, 272, 108, 132)) },
  fill: { ramp: 'skin', level: 3, gradient: { normal: [-0.5, -0.86], from: 1.2, to: 4 } },
  field: field('mix', 0.2),
  insetShade: { widthCells: 6, level: 0 }
}))
for (const s of [-1, 1]) {
  parts.push(part({
    id: 'L.eye' + (s < 0 ? 'L' : 'R'),
    bind: { joint: 'root' },
    geometry: { path: d(ellipse(300 + s * 44, 262, 27, 17)) },
    fill: { ramp: 'deep', level: 1 }
  }))
  parts.push(part({
    id: 'L.brow' + (s < 0 ? 'L' : 'R'),
    bind: { joint: 'root' },
    geometry: {
      path: d([
        ['M', 300 + s * 66, 228], ['L', 300 + s * 22, 220],
        ['L', 300 + s * 22, 232], ['L', 300 + s * 66, 240], ['Z']
      ])
    },
    fill: { ramp: 'deep', level: 2 }
  }))
}
parts.push(part({
  id: 'L.mouth',
  bind: { joint: 'root' },
  geometry: { path: d(ellipse(300, 348, 22, 9)) },
  fill: { ramp: 'deep', level: 0 }
}))
parts.push(part({
  id: 'L.nose',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 296, 300], ['L', 306, 306], ['L', 296, 314], ['Z']]) },
  fill: { ramp: 'deep', level: 3 }
}))

// ---------- 右：侧脸人物（朝左） ----------
parts.push(part({
  id: 'R.hair',
  bind: { joint: 'root' },
  geometry: { path: d(ellipse(880, 250, 158, 176)) },
  fill: { ramp: 'hair', level: 2, gradient: { normal: [-0.4, -0.9], from: 0, to: 3 } },
  field: field('mix', 0.2),
  insetShade: rim
}))
parts.push(part({
  id: 'R.hairFall',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 990, 240], ['C', 1050, 300, 1090, 390, 1104, 470],
      ['C', 1112, 530, 1116, 570, 1116, 606], ['L', 1010, 606],
      ['C', 1016, 520, 1004, 420, 972, 350], ['Z']
    ])
  },
  fill: { ramp: 'hair', level: 1, gradient: { normal: [-0.2, -0.98], from: 0, to: 2 } },
  field: field('mix', 0.2)
}))
parts.push(part({
  id: 'R.shoulder',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 640, 606], ['C', 700, 500, 800, 452, 900, 446],
      ['C', 1000, 452, 1080, 510, 1130, 606], ['Z']
    ])
  },
  fill: { ramp: 'cloth', level: 2, gradient: { normal: [-0.6, -0.8], from: 1, to: 3.4 } },
  field: field('mix', 0.2)
}))
parts.push(part({
  id: 'R.neck',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 860, 372], ['L', 936, 372], ['L', 940, 470], ['L', 856, 470], ['Z']]) },
  fill: { ramp: 'skin', level: 1 },
  field: field('mix', 0.2)
}))
parts.push(part({
  id: 'R.face',
  bind: { joint: 'root' },
  geometry: {
    path: d([
      ['M', 900, 96], ['C', 964, 96, 1020, 148, 1034, 208],
      ['C', 1044, 262, 1036, 320, 1010, 356],
      ['C', 984, 388, 946, 404, 908, 404],
      ['C', 872, 404, 840, 388, 820, 366],
      ['C', 800, 344, 790, 322, 788, 300],
      ['C', 770, 288, 762, 272, 768, 258],
      ['C', 760, 240, 772, 222, 790, 214],
      ['C', 794, 168, 826, 124, 862, 106],
      ['C', 874, 100, 888, 96, 900, 96], ['Z']
    ])
  },
  fill: { ramp: 'skin', level: 3, gradient: { normal: [-0.55, -0.84], from: 1.2, to: 4 } },
  field: field('mix', 0.2),
  insetShade: { widthCells: 6, level: 0 }
}))
parts.push(part({
  id: 'R.eye',
  bind: { joint: 'root' },
  geometry: { path: d(ellipse(866, 262, 26, 14)) },
  fill: { ramp: 'deep', level: 1 }
}))
parts.push(part({
  id: 'R.brow',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 826, 228], ['C', 844, 216, 884, 214, 902, 222], ['L', 900, 234], ['C', 880, 226, 846, 228, 828, 238], ['Z']]) },
  fill: { ramp: 'deep', level: 2 }
}))
parts.push(part({
  id: 'R.lips',
  bind: { joint: 'root' },
  geometry: { path: d([['M', 776, 306], ['C', 786, 300, 800, 302, 806, 310], ['C', 798, 318, 782, 318, 776, 310], ['Z']]) },
  fill: { ramp: 'deep', level: 0 }
}))

const shape = defineShapeDoc({ kind: 'shape', schemaVersion: 1, id: 'shape.tidal-b', units: 'design', parts })

const hex = (v) => {
  const n = Math.round(Math.max(0, Math.min(1, v)) * 255)
  return '#' + n.toString(16).padStart(2, '0').repeat(3)
}
const palette = definePaletteDoc({
  kind: 'palette',
  schemaVersion: 1,
  id: 'tidal-b-palette',
  ramps: {
    // 面积映射下灰度值 = 目标墨量，不是"看起来的亮度"
    deep: [hex(0.00), hex(0.02), hex(0.04), hex(0.06), hex(0.09)],
    hair: [hex(0.04), hex(0.08), hex(0.13), hex(0.18), hex(0.24)],
    skin: [hex(0.34), hex(0.42), hex(0.51), hex(0.61), hex(0.72)],
    cloth: [hex(0.07), hex(0.12), hex(0.18), hex(0.24), hex(0.30)]
  }
})

const chain = defineRasterChainDoc({
  kind: 'raster-chain',
  schemaVersion: 1,
  id: 'chain.tidal-b',
  source: { kind: 'layer', ref: 'shape.tidal-b' },
  grid: { cell: 1, anchor: [0, 0] },
  ops: [],
  screen: {
    kind: 'halftone',
    pitch: 10,
    angle: 0,
    phase: [5.5, 5.5],
    dotShape: 'round',
    curve: { gamma: 1, contrast: 1 },
    regions: [
      {
        id: 'region.tide',
        mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [-normal[0], -normal[1]] },
        ground: '#e00080', ink: '#990854',
        radius: { min: 0, max: 0.4 }, mapping: 'area', polarity: 'screen'
      },
      {
        id: 'region.noir',
        mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [normal[0], normal[1]] },
        ground: '#121413', ink: '#c7c8c7',
        radius: { min: 0, max: 0.4 }, mapping: 'area', polarity: 'screen',
        divider: { width: 3, color: '#22181e' }
      }
    ]
  }
})

const checks = { shape: checkDoc(shape, 'shape', palette), palette: checkDoc(palette), chain: checkDoc(chain) }
for (const [k, v] of Object.entries(checks)) {
  console.log('[check]', k, v.ok ? 'ok' : 'FAILED', 'errors=' + v.errors.length)
  for (const e of v.errors) console.log('   ', e.code, e.pointer, '-', e.detail)
}
if (Object.values(checks).some((v) => !v.ok)) process.exit(1)

const project = composeProject({
  id: 'demo.tidal-b',
  fps: 24,
  canvas: { width: WIDTH, height: HEIGHT },
  cell: 1,
  upscale: 1,
  shape,
  palette,
  chain,
  durationFrames: 1,
  background: '#0a0a0a'
})

mkdirSync(OUT, { recursive: true })
const t0 = Date.now()
const result = await renderFrames(project, { outDir: OUT, range: 0 })
for (const f of result.frames) console.log('[render]', f.path.replace(REPO + '/', ''), statSync(f.path).size + 'B', 'sha256=' + f.sha256.slice(0, 16))
console.log('[render]', (Date.now() - t0) + 'ms', 'layers=' + result.observations.layers)
for (const w of result.observations.warnings) console.log('[screen]', w)
