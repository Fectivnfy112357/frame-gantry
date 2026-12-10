/**
 * 路径 A：位图音调源 → 引擎网点屏 → 参考帧复刻。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/tidal-a.mjs
 * 产物：out/demo/tidal-a/frame-00000.png
 *
 * 谁给了什么：
 *   人物明暗 = 外部素材（assets/ref-tone-gray8-596x303.raw，从参考帧反解的灰度音调图，非引擎产出）
 *   网点几何 / 两区掩码 / 斜切 / 分隔线 / 配色 / 采样（scale=2,bilinear,gamma=1）= 引擎算出
 * 这里没有手画点，也没有预烘焙点阵：点由 raster.halftone 按参数从音调图算出来。
 */
import { readFileSync, statSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  composeProject,
  definePaletteDoc,
  defineRasterChainDoc,
  drawFrame,
  renderFrames
} from '../../../packages/sdk/api/src/authoring.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'tidal-a')
const TONE = join(HERE, 'assets', 'ref-tone-gray8-596x303.raw')

const WIDTH = 1191
const HEIGHT = 606
const slope = -0.267
const len = Math.hypot(slope, 1)
const normal = [1 / len, -slope / len]
const onLine = [730, 0]

const bytes = new Uint8Array(readFileSync(TONE))
const tonal = {
  spec: {
    kind: 'tonal-source',
    schemaVersion: 1,
    id: 'asset.ref-tone',
    width: 595,
    height: 303,
    format: 'gray8',
    sample: { scale: [2, 2], filter: 'bilinear', channel: 'luma', gamma: 1 }
  },
  bytes
}

const chain = defineRasterChainDoc({
  kind: 'raster-chain',
  schemaVersion: 1,
  id: 'chain.tidal-a',
  source: { kind: 'layer', ref: 'asset.ref-tone' },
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
        ground: '#e00080',
        ink: '#990854',
        radius: { min: 0, max: 0.4 },
        mapping: 'area',
        polarity: 'screen'
      },
      {
        id: 'region.noir',
        mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [normal[0], normal[1]] },
        ground: '#121413',
        ink: '#c7c8c7',
        radius: { min: 0, max: 0.4 },
        mapping: 'area',
        polarity: 'screen',
        divider: { width: 3, color: '#22181e' }
      }
    ]
  }
})

const palette = definePaletteDoc({ kind: 'palette', schemaVersion: 1, id: 'tidal-a-palette', ramps: {} })

const project = composeProject({
  id: 'demo.tidal-a',
  fps: 24,
  canvas: { width: WIDTH, height: HEIGHT },
  cell: 1,
  upscale: 1,
  palette,
  chain,
  tonal,
  durationFrames: 1,
  background: '#000000'
})

mkdirSync(OUT, { recursive: true })
const t0 = Date.now()
const result = await renderFrames(project, { outDir: OUT, range: 0 })
for (const f of result.frames) console.log('[render]', f.path.replace(REPO + '/', ''), statSync(f.path).size + 'B', 'sha256=' + f.sha256.slice(0, 16))
console.log('[render]', (Date.now() - t0) + 'ms')
for (const w of result.observations.warnings) console.log('[screen]', w)

// ---- 墨量往返自检：引擎输出的每格墨量 vs 音调图给出的目标墨量 ----
const { image } = drawFrame(project.spec, 0)
const pitch = 10
const inRight = (x, y) => normal[0] * (x - onLine[0]) + normal[1] * (y - onLine[1]) >= 0
const lum = (i) => (0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2]) / 255
const errs = []
for (let cy = 0; cy + pitch <= HEIGHT; cy += pitch) {
  for (let cx = 0; cx + pitch <= WIDTH; cx += pitch) {
    const right = inRight(cx + pitch / 2, cy + pitch / 2)
    let hit = 0
    for (let y = cy; y < cy + pitch; y++) {
      for (let x = cx; x < cx + pitch; x++) {
        const l = lum((y * image.width + x) * 4)
        hit += right ? (l > 0.55 ? 1 : 0) : (l < 0.25 ? 1 : 0)
      }
    }
    const cov = hit / (pitch * pitch)
    // 目标墨量：音调图同一格（采样器 scale=2 → 源坐标 = 目标/2）
    let sum = 0
    let n = 0
    for (let y = cy; y < cy + pitch; y++) {
      for (let x = cx; x < cx + pitch; x++) {
        const sx = Math.min(594, Math.max(0, Math.round((x + 0.5) / 2 - 0.5)))
        const sy = Math.min(302, Math.max(0, Math.round((y + 0.5) / 2 - 0.5)))
        sum += bytes[sy * 595 + sx] / 255
        n++
      }
    }
    errs.push(Math.abs(cov - sum / n))
  }
}
errs.sort((p, q) => p - q)
const mean = errs.reduce((a2, b) => a2 + b, 0) / errs.length
console.log('[check] 墨量往返误差 格数=' + errs.length, 'mean=' + mean.toFixed(4), 'p95=' + errs[Math.floor(errs.length * 0.95)].toFixed(4), 'max=' + errs[errs.length - 1].toFixed(4))
console.log('[check] 点径上限 0.40·pitch → 最大墨量 ' + (Math.PI * 0.4 * 0.4).toFixed(3))
