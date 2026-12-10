/**
 * 路径 B（第二版）：纯参数化画两个二次元少女，不读任何位图。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/tidal-b2.mjs
 * 产物：out/demo/tidal-b2/frame-00000.png
 *
 * 与上一版的差别（对应根因）：音调走 tone 直通（不再被 ramp 档数取整）、
 * 形体光照用距离场（formShade）、屏前做局部对比增强（edgeBoost）；
 * 内容侧把比例、发束、五官、颈肩全部重画。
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
const OUT = join(REPO, 'out', 'demo', 'tidal-b2')

const WID = 1191
const HEI = 606
const slope = -0.267
const len = Math.hypot(slope, 1)
const nrm = [1 / len, -slope / len]
const onLine = [730, 0]

const K = 0.5522847498
const d = (segs) => segs.map(([cmd, ...n]) => cmd + (n.length ? ' ' + n.join(' ') : '')).join('')
const ell = (cx, cy, rx, ry) => [
  ['M', cx + rx, cy],
  ['C', cx + rx, cy + ry * K, cx + rx * K, cy + ry, cx, cy + ry],
  ['C', cx - rx * K, cy + ry, cx - rx, cy + ry * K, cx - rx, cy],
  ['C', cx - rx, cy - ry * K, cx - rx * K, cy - ry, cx, cy - ry],
  ['C', cx + rx * K, cy - ry, cx + rx, cy - ry * K, cx + rx, cy],
  ['Z']
]
const poly = (pts) => d([['M', pts[0][0], pts[0][1]], ...pts.slice(1).map((p) => ['L', p[0], p[1]]), ['Z']])

// 音调坐标：level / (ramp 长度-1)，5 档 ramp 时 level ∈ [0,4]
// 音调 = 占最大点径的比例（mapping:'ink'）。在 pitch=10、max=0.4 下：
// 0.02 → 0.6px 点（近无）、0.25 → 2.0px、0.55 → 3.0px、0.85 → 3.7px。特征要 ≥1.5 格才能落满一格。
const T = { ink: 0.05, hairDark: 0.16, hair: 0.28, hairLit: 0.46, skinShadow: 0.85, skin: 1.85, skinLit: 2.45, cloth: 0.32, clothLit: 0.66, white: 3.4, iris: 0.5, lip: 0.3, glint: 3.85 }

let order = 0
const parts = []
const part = (spec) => { parts.push({ ...spec, order: (order += 10) }) }

// ---------- 左：正面少女 ----------
const LX = 300
const LY = 236
part({ id: 'L.hairBack', bind: { joint: 'root' }, geometry: { path: d(ell(LX, LY, 118, 140)) }, fill: { ramp: 'tone', level: T.hairDark }, formShade: { radiusCells: 30, near: 0.12, far: 0.75 } })
// 刘海三束（交替音调，读作发束）
part({ id: 'L.bangC', bind: { joint: 'root' }, geometry: { path: poly([[LX - 26, 112], [LX + 26, 112], [LX + 34, 196], [LX + 4, 208], [LX - 30, 194]]) }, fill: { ramp: 'tone', level: T.hair }, formShade: { radiusCells: 14, near: 0.25, far: 0.9 } })
part({ id: 'L.bangL', bind: { joint: 'root' }, geometry: { path: poly([[LX - 96, 128], [LX - 30, 108], [LX - 26, 196], [LX - 74, 210], [LX - 104, 186]]) }, fill: { ramp: 'tone', level: T.hairLit }, formShade: { radiusCells: 14, near: 0.3, far: 1.0 } })
part({ id: 'L.bangR', bind: { joint: 'root' }, geometry: { path: poly([[LX + 30, 108], [LX + 96, 128], [LX + 104, 186], [LX + 74, 210], [LX + 26, 196]]) }, fill: { ramp: 'tone', level: T.hairDark }, formShade: { radiusCells: 14, near: 0.2, far: 0.7 } })
// 侧发
part({ id: 'L.sideL', bind: { joint: 'root' }, geometry: { path: poly([[LX - 118, 190], [LX - 74, 196], [LX - 84, 352], [LX - 110, 360], [LX - 126, 300]]) }, fill: { ramp: 'tone', level: T.hair }, formShade: { radiusCells: 12, near: 0.18, far: 0.85 } })
part({ id: 'L.sideR', bind: { joint: 'root' }, geometry: { path: poly([[LX + 118, 190], [LX + 74, 196], [LX + 84, 352], [LX + 110, 360], [LX + 126, 300]]) }, fill: { ramp: 'tone', level: T.hairDark }, formShade: { radiusCells: 12, near: 0.15, far: 0.7 } })
// 脸（距离场给体积：边缘暗、中心亮）
part({ id: 'L.face', bind: { joint: 'root' }, geometry: { path: d(ell(LX, LY + 18, 74, 106)) }, fill: { ramp: 'tone', level: T.skin }, formShade: { radiusCells: 34, near: T.skinShadow, far: T.skinLit }, gradient: { normal: [-0.6, -0.8], from: T.skin - 0.2, to: T.skinLit } })
// 眼（白 + 虹膜 + 瞳孔 + 高光 + 睫毛 + 眉）
for (const s of [-1, 1]) {
  const ex = LX + s * 38
  part({ id: 'L.eyeWhite' + s, bind: { joint: 'root' }, geometry: { path: d(ell(ex, 262, 28, 18)) }, fill: { ramp: 'tone', level: T.white } })
  part({ id: 'L.iris' + s, bind: { joint: 'root' }, geometry: { path: d(ell(ex, 264, 12, 13)) }, fill: { ramp: 'tone', level: T.iris } })
  part({ id: 'L.pupil' + s, bind: { joint: 'root' }, geometry: { path: d(ell(ex, 266, 6, 7)) }, fill: { ramp: 'tone', level: T.ink } })
  part({ id: 'L.glint' + s, bind: { joint: 'root' }, geometry: { path: d(ell(ex - 5, 257, 5, 5)) }, fill: { ramp: 'tone', level: T.glint } })
  part({ id: 'L.lash' + s, bind: { joint: 'root' }, geometry: { path: poly([[ex - 29, 252], [ex + 29, 252], [ex + 27, 238], [ex - 27, 238]]) }, fill: { ramp: 'tone', level: T.ink } })
  part({ id: 'L.brow' + s, bind: { joint: 'root' }, geometry: { path: poly([[ex - 26, 226], [ex + 26, 220], [ex + 26, 233], [ex - 26, 239]]) }, fill: { ramp: 'tone', level: T.ink } })
}
part({ id: 'L.nose', bind: { joint: 'root' }, geometry: { path: poly([[LX - 3, 292], [LX + 7, 298], [LX - 4, 305]]) }, fill: { ramp: 'tone', level: T.skinShadow } })
part({ id: 'L.lips', bind: { joint: 'root' }, geometry: { path: d(ell(LX, 332, 18, 9)) }, fill: { ramp: 'tone', level: T.lip } })
// 颈 + 肩 + 领
part({ id: 'L.neck', bind: { joint: 'root' }, geometry: { path: poly([[LX - 24, 336], [LX + 24, 336], [LX + 27, 412], [LX - 27, 412]]) }, fill: { ramp: 'tone', level: T.skinShadow }, formShade: { radiusCells: 10, near: 1.05, far: 1.6 } })
part({ id: 'L.body', bind: { joint: 'root' }, geometry: { path: d([['M', 126, 606], ['C', 150, 480, 226, 424, LX, 416], ['C', 374, 424, 450, 480, 474, 606], ['Z']]) }, fill: { ramp: 'tone', level: T.cloth }, formShade: { radiusCells: 26, near: 0.32, far: 0.95 } })
part({ id: 'L.collar', bind: { joint: 'root' }, geometry: { path: poly([[LX - 46, 424], [LX, 452], [LX + 46, 424], [LX + 34, 412], [LX, 434], [LX - 34, 412]]) }, fill: { ramp: 'tone', level: T.clothLit } })

// ---------- 右：侧脸少女（朝左） ----------
const RX = 890
const RY = 244
part({ id: 'R.hairBack', bind: { joint: 'root' }, geometry: { path: d(ell(RX, RY, 132, 152)) }, fill: { ramp: 'tone', level: T.hairDark }, formShade: { radiusCells: 34, near: 0.12, far: 0.8 } })
part({ id: 'R.hairFall', bind: { joint: 'root' }, geometry: { path: d([['M', 966, 210], ['C', 1046, 280, 1088, 380, 1100, 470], ['C', 1108, 532, 1112, 572, 1112, 606], ['L', 1002, 606], ['C', 1010, 512, 992, 402, 958, 330], ['Z']]) }, fill: { ramp: 'tone', level: T.hair }, formShade: { radiusCells: 20, near: 0.2, far: 0.9 } })
// 侧脸轮廓：额头→鼻→唇→下颌；比发团小，留出发边
part({ id: 'R.face', bind: { joint: 'root' }, geometry: { path: d([
  ['M', 900, 120], ['C', 946, 122, 982, 158, 992, 206],
  ['C', 1000, 250, 992, 306, 966, 342],
  ['C', 940, 374, 906, 392, 872, 390],
  ['C', 840, 388, 816, 372, 800, 350],
  ['C', 786, 330, 778, 312, 776, 296],
  ['C', 762, 288, 756, 274, 762, 262],
  ['C', 754, 248, 762, 234, 776, 228],
  ['C', 782, 188, 806, 150, 838, 132],
  ['C', 856, 122, 880, 118, 900, 120], ['Z']
]) }, fill: { ramp: 'tone', level: T.skin }, formShade: { radiusCells: 34, near: T.skinShadow, far: T.skinLit }, gradient: { normal: [-0.62, -0.78], from: T.skin - 0.2, to: T.skinLit } })
part({ id: 'R.eyeWhite', bind: { joint: 'root' }, geometry: { path: d(ell(852, 268, 26, 17)) }, fill: { ramp: 'tone', level: T.white } })
part({ id: 'R.iris', bind: { joint: 'root' }, geometry: { path: d(ell(848, 270, 12, 13)) }, fill: { ramp: 'tone', level: T.iris } })
part({ id: 'R.pupil', bind: { joint: 'root' }, geometry: { path: d(ell(846, 272, 6, 7)) }, fill: { ramp: 'tone', level: T.ink } })
part({ id: 'R.glint', bind: { joint: 'root' }, geometry: { path: d(ell(844, 262, 4.5, 4.5)) }, fill: { ramp: 'tone', level: T.glint } })
part({ id: 'R.lash', bind: { joint: 'root' }, geometry: { path: poly([[824, 258], [880, 258], [878, 242], [826, 242]]) }, fill: { ramp: 'tone', level: T.ink } })
part({ id: 'R.brow', bind: { joint: 'root' }, geometry: { path: poly([[820, 230], [876, 222], [876, 235], [820, 243]]) }, fill: { ramp: 'tone', level: T.ink } })
part({ id: 'R.lips', bind: { joint: 'root' }, geometry: { path: d(ell(772, 306, 14, 9)) }, fill: { ramp: 'tone', level: T.lip } })
part({ id: 'R.nose', bind: { joint: 'root' }, geometry: { path: poly([[758, 286], [770, 292], [758, 297]]) }, fill: { ramp: 'tone', level: T.skinShadow } })
part({ id: 'R.neck', bind: { joint: 'root' }, geometry: { path: poly([[866, 360], [922, 356], [928, 452], [862, 452]]) }, fill: { ramp: 'tone', level: T.skinShadow }, formShade: { radiusCells: 10, near: 1.05, far: 1.6 } })
part({ id: 'R.body', bind: { joint: 'root' }, geometry: { path: d([['M', 690, 606], ['C', 726, 500, 806, 456, RX, 452], ['C', 992, 458, 1074, 512, 1112, 606], ['Z']]) }, fill: { ramp: 'tone', level: T.cloth }, formShade: { radiusCells: 26, near: 0.32, far: 0.95 } })
part({ id: 'R.collar', bind: { joint: 'root' }, geometry: { path: poly([[844, 456], [890, 486], [938, 456], [926, 444], [890, 468], [856, 444]]) }, fill: { ramp: 'tone', level: T.clothLit } })

const shape = defineShapeDoc({ kind: 'shape', schemaVersion: 1, id: 'shape.tidal-b2', units: 'design', parts })
const hex = (v) => {
  const n = Math.round(Math.max(0, Math.min(1, v)) * 255)
  return '#' + n.toString(16).padStart(2, '0').repeat(3)
}
// tone 直通下 ramp 只提供「长度」（level 的归一化分母），色值仅在 RGBA 回退路径里用
const palette = definePaletteDoc({
  kind: 'palette',
  schemaVersion: 1,
  id: 'tidal-b2-palette',
  ramps: {
    tone: [hex(0), hex(0.25), hex(0.5), hex(0.75), hex(1)],
    tide: ['#e00080', '#e00080', '#e00080'],
    noir: ['#121413', '#121413', '#121413'],
    chalk: ['#c7c8c7', '#c7c8c7', '#c7c8c7']
  }
})

const chain = defineRasterChainDoc({
  kind: 'raster-chain',
  schemaVersion: 1,
  id: 'chain.tidal-b2',
  source: { kind: 'layer', ref: 'shape.tidal-b2' },
  grid: { cell: 1, anchor: [0, 0] },
  ops: [],
  screen: {
    kind: 'halftone',
    pitch: 10,
    angle: 0,
    phase: [5.5, 5.5],
    dotShape: 'round',
    curve: { gamma: 1, contrast: 1 },
    edgeBoost: { radiusPx: 3, amount: 0.4 },
    regions: [
      { id: 'region.tide', mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [-nrm[0], -nrm[1]] }, ground: '#e00080', ink: '#990854', radius: { min: 0, max: 0.4 }, mapping: 'ink', polarity: 'screen' },
      { id: 'region.noir', mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [nrm[0], nrm[1]] }, ground: '#121413', ink: '#c7c8c7', radius: { min: 0, max: 0.4 }, mapping: 'ink', polarity: 'screen', divider: { width: 3, color: '#22181e' } }
    ]
  }
})

export { shape, palette, chain }
const SKIP = process.env.NO_RUN === '1'

const checks = { shape: checkDoc(shape, 'shape', palette), palette: checkDoc(palette), chain: checkDoc(chain) }
for (const [k, v] of Object.entries(checks)) {
  console.log('[check]', k, v.ok ? 'ok' : 'FAILED', 'errors=' + v.errors.length)
  for (const e of v.errors) console.log('   ', e.code, e.pointer, '-', e.detail)
}
if (Object.values(checks).some((v) => !v.ok)) process.exit(1)
if (!SKIP) {
const project = composeProject({ id: 'demo.tidal-b2', fps: 24, canvas: { width: WID, height: HEI }, cell: 1, upscale: 1, shape, palette, chain, durationFrames: 1, background: '#0a0a0a' })
mkdirSync(OUT, { recursive: true })
const t0 = Date.now()
const result = await renderFrames(project, { outDir: OUT, range: 0 })
for (const f of result.frames) console.log('[render]', f.path.replace(REPO + '/', ''), statSync(f.path).size + 'B', 'sha256=' + f.sha256.slice(0, 16))
console.log('[render]', (Date.now() - t0) + 'ms', 'layers=' + result.observations.layers)
for (const w of result.observations.warnings) console.log('[screen]', w)

}
