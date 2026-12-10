/**
 * demo：点阵成品（64×64 格，每格一色）——方块版与圆点版。
 *
 * 作者面只写两件东西：比例（P）+ 部件（每件一条闭合路径、一条 ramp、一个描边、声明式明暗）。
 * 不写逐格颜色、不读外部图、不摆点阵。
 */
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdirSync, statSync } from 'node:fs'
import { composeProject, definePaletteDoc, defineShapeDoc, renderFrames, describe } from '../../../packages/sdk/api/src/authoring.ts'
import { buildBand, densify } from '../../../packages/engine/authoring/src/form/ribbon.ts'
import { ellipsePath, polygonPath } from '../../../packages/engine/authoring/src/form/shapes.ts'
import { snapPolygonToGrid, pathToPolygon } from '../../../packages/engine/authoring/src/geometry/path.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'dot-chibi')

// ---- 比例：全部是相对量（画布边长的倍数） ----
const S = 1024
const P = {
  head: { cx: 0.5, cy: 0.440, rx: 0.180, ry: 0.166 },
  eye: { dx: 0.062, dy: 0.002, rx: 0.055, ry: 0.064 },
  pupil: { rx: 0.018, ry: 0.022 },
  brow: { dx: 0.068, dy: -0.062, w: 0.044, h: 0.010 },
  mouth: { dy: 0.056, w: 0.046, h: 0.016 },
  blush: { dx: 0.086, dy: 0.026, rx: 0.034, ry: 0.016 },
  body: { cx: 0.5, top: 0.625, bottom: 0.820, wTop: 0.150, wBottom: 0.165 },
  collar: { top: 0.648, drop: 0.036, w: 0.062 },
  sleeve: { dx: 0.180, top: 0.700, bottom: 0.845, w: 0.045 },
  cuff: { dy: 0.840, w: 0.050, h: 0.024 },
  tail: { x0: 0.700, y0: 0.545, out: 0.945, tip: 0.695 },
  ahoge: { x: 0.492, y: 0.20 },
  earL: { x: 0.285, y: 0.200, w: 0.070, h: 0.105 },
  earR: { x: 0.690, y: 0.180, w: 0.092, h: 0.135 }
}
// 坐标就是坐标：不做任何「绕中心缩放」。上一版把同一个函数同时当坐标变换和长度缩放用，
// 半径 0.011 被算成 (0.5+(0.011-0.5)*1.08)*1024 < 0，椭圆的 rx 直接变负——根因是混用，不是系数。
// 要放大角色，改下面的比例表 P（作者面），不要在坐标函数里做手脚。
const sx = (u) => u * S
const sy = (v) => v * S

const palette = definePaletteDoc({
  kind: 'palette',
  schemaVersion: 1,
  id: 'palette.dot-chibi',
  ramps: {
    bg: ['#0b0f14', '#10151c'],
    ink: ['#0d1220', '#151d30', '#1f2a42'],
    blush: ['#e8a49c', '#f0b8ac', '#f7cfc2', '#fbe2d8'],
    eye: ['#1b2740', '#2b4a74', '#3f76ad', '#79b7dc', '#d8f0fa'],
    mouth: ['#6b2f34', '#94444b', '#b96a6a']
  },
  bands: {
    hair: { stops: ['#141b30', '#2b3457', '#4a5578', '#6e79b4', '#a9b6e0', '#e6ecfb'], steps: 24 },
    tail: { stops: ['#2a3145', '#4a5375', '#7d8cb8', '#c2cee8'], steps: 16 },
    skin: { stops: ['#e2b8ab', '#f0d2c8', '#f4dad6', '#fdeee9'], steps: 16 },
    cloth: { stops: ['#14121e', '#2d2a40', '#4a4468', '#6a5f92'], steps: 14 },
    clothLight: { stops: ['#c8cbd8', '#eef1f7', '#ffffff'], steps: 10 },
    band: { stops: ['#5c1220', '#a3243a', '#e0576b', '#ffa3b0'], steps: 12 },
    strand: { stops: ['#6e79b4', '#b9c6ea', '#f2f6ff'], steps: 10 },
    zone: { stops: ['#241f38', '#453a66', '#6f5c9c', '#a08ec8'], steps: 12 },
    hair0: { stops: ['#2b2440', '#3a2f5c', '#4a4272'], steps: 24 },
    hair1: { stops: ['#4a4272', '#5f6a9e', '#6e79b4'], steps: 24 },
    hair2: { stops: ['#6e79b4', '#9fb0e0', '#dfe8fb'], steps: 24 },
    bandRed: { stops: ['#4a0e1a', '#a3243a', '#ff8fa0'], steps: 24 },
    strandBlue: { stops: ['#7d8cb8', '#c8d6f2', '#ffffff'], steps: 20 },
    apron: { stops: ['#b9c0d0', '#e8ecf5', '#ffffff'], steps: 20 },
    trim: { stops: ['#4a2f14', '#8a5a22', '#c8963e', '#f0cf7a'], steps: 20 }
  }
})

let order = 0
const parts = []
const part = (spec) => { parts.push({ ...spec, order: (order += 10) }) }
const ell = (cx, cy, rx, ry) => ellipsePath(cx, cy, rx, ry)
const IW = S / 64
/** 把一串点做成路径，并按格吸附（形状贴格能力） */
const snappedPath = (pts) => polygonPath(snapPolygonToGrid(pathToPolygon(polygonPath(pts)), IW, [0, 0]).points)

/** 脊线 + 每点宽度 → 闭合带：先加密脊线，宽度按同一参数插值（buildBand 要求等长）。 */
const segs = (spine, widths, cap0 = 'round', cap1 = 'round', per = 6) => {
  const dense = densify(spine, 1, per)
  const w = dense.map((_, k) => {
    const ci = k / per
    const i = Math.min(widths.length - 1, Math.floor(ci))
    const f = Math.min(1, Math.max(0, ci - i))
    const a = widths[i]
    const b = widths[Math.min(widths.length - 1, i + 1)]
    return a + (b - a) * f
  })
  return buildBand(dense, w, cap0, cap1)
}

// ① 后发
part({
  id: 'hair.back',
  geometry: { path: snappedPath([{ x: sx(0.25), y: sy(0.0625) }, { x: sx(0.2812), y: sy(0.125) }, { x: sx(0.2188), y: sy(0.1875) }, { x: sx(0.1875), y: sy(0.25) }, { x: sx(0.1719), y: sy(0.3125) }, { x: sx(0.1562), y: sy(0.375) }, { x: sx(0.125), y: sy(0.4375) }, { x: sx(0.0781), y: sy(0.5) }, { x: sx(0.1562), y: sy(0.5625) }, { x: sx(0.0938), y: sy(0.625) }, { x: sx(0.0781), y: sy(0.6875) }, { x: sx(0.0625), y: sy(0.75) }, { x: sx(0.125), y: sy(0.8125) }, { x: sx(0.2656), y: sy(0.875) }, { x: sx(0.7969), y: sy(0.875) }, { x: sx(0.8438), y: sy(0.8125) }, { x: sx(0.875), y: sy(0.75) }, { x: sx(0.9219), y: sy(0.6875) }, { x: sx(0.7969), y: sy(0.625) }, { x: sx(0.7812), y: sy(0.5625) }, { x: sx(0.75), y: sy(0.5) }, { x: sx(0.7969), y: sy(0.4375) }, { x: sx(0.75), y: sy(0.375) }, { x: sx(0.75), y: sy(0.3125) }, { x: sx(0.6875), y: sy(0.25) }, { x: sx(0.6562), y: sy(0.1875) }, { x: sx(0.5938), y: sy(0.125) }, { x: sx(0.3906), y: sy(0.0625) }]) },
  subtractShapes: [
    { path: polygonPath([{ x: sx(0.18), y: sy(0.545) }, { x: sx(0.40), y: sy(0.545) }, { x: sx(0.40), y: sy(0.620) }, { x: sx(0.18), y: sy(0.620) }]) },
    { path: polygonPath([{ x: sx(0.60), y: sy(0.545) }, { x: sx(0.82), y: sy(0.545) }, { x: sx(0.82), y: sy(0.620) }, { x: sx(0.60), y: sy(0.620) }]) }
  ],
  fill: { ramp: 'hair', altLevel: 4, bands: [
    { ramp: 'hair0', from: 0, to: 0.45, axis: 'r' },
    { ramp: 'hair1', from: 0.45, to: 0.78, axis: 'r' },
    { ramp: 'hair2', from: 0.78, to: 1, axis: 'r' }
  ] },
  relief: { lo: 7, hi: 20, edgeWeight: 0.45, lightWeight: 0.55, edgeCells: 7, heightWeight: 0.25, rim: { widthCells: 1, gain: -9 }, highlights: [{ at: [0.5 * S, 0.10 * S], radius: 0.5 * S, gain: 7, falloff: 'edge', dir: [0, -1], widthCells: 1 }] },
  shade: [
    { id: 'strandA', path: polygonPath([{ x: sx(0.24), y: sy(0.30) }, { x: sx(0.33), y: sy(0.24) }, { x: sx(0.30), y: sy(0.55) }, { x: sx(0.21), y: sy(0.55) }]), bias: -1 },
    { id: 'strandB', path: polygonPath([{ x: sx(0.60), y: sy(0.22) }, { x: sx(0.70), y: sy(0.30) }, { x: sx(0.74), y: sy(0.55) }, { x: sx(0.64), y: sy(0.55) }]), bias: 1 },
    { id: 'strandC', path: polygonPath([{ x: sx(0.44), y: sy(0.20) }, { x: sx(0.52), y: sy(0.20) }, { x: sx(0.50), y: sy(0.45) }, { x: sx(0.42), y: sy(0.45) }]), bias: -1 }
  ]
})

// ② 尾巴（右侧，不对称结构）
part({
  id: 'tail',
  geometry: { path: segs([{ x: sx(0.760), y: sy(0.430) }, { x: sx(0.845), y: sy(0.470) }, { x: sx(0.890), y: sy(0.560) }, { x: sx(0.930), y: sy(0.640) }], [sx(0.026), sx(0.032), sx(0.026), sx(0.008)], 'round', 'point') },
  fill: { ramp: 'tail' },
  relief: { lo: 3, hi: 17, edgeWeight: 0.45, lightWeight: 0.55, edgeCells: 5, rim: { widthCells: 1, gain: -7 } },
})

// ③ 耳朵（左小右大）
part({
  id: 'ear.left',
  geometry: { path: segs([{ x: sx(P.earL.x), y: sy(P.earL.y + P.earL.h) }, { x: sx(P.earL.x + P.earL.w * 0.35), y: sy(P.earL.y) }], [sx(P.earL.w), sx(P.earL.w * 0.16)], 'flat', 'point') },
  fill: { ramp: 'hair', level: 2 },
  relief: { lo: 9, hi: 9, edgeWeight: 0, lightWeight: 0, edgeCells: 1, rim: { widthCells: 1, gain: -4 } },
})
part({
  id: 'ear.right',
  geometry: { path: segs([{ x: sx(P.earR.x), y: sy(P.earR.y + P.earR.h) }, { x: sx(P.earR.x - P.earR.w * 0.3), y: sy(P.earR.y) }], [sx(P.earR.w), sx(P.earR.w * 0.14)], 'flat', 'point') },
  fill: { ramp: 'hair', level: 2 },
  relief: { lo: 2, hi: 2, edgeWeight: 0, lightWeight: 0, edgeCells: 1, rim: { widthCells: 1, gain: -1 } },
})

// ④ 身体 / 袖 / 袖口 / 领
part({
  id: 'body',
  geometry: { path: polygonPath([
    { x: sx(P.body.cx - P.body.wTop), y: sy(P.body.top) },
    { x: sx(P.body.cx + P.body.wTop), y: sy(P.body.top) },
    { x: sx(P.body.cx + P.body.wBottom), y: sy(P.body.bottom) },
    { x: sx(P.body.cx - P.body.wBottom), y: sy(P.body.bottom) }
  ]) },
  fill: { ramp: 'cloth' },
  relief: { lo: 4, hi: 11, edgeWeight: 0.5, lightWeight: 0.5, edgeCells: 5, rim: { widthCells: 1, gain: -6 } },
})
part({ id: 'sleeve.left', geometry: { path: segs([{ x: sx(0.5 - P.body.wTop + 0.02), y: sy(P.sleeve.top) }, { x: sx(0.5 - P.sleeve.dx), y: sy(P.sleeve.bottom) }], [sx(0.062), sx(0.040)], 'round', 'round') }, fill: { ramp: 'cloth', level: 2 } })
part({ id: 'sleeve.right', geometry: { path: segs([{ x: sx(0.5 + P.body.wTop - 0.02), y: sy(P.sleeve.top) }, { x: sx(0.5 + P.sleeve.dx), y: sy(P.sleeve.bottom) }], [sx(0.062), sx(0.040)], 'round', 'round') }, fill: { ramp: 'cloth', level: 2 } })
part({ id: 'cuff.left', geometry: { path: ell(sx(0.5 - P.sleeve.dx), sy(P.cuff.dy), sx(P.cuff.w), sy(P.cuff.h)) }, fill: { ramp: 'clothLight' } })
part({ id: 'cuff.right', geometry: { path: ell(sx(0.5 + P.sleeve.dx), sy(P.cuff.dy), sx(P.cuff.w), sy(P.cuff.h)) }, fill: { ramp: 'clothLight' } })
part({
  id: 'collar',
  geometry: { path: polygonPath([
    { x: sx(0.5 - P.collar.w), y: sy(P.collar.top) },
    { x: sx(0.5 + P.collar.w), y: sy(P.collar.top) },
    { x: sx(0.5 + P.collar.w * 0.55), y: sy(P.collar.top + P.collar.drop) },
    { x: sx(0.5), y: sy(P.collar.top + P.collar.drop * 1.35) },
    { x: sx(0.5 - P.collar.w * 0.55), y: sy(P.collar.top + P.collar.drop) }
  ]) },
  fill: { ramp: 'clothLight' },
})

part({ id: 'bow.left', geometry: { path: polygonPath([
  { x: sx(0.5 - 0.006), y: sy(0.690) },
  { x: sx(0.5 - 0.070), y: sy(0.662) },
  { x: sx(0.5 - 0.070), y: sy(0.718) }
]) }, fill: { ramp: 'tail', level: 2 } })
part({ id: 'bow.right', geometry: { path: polygonPath([
  { x: sx(0.5 + 0.006), y: sy(0.690) },
  { x: sx(0.5 + 0.070), y: sy(0.662) },
  { x: sx(0.5 + 0.070), y: sy(0.718) }
]) }, fill: { ramp: 'tail', level: 2 } })
part({ id: 'bow.knot', geometry: { path: ell(sx(0.5), sy(0.690), sx(0.016), sy(0.016)) }, fill: { ramp: 'tail', level: 3 } })

// ⑩ 颜色区域（原图的多色就靠这些区域）
part({
  id: 'hair.band',
  geometry: { path: segs([{ x: sx(0.30), y: sy(0.225) }, { x: sx(0.50), y: sy(0.205) }, { x: sx(0.70), y: sy(0.228) }], [sx(0.030), sx(0.034), sx(0.030)], 'round', 'round') },
  fill: { ramp: 'bandRed' },
  relief: { lo: 1, hi: 8, edgeWeight: 0.6, lightWeight: 0.4, edgeCells: 2 }
})
part({
  id: 'hair.strand.left',
  geometry: { path: segs([{ x: sx(0.36), y: sy(0.30) }, { x: sx(0.30), y: sy(0.44) }, { x: sx(0.29), y: sy(0.58) }], [sx(0.013), sx(0.015), sx(0.010)], 'round', 'round') },
  fill: { ramp: 'strandBlue' },
  relief: { lo: 0, hi: 7, edgeWeight: 0.5, lightWeight: 0.5, edgeCells: 2 }
})
part({
  id: 'hair.strand.right',
  geometry: { path: segs([{ x: sx(0.64), y: sy(0.30) }, { x: sx(0.70), y: sy(0.45) }, { x: sx(0.71), y: sy(0.58) }], [sx(0.013), sx(0.015), sx(0.010)], 'round', 'round') },
  fill: { ramp: 'strandBlue' },
  relief: { lo: 0, hi: 7, edgeWeight: 0.5, lightWeight: 0.5, edgeCells: 2 }
})
part({
  id: 'apron',
  geometry: { path: ell(sx(0.5), sy(0.752), sx(0.098), sy(0.064)) },
  fill: { ramp: 'apron' },
  relief: { lo: 1, hi: 9, edgeWeight: 0.7, lightWeight: 0.3, edgeCells: 3 }
})
part({
  id: 'apron.trim',
  geometry: { path: segs([{ x: sx(0.5 - 0.075), y: sy(0.797) }, { x: sx(0.5 + 0.075), y: sy(0.797) }], [sy(0.012), sy(0.012)], 'flat', 'flat') },
  fill: { ramp: 'trim' },
  relief: { lo: 2, hi: 8, edgeWeight: 0.5, lightWeight: 0.5, edgeCells: 2 }
})

// ⑤ 脖子 + 脸
part({ id: 'neck', geometry: { path: polygonPath([
  { x: sx(0.5 - 0.055), y: sy(0.545) },
  { x: sx(0.5 + 0.055), y: sy(0.545) },
  { x: sx(0.5 + 0.06), y: sy(0.635) },
  { x: sx(0.5 - 0.06), y: sy(0.635) }
]) }, fill: { ramp: 'skin', level: 1 } })
part({
  id: 'face',
  geometry: { path: ell(sx(P.head.cx), sy(P.head.cy), sx(P.head.rx), sy(P.head.ry)) },
  fill: { ramp: 'skin', altLevel: 4 },
  relief: { lo: 5, hi: 12, edgeWeight: 0.5, lightWeight: 0.5, edgeCells: 6, rim: { widthCells: 1, gain: -7 } },
})

// ⑥ 腮红（裁剪到脸内）
part({ id: 'blush.left', geometry: { path: ell(sx(P.head.cx - P.blush.dx), sy(P.head.cy + P.blush.dy), sx(P.blush.rx), sy(P.blush.ry)) }, clip: 'face', fill: { ramp: 'blush' }, relief: { lo: 0.5, hi: 2.4, edgeWeight: 1, lightWeight: 0, edgeCells: 3 } })
part({ id: 'blush.right', geometry: { path: ell(sx(P.head.cx + P.blush.dx), sy(P.head.cy + P.blush.dy), sx(P.blush.rx), sy(P.blush.ry)) }, clip: 'face', fill: { ramp: 'blush' }, relief: { lo: 0.5, hi: 2.4, edgeWeight: 1, lightWeight: 0, edgeCells: 3 } })

// ⑦ 眉眼口
const eye = (side) => {
  const tag = side < 0 ? 'left' : 'right'
  const cx = sx(P.head.cx + side * P.eye.dx)
  const cy = sy(P.head.cy + P.eye.dy)
  part({ id: 'eye.' + tag + '.socket',
    unit: 'eye.' + tag, geometry: { path: ell(cx, cy, sx(P.eye.rx), sy(P.eye.ry)) }, fill: { ramp: 'eye', level: 1 } })
  part({ id: 'eye.' + tag + '.iris',
    unit: 'eye.' + tag, geometry: { path: ell(cx, cy + sy(0.004), sx(P.eye.rx * 0.72), sy(P.eye.ry * 0.78)) }, fill: { ramp: 'eye' }, relief: { lo: 1.4, hi: 4.4, edgeWeight: 0.4, lightWeight: 0.6, edgeCells: 3 } })
  part({ id: 'eye.' + tag + '.pupil',
    unit: 'eye.' + tag, geometry: { path: ell(cx, cy + sy(0.008), sx(P.pupil.rx), sy(P.pupil.ry)) }, fill: { ramp: 'eye', level: 0 } })
  part({ id: 'eye.' + tag + '.spark',
    unit: 'eye.' + tag, geometry: { path: ell(cx - sx(0.025), cy - sy(0.024), sx(0.012), sy(0.012)) }, fill: { ramp: 'eye', level: 4 } })
  part({ id: 'brow.' + tag, geometry: { path: segs([
    { x: sx(P.head.cx + side * (P.brow.dx + P.brow.w * 0.5)), y: sy(P.head.cy + P.brow.dy + (side < 0 ? 0.004 : -0.004)) },
    { x: sx(P.head.cx + side * (P.brow.dx - P.brow.w * 0.5)), y: sy(P.head.cy + P.brow.dy + (side < 0 ? -0.006 : 0.006)) }
  ], [sy(P.brow.h), sy(P.brow.h)], 'round', 'round') }, fill: { ramp: 'hair', level: 0 } })
}
eye(-1)
eye(1)
part({ id: 'nose', geometry: { path: ell(sx(0.5), sy(P.head.cy + 0.030), sx(0.022), sy(0.014)) }, fill: { ramp: 'skin', level: 0 } })
part({ id: 'mouth', geometry: { path: segs([
  { x: sx(0.5 - P.mouth.w * 0.55), y: sy(P.head.cy + P.mouth.dy - 0.004) },
  { x: sx(0.5 + P.mouth.w * 0.55), y: sy(P.head.cy + P.mouth.dy - 0.004) }
], [sy(P.mouth.h), sy(P.mouth.h * 0.8)], 'round', 'round') }, fill: { ramp: 'mouth', level: 1 } })

// ⑧ 前发：刘海 + 两侧发绺
part({
  id: 'hair.front',
  geometry: { path: 'M ' + sx(0.255) + ' ' + sy(0.345) +
    ' C ' + sx(0.25) + ' ' + sy(0.235) + ' ' + sx(0.36) + ' ' + sy(0.185) + ' ' + sx(0.5) + ' ' + sy(0.185) +
    ' C ' + sx(0.64) + ' ' + sy(0.185) + ' ' + sx(0.75) + ' ' + sy(0.235) + ' ' + sx(0.745) + ' ' + sy(0.345) +
    ' L ' + sx(0.700) + ' ' + sy(0.330) + ' L ' + sx(0.668) + ' ' + sy(0.352) + ' L ' + sx(0.618) + ' ' + sy(0.318) +
    ' L ' + sx(0.560) + ' ' + sy(0.362) + ' L ' + sx(0.505) + ' ' + sy(0.322) + ' L ' + sx(0.448) + ' ' + sy(0.362) +
    ' L ' + sx(0.382) + ' ' + sy(0.318) + ' L ' + sx(0.332) + ' ' + sy(0.352) + ' L ' + sx(0.300) + ' ' + sy(0.330) + ' Z' },
  fill: { ramp: 'hair' },
  relief: { lo: 10, hi: 21, edgeWeight: 0.4, lightWeight: 0.6, edgeCells: 5, rim: { widthCells: 1, gain: -7 } },
})
part({ id: 'hair.lock.left', geometry: { path: segs([
  { x: sx(0.255), y: sy(0.335) }, { x: sx(0.215), y: sy(0.47) }, { x: sx(0.225), y: sy(0.60) }
], [sx(0.072), sx(0.084), sx(0.034)], 'round', 'point') }, fill: { ramp: 'hair', gradient: { normal: [0, -1], from: 1.4, to: 4.0 } } })
part({ id: 'hair.lock.right', frontIn: { over: 'body', path: polygonPath([{ x: sx(0.55), y: sy(0.70) }, { x: sx(0.90), y: sy(0.70) }, { x: sx(0.90), y: sy(0.95) }, { x: sx(0.55), y: sy(0.95) }]) }, geometry: { path: segs([
  { x: sx(0.745), y: sy(0.335) }, { x: sx(0.79), y: sy(0.48) }, { x: sx(0.778), y: sy(0.615) }
], [sx(0.076), sx(0.088), sx(0.036)], 'round', 'point') }, fill: { ramp: 'hair', gradient: { normal: [0, -1], from: 1.4, to: 4.0 } } })

// ⑨ 呆毛
part({ id: 'ahoge', geometry: { path: segs([
  { x: sx(P.ahoge.x), y: sy(P.ahoge.y) },
  { x: sx(P.ahoge.x - 0.02), y: sy(P.ahoge.y - 0.075) },
  { x: sx(P.ahoge.x + 0.035), y: sy(P.ahoge.y - 0.115) }
], [sx(0.028), sx(0.024), sx(0.006)], 'round', 'point') }, fill: { ramp: 'hair', level: 3 } })

const shape = defineShapeDoc({ kind: 'shape', schemaVersion: 1, id: 'shape.dot-chibi', units: 'design', parts })

const base = {
  id: 'dot-chibi',
  canvas: { width: S, height: S },
  cell: S / 64,
  upscale: 12,
  shape,
  palette,
  background: '#0b0f14',
  durationFrames: 1
}

const job = async (name, present) => {
  const dir = join(OUT, name)
  mkdirSync(dir, { recursive: true })
  const t0 = Date.now()
  const res = await renderFrames(composeProject({ ...base, present }), { outDir: dir, range: 0 })
  const ms = Date.now() - t0
  const f = res.frames[0]
  const st = statSync(f.path)
  console.log('[' + name + ']', f.path.replace(REPO + '/', ''), st.size + 'B', 'sha256=' + f.sha256.slice(0, 16), ms + 'ms', 'layers=' + res.observations.layers, 'colors=' + res.observations.uniqueColors)
  return res
}

if (process.env.NO_RUN !== '1') {
  await job('square', { mode: 'square', gap: 2 })
  await job('dot', { mode: 'dot', radius: 0.4, samples: 4 })
  console.log('[describe]', JSON.stringify(describe()).slice(0, 100) + '…')
}

export { shape, palette, parts, P, S }
