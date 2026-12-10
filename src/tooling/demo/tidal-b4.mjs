/**
 * 路径 B（第四版）：按「网点尺度 + 拉开的音调直方图」重画两个大眼少女。纯参数化，不读位图。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/tidal-b4.mjs
 * 产物：out/demo/tidal-b4/frame-00000.png
 *
 * 音调表（mapping:'ink'，max=0.4·pitch=4px，r=4·√tone）：
 *   背景 0.08 | 发 0.05–0.17 | 脸 0.55–0.75 | 眼白 0.90 | 虹膜 0.14 | 睫毛/眉 0.02
 * 相邻可辨部位的点径差（右区）：脸 3.1 / 眼白 3.8 / 虹膜 1.1 / 睫毛 0 → 都 ≥0.5px。
 * 五官按格设计：眼 88px(8.8 格) 宽、睫毛 22px(2.2 格) 厚、唇 56px(5.6 格) 宽、眉 20px 厚。
 */
import { mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  composeProject, checkDoc, defineShapeDoc, definePaletteDoc, defineRasterChainDoc, renderFrames
} from '../../../packages/sdk/api/src/authoring.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'tidal-b4')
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

// 右区音调表（满量程；原图右侧是亮底暗洞）
const TR = {
  ink: 0.02, hairDark: 0.06, hair: 0.12, hairLit: 0.20,
  skinShadow: 0.55, skin: 0.63, skinLit: 0.75,
  cloth: 0.12, clothLit: 0.24,
  white: 0.90, iris: 0.14, lip: 0.26, glint: 1.0
}
// 左区音调表（整体淡一档；原图左侧人物就浮在洋红底上）
const TL = {
  ink: 0.02, hairDark: 0.12, hair: 0.18, hairLit: 0.26,
  skinShadow: 0.30, skin: 0.42, skinLit: 0.52,
  cloth: 0.22, clothLit: 0.3,
  white: 0.62, iris: 0.10, lip: 0.16, glint: 0.7
}

let order = 0
const parts = []
const P = (spec) => { parts.push({ ...spec, order: (order += 10), bind: { joint: 'root' } }) }

// ================= 左：正面少女（头 304×336，眼 88×54） =================
const LX = 300
const LY = 232
P({ id: 'L.hairBack', geometry: { path: d(ell(LX, LY, 152, 168)) }, fill: { ramp: 'tone', level: TL.hairDark }, formShade: { radiusCells: 40, near: 0.02, far: 0.12 } })
// 侧发两束
P({ id: 'L.lockL', geometry: { path: poly([[LX - 154, 196], [LX - 104, 212], [LX - 116, 404], [LX - 146, 418], [LX - 166, 322]]) }, fill: { ramp: 'tone', level: TL.hair }, formShade: { radiusCells: 20, near: 0.04, far: 0.16 } })
P({ id: 'L.lockR', geometry: { path: poly([[LX + 154, 196], [LX + 104, 212], [LX + 116, 404], [LX + 146, 418], [LX + 166, 322]]) }, fill: { ramp: 'tone', level: TL.hairDark }, formShade: { radiusCells: 20, near: 0.03, far: 0.12 } })
// 脸（额宽、下颌收）
P({ id: 'L.face', geometry: { path: d([
  ['M', LX, 94], ['C', LX + 66, 94, LX + 122, 140, LX + 122, 208],
  ['C', LX + 122, 302, LX + 64, 372, LX, 394],
  ['C', LX - 64, 372, LX - 122, 302, LX - 122, 208],
  ['C', LX - 122, 140, LX - 66, 94, LX, 94], ['Z']
]) }, fill: { ramp: 'tone', level: TL.skin }, formShade: { radiusCells: 52, near: TL.skinShadow, far: TL.skinLit } })
// 刘海三束（跨 5–9 格的深色块，明暗交替）
P({ id: 'L.bangC', geometry: { path: poly([[LX - 52, 96], [LX + 52, 96], [LX + 44, 196], [LX + 2, 226], [LX - 46, 192]]) }, fill: { ramp: 'tone', level: TL.hairLit }, formShade: { radiusCells: 24, near: 0.06, far: 0.28 } })
P({ id: 'L.bangL', geometry: { path: poly([[LX - 128, 132], [LX - 50, 94], [LX - 40, 190], [LX - 96, 216], [LX - 134, 184]]) }, fill: { ramp: 'tone', level: TL.hair }, formShade: { radiusCells: 24, near: 0.05, far: 0.22 } })
P({ id: 'L.bangR', geometry: { path: poly([[LX + 50, 94], [LX + 128, 132], [LX + 134, 184], [LX + 96, 216], [LX + 40, 190]]) }, fill: { ramp: 'tone', level: TL.hairDark }, formShade: { radiusCells: 24, near: 0.03, far: 0.14 } })
// 眼：白 88×54、虹膜 52、瞳孔 26、高光 18、睫毛 96×22、眉 88×20
for (const s of [-1, 1]) {
  const ex = LX + s * 62
  P({ id: 'L.eyeW' + s, geometry: { path: d(ell(ex, 258, 44, 27)) }, fill: { ramp: 'tone', level: TL.white } })
  P({ id: 'L.iris' + s, geometry: { path: d(ell(ex, 262, 26, 26)) }, fill: { ramp: 'tone', level: TL.iris } })
  P({ id: 'L.pupil' + s, geometry: { path: d(ell(ex, 264, 13, 14)) }, fill: { ramp: 'tone', level: TL.ink } })
  P({ id: 'L.glint' + s, geometry: { path: d(ell(ex - 12, 248, 9, 9)) }, fill: { ramp: 'tone', level: TL.glint } })
  P({ id: 'L.lash' + s, geometry: { path: poly([[ex - 48, 248], [ex + 48, 248], [ex + 44, 232], [ex - 44, 232]]) }, fill: { ramp: 'tone', level: TL.ink } })
  P({ id: 'L.brow' + s, geometry: { path: poly([[ex - 44, 206], [ex + 44, 196], [ex + 44, 214], [ex - 44, 224]]) }, fill: { ramp: 'tone', level: TL.ink } })
}
P({ id: 'L.nose', geometry: { path: poly([[LX - 6, 312], [LX + 18, 322], [LX - 8, 336]]) }, fill: { ramp: 'tone', level: TL.skinShadow } })
P({ id: 'L.lips', geometry: { path: d(ell(LX, 366, 28, 12)) }, fill: { ramp: 'tone', level: TL.lip } })
P({ id: 'L.neck', geometry: { path: poly([[LX - 36, 380], [LX + 36, 380], [LX + 40, 470], [LX - 40, 470]]) }, fill: { ramp: 'tone', level: TL.skinShadow }, formShade: { radiusCells: 16, near: 0.4, far: 0.6 } })
P({ id: 'L.body', geometry: { path: d([['M', 60, 606], ['C', 90, 480, 180, 440, LX, 432], ['C', 420, 440, 510, 480, 540, 606], ['Z']]) }, fill: { ramp: 'tone', level: TL.cloth }, formShade: { radiusCells: 36, near: 0.08, far: 0.2 } })
P({ id: 'L.collar', geometry: { path: poly([[LX - 64, 442], [LX, 480], [LX + 64, 442], [LX + 48, 426], [LX, 458], [LX - 48, 426]]) }, fill: { ramp: 'tone', level: TL.clothLit } })

// ================= 右：侧脸少女（眼 84×52） =================
const RX = 900
P({ id: 'R.hairBack', geometry: { path: d(ell(RX - 10, 236, 160, 176)) }, fill: { ramp: 'tone', level: TR.hairDark }, formShade: { radiusCells: 44, near: 0.02, far: 0.13 } })
P({ id: 'R.hairFall', geometry: { path: d([['M', 1016, 196], ['C', 1096, 276, 1132, 380, 1142, 472], ['C', 1148, 534, 1150, 574, 1150, 606], ['L', 1032, 606], ['C', 1044, 510, 1024, 394, 990, 316], ['Z']]) }, fill: { ramp: 'tone', level: TR.hair }, formShade: { radiusCells: 30, near: 0.04, far: 0.18 } })
P({ id: 'R.face', geometry: { path: d([
  ['M', 906, 100], ['C', 966, 104, 1006, 146, 1016, 200],
  ['C', 1026, 254, 1016, 320, 986, 362],
  ['C', 954, 402, 910, 422, 868, 418],
  ['C', 828, 414, 798, 394, 780, 366],
  ['C', 764, 342, 756, 318, 754, 298],
  ['C', 736, 290, 728, 274, 734, 260],
  ['C', 724, 246, 734, 230, 750, 224],
  ['C', 758, 180, 790, 130, 834, 110],
  ['C', 856, 100, 882, 96, 906, 100], ['Z']
]) }, fill: { ramp: 'tone', level: TR.skin }, formShade: { radiusCells: 52, near: TR.skinShadow, far: TR.skinLit } })
// 侧脸刘海：两束从额前扫到耳后
P({ id: 'R.bang1', geometry: { path: poly([[744, 266], [878, 134], [952, 144], [972, 198], [900, 214], [808, 248], [762, 302]]) }, fill: { ramp: 'tone', level: TR.hairLit }, formShade: { radiusCells: 26, near: 0.05, far: 0.3 } })
P({ id: 'R.bang2', geometry: { path: poly([[736, 302], [788, 292], [878, 232], [946, 198], [962, 248], [858, 288], [776, 336]]) }, fill: { ramp: 'tone', level: TR.hair }, formShade: { radiusCells: 24, near: 0.04, far: 0.2 } })
P({ id: 'R.eyeW', geometry: { path: d(ell(866, 272, 44, 30)) }, fill: { ramp: 'tone', level: TR.white } })
P({ id: 'R.iris', geometry: { path: d(ell(858, 276, 21, 22)) }, fill: { ramp: 'tone', level: TR.iris } })
P({ id: 'R.pupil', geometry: { path: d(ell(856, 278, 10, 11)) }, fill: { ramp: 'tone', level: TR.ink } })
P({ id: 'R.glint', geometry: { path: d(ell(848, 262, 9, 9)) }, fill: { ramp: 'tone', level: TR.glint } })
P({ id: 'R.lash', geometry: { path: poly([[822, 250], [912, 250], [908, 236], [826, 236]]) }, fill: { ramp: 'tone', level: TR.ink } })
P({ id: 'R.brow', geometry: { path: poly([[818, 212], [906, 202], [906, 220], [818, 230]]) }, fill: { ramp: 'tone', level: TR.ink } })
// 侧脸轮廓亮边（沿额头—鼻—唇—下颌的外缘，测试"沿轮廓的形体光"）
P({ id: 'R.rim', geometry: { path: d([
  ['M', 906, 102], ['C', 964, 106, 1004, 148, 1014, 200],
  ['C', 1024, 254, 1014, 320, 984, 362], ['C', 952, 402, 910, 422, 868, 418],
  ['L', 862, 406], ['C', 902, 410, 940, 392, 972, 354],
  ['C', 1002, 314, 1012, 252, 1002, 200], ['C', 992, 150, 956, 118, 906, 114], ['Z']
]) }, fill: { ramp: 'tone', level: TR.glint } })
P({ id: 'R.jawShade', geometry: { path: poly([[790, 344], [884, 352], [858, 400], [800, 384]]) }, fill: { ramp: 'tone', level: 0.42 } })
P({ id: 'R.cheekShade', geometry: { path: d(ell(806, 322, 34, 26)) }, fill: { ramp: 'tone', level: 0.46 } })
P({ id: 'R.nose', geometry: { path: poly([[730, 282], [752, 292], [730, 300]]) }, fill: { ramp: 'tone', level: TR.skinShadow } })
P({ id: 'R.lips', geometry: { path: d(ell(746, 330, 20, 9)) }, fill: { ramp: 'tone', level: TR.lip } })
P({ id: 'R.neck', geometry: { path: poly([[874, 398], [944, 394], [950, 488], [870, 488]]) }, fill: { ramp: 'tone', level: TR.skinShadow }, formShade: { radiusCells: 16, near: 0.4, far: 0.6 } })
P({ id: 'R.body', geometry: { path: d([['M', 650, 606], ['C', 690, 502, 786, 466, RX, 462], ['C', 1016, 468, 1104, 512, 1146, 606], ['Z']]) }, fill: { ramp: 'tone', level: TR.cloth }, formShade: { radiusCells: 36, near: 0.08, far: 0.2 } })
P({ id: 'R.collar', geometry: { path: poly([[842, 470], [890, 508], [940, 470], [924, 456], [890, 486], [858, 456]]) }, fill: { ramp: 'tone', level: TR.clothLit } })

const shape = defineShapeDoc({ kind: 'shape', schemaVersion: 1, id: 'shape.tidal-b4', units: 'design', parts })
const hex = (v) => { const n = Math.round(Math.max(0, Math.min(1, v)) * 255); return '#' + n.toString(16).padStart(2, '0').repeat(3) }
const palette = definePaletteDoc({
  kind: 'palette', schemaVersion: 1, id: 'tidal-b4-palette',
  // 2 档 ramp → maxLevel=1 → level 直接就是音调（0..1），不再被归一化分母吃掉
  ramps: { tone: [hex(0), hex(1)] }
})
const chain = defineRasterChainDoc({
  kind: 'raster-chain', schemaVersion: 1, id: 'chain.tidal-b4',
  source: { kind: 'layer', ref: 'shape.tidal-b4' },
  grid: { cell: 1, anchor: [0, 0] },
  ops: [],
  screen: {
    kind: 'halftone', pitch: 10, angle: 0, phase: [5.5, 5.5], dotShape: 'round',
    curve: { gamma: 1, contrast: 1 },
    edgeBoost: { radiusPx: 4, amount: 0.3 },
    regions: [
      // 左区整体压淡（参考帧左侧人物本来就淡）；右区把底色抬掉（黑底无点）
      { id: 'region.tide', mask: { kind: 'halfplane', point: onLine, normal: [-nrm[0], -nrm[1]] }, ground: '#e00080', ink: '#990854', radius: { min: 0, max: 0.4 }, mapping: 'ink', polarity: 'screen', tone: { scale: 1 } },
      { id: 'region.noir', mask: { kind: 'halfplane', point: onLine, normal: [nrm[0], nrm[1]] }, ground: '#121413', ink: '#c7c8c7', radius: { min: 0, max: 0.4 }, mapping: 'ink', polarity: 'screen', tone: { black: 0.24 }, divider: { width: 3, color: '#22181e' } }
    ]
  }
})
const checks = { shape: checkDoc(shape, 'shape', palette), palette: checkDoc(palette), chain: checkDoc(chain) }
for (const [k, v] of Object.entries(checks)) {
  console.log('[check]', k, v.ok ? 'ok' : 'FAILED', 'errors=' + v.errors.length)
  for (const e of v.errors) console.log('   ', e.code, e.pointer, '-', e.detail)
}
if (Object.values(checks).some((v) => !v.ok)) process.exit(1)

export { shape, palette, chain }
if (process.env.NO_RUN !== '1') {
  const project = composeProject({ id: 'demo.tidal-b4', fps: 24, canvas: { width: WID, height: HEI }, cell: 1, upscale: 1, shape, palette, chain, durationFrames: 1, background: '#0a0a0a', baseTone: 0.19 })
  mkdirSync(OUT, { recursive: true })
  const t0 = Date.now()
  const result = await renderFrames(project, { outDir: OUT, range: 0 })
  for (const f of result.frames) console.log('[render]', f.path.replace(REPO + '/', ''), statSync(f.path).size + 'B', 'sha256=' + f.sha256.slice(0, 16))
  console.log('[render]', (Date.now() - t0) + 'ms', 'layers=' + result.observations.layers)
  for (const w of result.observations.warnings) console.log('[screen]', w)
}
