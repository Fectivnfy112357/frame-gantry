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

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'dot-chibi')

// ---- 比例：全部是相对量（画布边长的倍数） ----
const S = 1024
const P = {
  head: { cx: 0.5, cy: 0.440, rx: 0.180, ry: 0.166 },
  eye: { dx: 0.062, dy: 0.004, rx: 0.040, ry: 0.044 },
  pupil: { rx: 0.014, ry: 0.018 },
  brow: { dx: 0.066, dy: -0.072, w: 0.046, h: 0.010 },
  mouth: { dy: 0.058, w: 0.028, h: 0.012 },
  blush: { dx: 0.098, dy: 0.028, rx: 0.036, ry: 0.016 },
  body: { cx: 0.5, top: 0.648, bottom: 0.905, wTop: 0.205, wBottom: 0.300 },
  collar: { top: 0.648, drop: 0.036, w: 0.062 },
  sleeve: { dx: 0.180, top: 0.700, bottom: 0.845, w: 0.045 },
  cuff: { dy: 0.840, w: 0.050, h: 0.024 },
  tail: { x0: 0.700, y0: 0.545, out: 0.945, tip: 0.695 },
  ahoge: { x: 0.492, y: 0.20 },
  earL: { x: 0.285, y: 0.200, w: 0.070, h: 0.105 },
  earR: { x: 0.690, y: 0.180, w: 0.092, h: 0.135 }
}
const sx = (u) => u * S
const sy = (v) => v * S

const palette = definePaletteDoc({
  kind: 'palette',
  schemaVersion: 1,
  id: 'palette.dot-chibi',
  ramps: {
    bg: ['#0b0f14', '#10151c'],
    ink: ['#0d1220', '#151d30', '#1f2a42'],
    hair: ['#243352', '#33486f', '#47628f', '#5f83b0', '#8fb6da'],
    tail: ['#2b3448', '#3d4c68', '#5a708f', '#8aa4c2'],
    skin: ['#96655a', '#bd8878', '#d8a894', '#ecc9b6', '#f7dfd0'],
    blush: ['#e8a49c', '#f0b8ac', '#f7cfc2', '#fbe2d8'],
    cloth: ['#1a2233', '#26314a', '#354566', '#4a5d82'],
    clothLight: ['#8fa0b8', '#b6c4d6', '#dbe4ef'],
    eye: ['#1b2740', '#2b4a74', '#3f76ad', '#79b7dc', '#d8f0fa'],
    mouth: ['#6b2f34', '#94444b', '#b96a6a']
  }
})

let order = 0
const parts = []
const part = (spec) => { parts.push({ ...spec, order: (order += 10) }) }
const ell = (cx, cy, rx, ry) => ellipsePath(cx, cy, rx, ry)
const IW = S / 64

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
  geometry: {
    path: 'M ' + sx(0.20) + ' ' + sy(0.60) +
      ' C ' + sx(0.13) + ' ' + sy(0.47) + ' ' + sx(0.125) + ' ' + sy(0.30) + ' ' + sx(0.26) + ' ' + sy(0.235) +
      ' C ' + sx(0.37) + ' ' + sy(0.185) + ' ' + sx(0.63) + ' ' + sy(0.185) + ' ' + sx(0.74) + ' ' + sy(0.235) +
      ' C ' + sx(0.875) + ' ' + sy(0.30) + ' ' + sx(0.87) + ' ' + sy(0.47) + ' ' + sx(0.80) + ' ' + sy(0.60) +
      ' L ' + sx(0.72) + ' ' + sy(0.66) + ' L ' + sx(0.63) + ' ' + sy(0.575) + ' L ' + sx(0.55) + ' ' + sy(0.685) +
      ' L ' + sx(0.45) + ' ' + sy(0.575) + ' L ' + sx(0.36) + ' ' + sy(0.675) + ' L ' + sx(0.28) + ' ' + sy(0.655) + ' Z'
  },
  fill: { ramp: 'hair', gradient: { normal: [-0.35, -1], from: 1.6, to: 4.4 } },
  stroke: { width: IW, role: 'ink', level: 0, taper: 0 },
  shade: [
    { id: 'strandA', path: polygonPath([{ x: sx(0.24), y: sy(0.30) }, { x: sx(0.33), y: sy(0.24) }, { x: sx(0.30), y: sy(0.55) }, { x: sx(0.21), y: sy(0.55) }]), bias: -1 },
    { id: 'strandB', path: polygonPath([{ x: sx(0.60), y: sy(0.22) }, { x: sx(0.70), y: sy(0.30) }, { x: sx(0.74), y: sy(0.55) }, { x: sx(0.64), y: sy(0.55) }]), bias: 1 },
    { id: 'strandC', path: polygonPath([{ x: sx(0.44), y: sy(0.20) }, { x: sx(0.52), y: sy(0.20) }, { x: sx(0.50), y: sy(0.45) }, { x: sx(0.42), y: sy(0.45) }]), bias: -1 }
  ]
})

// ② 尾巴（右侧，不对称结构）
part({
  id: 'tail',
  geometry: {
    path: segs([
      { x: sx(P.tail.x0), y: sy(P.tail.y0) },
      { x: sx(P.tail.out - 0.04), y: sy(P.tail.y0 - 0.07) },
      { x: sx(P.tail.out), y: sy(P.tail.y0 + 0.03) },
      { x: sx(P.tail.tip + 0.11), y: sy(P.tail.tip + 0.06) }
    ], [sx(0.072), sx(0.086), sx(0.07), sx(0.02)], 'round', 'point')
  },
  fill: { ramp: 'tail', gradient: { normal: [-0.4, -1], from: 3.2, to: 0.3 } },
  stroke: { width: IW, role: 'ink', level: 0, taper: 0 }
})

// ③ 耳朵（左小右大）
part({
  id: 'ear.left',
  geometry: { path: segs([{ x: sx(P.earL.x), y: sy(P.earL.y + P.earL.h) }, { x: sx(P.earL.x + P.earL.w * 0.35), y: sy(P.earL.y) }], [sx(P.earL.w), sx(P.earL.w * 0.16)], 'flat', 'point') },
  fill: { ramp: 'hair', level: 2 },
  stroke: { width: IW, role: 'ink', level: 0, taper: 0 }
})
part({
  id: 'ear.right',
  geometry: { path: segs([{ x: sx(P.earR.x), y: sy(P.earR.y + P.earR.h) }, { x: sx(P.earR.x - P.earR.w * 0.3), y: sy(P.earR.y) }], [sx(P.earR.w), sx(P.earR.w * 0.14)], 'flat', 'point') },
  fill: { ramp: 'hair', level: 2 },
  stroke: { width: IW, role: 'ink', level: 0, taper: 0 }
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
  fill: { ramp: 'cloth', gradient: { normal: [0, -1], from: 0.4, to: 2.6 } },
  stroke: { width: IW, role: 'ink', level: 0, taper: 0 }
})
part({ id: 'sleeve.left', geometry: { path: segs([{ x: sx(0.5 - P.body.wTop + 0.02), y: sy(P.sleeve.top) }, { x: sx(0.5 - P.sleeve.dx), y: sy(P.sleeve.bottom) }], [sx(0.062), sx(0.040)], 'round', 'round') }, fill: { ramp: 'cloth', level: 2 }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })
part({ id: 'sleeve.right', geometry: { path: segs([{ x: sx(0.5 + P.body.wTop - 0.02), y: sy(P.sleeve.top) }, { x: sx(0.5 + P.sleeve.dx), y: sy(P.sleeve.bottom) }], [sx(0.062), sx(0.040)], 'round', 'round') }, fill: { ramp: 'cloth', level: 2 }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })
part({ id: 'cuff.left', geometry: { path: ell(sx(0.5 - P.sleeve.dx), sy(P.cuff.dy), sx(P.cuff.w), sy(P.cuff.h)) }, fill: { ramp: 'clothLight' }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })
part({ id: 'cuff.right', geometry: { path: ell(sx(0.5 + P.sleeve.dx), sy(P.cuff.dy), sx(P.cuff.w), sy(P.cuff.h)) }, fill: { ramp: 'clothLight' }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })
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
  stroke: { width: IW, role: 'ink', level: 0, taper: 0 }
})

part({ id: 'bow.left', geometry: { path: polygonPath([
  { x: sx(0.5 - 0.006), y: sy(0.690) },
  { x: sx(0.5 - 0.070), y: sy(0.662) },
  { x: sx(0.5 - 0.070), y: sy(0.718) }
]) }, fill: { ramp: 'tail', level: 2 }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })
part({ id: 'bow.right', geometry: { path: polygonPath([
  { x: sx(0.5 + 0.006), y: sy(0.690) },
  { x: sx(0.5 + 0.070), y: sy(0.662) },
  { x: sx(0.5 + 0.070), y: sy(0.718) }
]) }, fill: { ramp: 'tail', level: 2 }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })
part({ id: 'bow.knot', geometry: { path: ell(sx(0.5), sy(0.690), sx(0.016), sy(0.016)) }, fill: { ramp: 'tail', level: 3 } })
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
  fill: { ramp: 'skin', gradient: { normal: [0, -1], from: 1.6, to: 3.6 } },
  stroke: { width: IW, role: 'ink', level: 0, taper: 0 }
})

// ⑥ 腮红（裁剪到脸内）
part({ id: 'blush.left', geometry: { path: ell(sx(P.head.cx - P.blush.dx), sy(P.head.cy + P.blush.dy), sx(P.blush.rx), sy(P.blush.ry)) }, clip: 'face', fill: { ramp: 'blush' }, relief: { lo: 0.5, hi: 2.4, edgeWeight: 1, lightWeight: 0, edgeCells: 3 } })
part({ id: 'blush.right', geometry: { path: ell(sx(P.head.cx + P.blush.dx), sy(P.head.cy + P.blush.dy), sx(P.blush.rx), sy(P.blush.ry)) }, clip: 'face', fill: { ramp: 'blush' }, relief: { lo: 0.5, hi: 2.4, edgeWeight: 1, lightWeight: 0, edgeCells: 3 } })

// ⑦ 眉眼口
const eye = (side) => {
  const tag = side < 0 ? 'left' : 'right'
  const cx = sx(P.head.cx + side * P.eye.dx)
  const cy = sy(P.head.cy + P.eye.dy)
  part({ id: 'eye.' + tag + '.socket', geometry: { path: ell(cx, cy, sx(P.eye.rx), sy(P.eye.ry)) }, fill: { ramp: 'eye', level: 1 }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })
  part({ id: 'eye.' + tag + '.iris', geometry: { path: ell(cx, cy + sy(0.004), sx(P.eye.rx * 0.72), sy(P.eye.ry * 0.78)) }, fill: { ramp: 'eye' }, relief: { lo: 1.4, hi: 4.4, edgeWeight: 0.4, lightWeight: 0.6, edgeCells: 3 } })
  part({ id: 'eye.' + tag + '.pupil', geometry: { path: ell(cx, cy + sy(0.008), sx(P.pupil.rx), sy(P.pupil.ry)) }, fill: { ramp: 'eye', level: 0 } })
  part({ id: 'eye.' + tag + '.spark', geometry: { path: ell(cx - sx(0.017), cy - sy(0.017), sx(0.013), sy(0.013)) }, fill: { ramp: 'eye', level: 4 } })
  part({ id: 'brow.' + tag, geometry: { path: segs([
    { x: sx(P.head.cx + side * (P.brow.dx + P.brow.w * 0.5)), y: sy(P.head.cy + P.brow.dy + (side < 0 ? 0.004 : -0.004)) },
    { x: sx(P.head.cx + side * (P.brow.dx - P.brow.w * 0.5)), y: sy(P.head.cy + P.brow.dy + (side < 0 ? -0.006 : 0.006)) }
  ], [sy(P.brow.h), sy(P.brow.h)], 'round', 'round') }, fill: { ramp: 'hair', level: 0 } })
}
eye(-1)
eye(1)
part({ id: 'nose', geometry: { path: ell(sx(0.5), sy(P.head.cy + 0.030), sx(0.010), sy(0.008)) }, fill: { ramp: 'skin', level: 1 } })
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
  fill: { ramp: 'hair', gradient: { normal: [-0.3, -1], from: 2.6, to: 4.6 } },
  stroke: { width: IW, role: 'ink', level: 0, taper: 0 }
})
part({ id: 'hair.lock.left', geometry: { path: segs([
  { x: sx(0.255), y: sy(0.335) }, { x: sx(0.215), y: sy(0.47) }, { x: sx(0.225), y: sy(0.60) }
], [sx(0.072), sx(0.084), sx(0.034)], 'round', 'point') }, fill: { ramp: 'hair', gradient: { normal: [0, -1], from: 1.4, to: 4.0 } }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })
part({ id: 'hair.lock.right', geometry: { path: segs([
  { x: sx(0.745), y: sy(0.335) }, { x: sx(0.79), y: sy(0.48) }, { x: sx(0.778), y: sy(0.615) }
], [sx(0.076), sx(0.088), sx(0.036)], 'round', 'point') }, fill: { ramp: 'hair', gradient: { normal: [0, -1], from: 1.4, to: 4.0 } }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })

// ⑨ 呆毛
part({ id: 'ahoge', geometry: { path: segs([
  { x: sx(P.ahoge.x), y: sy(P.ahoge.y) },
  { x: sx(P.ahoge.x - 0.02), y: sy(P.ahoge.y - 0.075) },
  { x: sx(P.ahoge.x + 0.035), y: sy(P.ahoge.y - 0.115) }
], [sx(0.028), sx(0.024), sx(0.006)], 'round', 'point') }, fill: { ramp: 'hair', level: 3 }, stroke: { width: IW, role: 'ink', level: 0, taper: 0 } })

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
