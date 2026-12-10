/**
 * 路径 B（第三版）：按「网点尺度」重画的二次元少女（纯参数化，不读位图）。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/tidal-b3.mjs
 * 产物：out/demo/tidal-b3/frame-00000.png
 *
 * 设计口径：pitch=10 时一个头约 30 格，五官必须按「格」设计——
 * 眼 6 格宽、虹膜 3 格、瞳孔 1.5 格、睫毛/眉 1.2 格厚、刘海是跨 3–5 格的深色带。
 * 明暗走 tone 直通（连续音调）+ formShade（距离场）+ edgeBoost，网点由引擎算出。
 */
import { mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  composeProject, checkDoc, defineShapeDoc, definePaletteDoc, defineRasterChainDoc, renderFrames
} from '../../../packages/sdk/api/src/authoring.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'tidal-b3')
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

// 音调 = 占最大点径的比例（mapping:'ink'，max 0.4 → r = 4px·√tone）
const T = { ink: 0.04, hairDark: 0.1, hair: 0.17, hairLit: 0.27, skinShadow: 0.75, skin: 1.6, skinLit: 2.05, cloth: 0.3, clothLit: 0.55, white: 2.8, iris: 0.34, lip: 0.24, glint: 3.9 }

let order = 0
const parts = []
const P = (spec) => { parts.push({ ...spec, order: (order += 10) }) }

// ============ 左：正面少女（头 300x340） ============
const LX = 300, LY = 250
P({ id: 'L.hairBack', geometry: { path: d(ell(LX, LY - 6, 150, 168)) }, fill: { ramp: 'tone', level: T.hairDark }, formShade: { radiusCells: 34, near: 0.07, far: 0.28 } })
// 侧发（框住脸）
P({ id: 'L.lockL', geometry: { path: poly([[LX - 148, 200], [LX - 96, 214], [LX - 108, 400], [LX - 140, 412], [LX - 158, 320]]) }, fill: { ramp: 'tone', level: T.hair }, formShade: { radiusCells: 16, near: 0.1, far: 0.34 } })
P({ id: 'L.lockR', geometry: { path: poly([[LX + 148, 200], [LX + 96, 214], [LX + 108, 400], [LX + 140, 412], [LX + 158, 320]]) }, fill: { ramp: 'tone', level: T.hairDark }, formShade: { radiusCells: 16, near: 0.08, far: 0.26 } })
// 脸：额头宽、下巴收（不是椭圆）
P({ id: 'L.face', geometry: { path: d([
  ['M', LX, 122], ['C', LX + 62, 122, LX + 96, 168, LX + 96, 226],
  ['C', LX + 96, 300, LX + 54, 366, LX, 392],
  ['C', LX - 54, 366, LX - 96, 300, LX - 96, 226],
  ['C', LX - 96, 168, LX - 62, 122, LX, 122], ['Z']
]) }, fill: { ramp: 'tone', level: T.skin }, formShade: { radiusCells: 46, near: T.skinShadow, far: T.skinLit } })
// 刘海三条（跨 3–6 格的深色带；这是「有头发」的主要读法）
P({ id: 'L.bangC', geometry: { path: poly([[LX - 44, 118], [LX + 44, 118], [LX + 30, 214], [LX - 6, 246], [LX - 34, 212]]) }, fill: { ramp: 'tone', level: T.hairLit }, formShade: { radiusCells: 18, near: 0.12, far: 0.42 } })
P({ id: 'L.bangL', geometry: { path: poly([[LX - 118, 136], [LX - 44, 116], [LX - 34, 208], [LX - 84, 232], [LX - 122, 196]]) }, fill: { ramp: 'tone', level: T.hair }, formShade: { radiusCells: 18, near: 0.1, far: 0.34 } })
P({ id: 'L.bangR', geometry: { path: poly([[LX + 44, 116], [LX + 118, 136], [LX + 122, 196], [LX + 84, 232], [LX + 34, 208]]) }, fill: { ramp: 'tone', level: T.hairDark }, formShade: { radiusCells: 18, near: 0.08, far: 0.26 } })
// 眼：白 60x40（6x4 格）、虹膜 30、瞳孔 16、高光 10
for (const s of [-1, 1]) {
  const ex = LX + s * 50
  P({ id: 'L.eyeW' + s, geometry: { path: d(ell(ex, 264, 30, 20)) }, fill: { ramp: 'tone', level: T.white } })
  P({ id: 'L.iris' + s, geometry: { path: d(ell(ex, 266, 15, 16)) }, fill: { ramp: 'tone', level: T.iris } })
  P({ id: 'L.pupil' + s, geometry: { path: d(ell(ex, 268, 8, 9)) }, fill: { ramp: 'tone', level: T.ink } })
  P({ id: 'L.glint' + s, geometry: { path: d(ell(ex - 7, 256, 6, 6)) }, fill: { ramp: 'tone', level: T.glint } })
  P({ id: 'L.lash' + s, geometry: { path: poly([[ex - 32, 254], [ex + 32, 254], [ex + 28, 240], [ex - 28, 240]]) }, fill: { ramp: 'tone', level: T.ink } })
  P({ id: 'L.brow' + s, geometry: { path: poly([[ex - 30, 222], [ex + 30, 214], [ex + 30, 228], [ex - 30, 236]]) }, fill: { ramp: 'tone', level: T.ink } })
}
P({ id: 'L.cheekL', geometry: { path: d(ell(LX - 62, 316, 34, 22)) }, fill: { ramp: 'tone', level: 1.15 } })
P({ id: 'L.cheekR', geometry: { path: d(ell(LX + 62, 316, 34, 22)) }, fill: { ramp: 'tone', level: 1.15 } })
P({ id: 'L.jaw', geometry: { path: poly([[LX - 52, 350], [LX + 52, 350], [LX + 34, 380], [LX - 34, 380]]) }, fill: { ramp: 'tone', level: 1.0 } })
P({ id: 'L.nose', geometry: { path: poly([[LX - 4, 300], [LX + 12, 308], [LX - 6, 318]]) }, fill: { ramp: 'tone', level: T.skinShadow } })
P({ id: 'L.lips', geometry: { path: d(ell(LX, 344, 20, 10)) }, fill: { ramp: 'tone', level: T.lip } })
// 颈 / 肩 / 领
P({ id: 'L.neck', geometry: { path: poly([[LX - 30, 358], [LX + 30, 358], [LX + 34, 440], [LX - 34, 440]]) }, fill: { ramp: 'tone', level: T.skinShadow }, formShade: { radiusCells: 12, near: 0.7, far: 1.2 } })
P({ id: 'L.body', geometry: { path: d([['M', 96, 606], ['C', 124, 476, 212, 430, LX, 424], ['C', 388, 430, 476, 476, 504, 606], ['Z']]) }, fill: { ramp: 'tone', level: T.cloth }, formShade: { radiusCells: 30, near: 0.2, far: 0.52 } })
P({ id: 'L.collar', geometry: { path: poly([[LX - 54, 432], [LX, 466], [LX + 54, 432], [LX + 40, 418], [LX, 444], [LX - 40, 418]]) }, fill: { ramp: 'tone', level: T.clothLit } })

// ============ 右：侧脸少女 ============
const RX = 900, RY = 244
P({ id: 'R.hairBack', geometry: { path: d(ell(RX - 10, RY - 4, 156, 172)) }, fill: { ramp: 'tone', level: T.hairDark }, formShade: { radiusCells: 36, near: 0.07, far: 0.3 } })
P({ id: 'R.hairFall', geometry: { path: d([['M', 1010, 200], ['C', 1092, 280, 1128, 380, 1138, 470], ['C', 1144, 532, 1146, 572, 1146, 606], ['L', 1030, 606], ['C', 1040, 512, 1020, 396, 986, 320], ['Z']]) }, fill: { ramp: 'tone', level: T.hair }, formShade: { radiusCells: 24, near: 0.1, far: 0.36 } })
// 侧脸：额 → 鼻 → 唇 → 下颌 → 耳下
P({ id: 'R.face', geometry: { path: d([
  ['M', 906, 104], ['C', 962, 108, 1000, 148, 1010, 200],
  ['C', 1020, 252, 1010, 318, 980, 360],
  ['C', 950, 400, 908, 420, 868, 416],
  ['C', 830, 412, 800, 392, 782, 366],
  ['C', 766, 342, 758, 320, 756, 300],
  ['C', 738, 292, 730, 276, 736, 262],
  ['C', 726, 248, 736, 232, 752, 226],
  ['C', 760, 182, 792, 132, 836, 112],
  ['C', 858, 102, 882, 100, 906, 104], ['Z']
]) }, fill: { ramp: 'tone', level: T.skin }, formShade: { radiusCells: 46, near: T.skinShadow, far: T.skinLit } })
// 侧脸刘海（从额前扫到耳后，跨 4–8 格）
P({ id: 'R.bang', geometry: { path: poly([[742, 268], [872, 138], [944, 146], [964, 196], [896, 214], [812, 246], [766, 292]]) }, fill: { ramp: 'tone', level: T.hairLit }, formShade: { radiusCells: 20, near: 0.12, far: 0.44 } })
P({ id: 'R.bang2', geometry: { path: poly([[736, 300], [788, 292], [880, 232], [946, 200], [960, 246], [860, 286], [780, 330]]) }, fill: { ramp: 'tone', level: T.hair }, formShade: { radiusCells: 18, near: 0.1, far: 0.34 } })
// 眼：白 56x38、虹膜 28、瞳孔 15
P({ id: 'R.eyeW', geometry: { path: d(ell(858, 286, 28, 19)) }, fill: { ramp: 'tone', level: T.white } })
P({ id: 'R.iris', geometry: { path: d(ell(852, 288, 14, 15)) }, fill: { ramp: 'tone', level: T.iris } })
P({ id: 'R.pupil', geometry: { path: d(ell(850, 290, 7, 8)) }, fill: { ramp: 'tone', level: T.ink } })
P({ id: 'R.glint', geometry: { path: d(ell(846, 278, 5, 5)) }, fill: { ramp: 'tone', level: T.glint } })
P({ id: 'R.lash', geometry: { path: poly([[828, 276], [888, 276], [884, 260], [832, 260]]) }, fill: { ramp: 'tone', level: T.ink } })
P({ id: 'R.brow', geometry: { path: poly([[824, 244], [886, 236], [886, 250], [824, 258]]) }, fill: { ramp: 'tone', level: T.ink } })
P({ id: 'R.cheek', geometry: { path: d(ell(806, 330, 30, 24)) }, fill: { ramp: 'tone', level: 1.1 } })
P({ id: 'R.jaw', geometry: { path: poly([[786, 352], [880, 356], [860, 392], [800, 388]]) }, fill: { ramp: 'tone', level: 0.95 } })
P({ id: 'R.nose', geometry: { path: poly([[732, 282], [750, 292], [732, 300]]) }, fill: { ramp: 'tone', level: T.skinShadow } })
P({ id: 'R.lips', geometry: { path: d(ell(742, 312, 15, 10)) }, fill: { ramp: 'tone', level: T.lip } })
P({ id: 'R.neck', geometry: { path: poly([[876, 396], [944, 392], [950, 486], [872, 486]]) }, fill: { ramp: 'tone', level: T.skinShadow }, formShade: { radiusCells: 12, near: 0.7, far: 1.2 } })
P({ id: 'R.body', geometry: { path: d([['M', 660, 606], ['C', 700, 506, 790, 470, RX, 468], ['C', 1010, 472, 1096, 516, 1136, 606], ['Z']]) }, fill: { ramp: 'tone', level: T.cloth }, formShade: { radiusCells: 30, near: 0.2, far: 0.52 } })
P({ id: 'R.collar', geometry: { path: poly([[850, 474], [890, 510], [932, 474], [918, 462], [890, 490], [864, 462]]) }, fill: { ramp: 'tone', level: T.clothLit } })

// 所有部件绑 root（形变由 attach 默认 root 承担）
for (const p of parts) p.bind = { joint: 'root' }

const shape = defineShapeDoc({ kind: 'shape', schemaVersion: 1, id: 'shape.tidal-b3', units: 'design', parts })
const hex = (v) => { const n = Math.round(Math.max(0, Math.min(1, v)) * 255); return '#' + n.toString(16).padStart(2, '0').repeat(3) }
const palette = definePaletteDoc({
  kind: 'palette', schemaVersion: 1, id: 'tidal-b3-palette',
  ramps: { tone: [hex(0), hex(0.25), hex(0.5), hex(0.75), hex(1)], tide: ['#e00080', '#e00080', '#e00080'] }
})
const chain = defineRasterChainDoc({
  kind: 'raster-chain', schemaVersion: 1, id: 'chain.tidal-b3',
  source: { kind: 'layer', ref: 'shape.tidal-b3' },
  grid: { cell: 1, anchor: [0, 0] },
  ops: [],
  screen: {
    kind: 'halftone', pitch: 10, angle: 0, phase: [5.5, 5.5], dotShape: 'round',
    curve: { gamma: 1, contrast: 1 },
    edgeBoost: { radiusPx: 4, amount: 0.32 },
    regions: [
      { id: 'region.tide', mask: { kind: 'halfplane', point: onLine, normal: [-nrm[0], -nrm[1]] }, ground: '#e00080', ink: '#990854', radius: { min: 0, max: 0.4 }, mapping: 'ink', polarity: 'screen' },
      { id: 'region.noir', mask: { kind: 'halfplane', point: onLine, normal: [nrm[0], nrm[1]] }, ground: '#121413', ink: '#c7c8c7', radius: { min: 0, max: 0.4 }, mapping: 'ink', polarity: 'screen', divider: { width: 3, color: '#22181e' } }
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
if (process.env.NO_RUN === '1') {
  // 供探针导入
} else {
const project = composeProject({ id: 'demo.tidal-b3', fps: 24, canvas: { width: WID, height: HEI }, cell: 1, upscale: 1, shape, palette, chain, durationFrames: 1, background: '#0a0a0a' })
mkdirSync(OUT, { recursive: true })
const t0 = Date.now()
const result = await renderFrames(project, { outDir: OUT, range: 0 })
for (const f of result.frames) console.log('[render]', f.path.replace(REPO + '/', ''), statSync(f.path).size + 'B', 'sha256=' + f.sha256.slice(0, 16))
console.log('[render]', (Date.now() - t0) + 'ms', 'layers=' + result.observations.layers)
for (const w of result.observations.warnings) console.log('[screen]', w)
}
