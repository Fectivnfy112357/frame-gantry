/**
 * 交叉验证：把参考帧自己的音调场喂进 raster.halftone，看引擎能不能复现它的网点结构。
 *
 * 这一步不是"用手画点凑一张像的图"：点全部由 applyScreens 按参数算出。
 * 输入是参考帧解码出的裸 RGB（解码不属于引擎，见文件头的命令），输出是引擎打的网点。
 *
 * 跑法：
 *   python3 -c "from PIL import Image; Image.open('<ref.jpg>').convert('RGB').save('/tmp/ref-rgb.raw','raw')"
 *   node --experimental-strip-types src/tooling/demo/screen-reference.mjs /tmp/ref-rgb.raw 1191 606
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyScreens, meanLuminance } from '../../../packages/engine/raster/src/index.ts'
import { encodePng } from '../../../packages/engine/authoring/src/rasterize/png.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const OUT = join(REPO, 'out', 'demo', 'tidal-frame')

const [rawPath, wArg, hArg] = process.argv.slice(2)
const width = Number(wArg ?? 1191)
const height = Number(hArg ?? 606)
const raw = readFileSync(rawPath)
if (raw.length !== width * height * 3) {
  console.error('raw size mismatch: got', raw.length, 'expect', width * height * 3)
  process.exit(1)
}

// 参考帧本身就是网点图，它的"明度"不能用 RGB 直接取（洋红底本身的亮度会污染测量）。
// 正确做法是把它还原成**音调场**：逐格统计墨量（该格被点占掉的比例）作为灰度值，
// 再让引擎按 mapping:'area' 打回去。这样比较的是"墨量 → 网点 → 墨量"的往返，
// 而不是拿网点图当照片二次模糊。measuredTone 是 harness 的测量步骤，不属于引擎。
const pitch = 10
const slopeT = -0.267
const lenT = Math.hypot(slopeT, 1)
const normalT = [1 / lenT, -slopeT / lenT]
const onLineT = [730, 0]
const inRight = (x, y) => normalT[0] * (x - onLineT[0]) + normalT[1] * (y - onLineT[1]) >= 0

const tone = new Float32Array(width * height)
for (let cy = 0; cy < height; cy += pitch) {
  for (let cx = 0; cx < width; cx += pitch) {
    // 该格属于哪个区，就用哪个区的"墨"判据（左=暗点，右=亮点）
    const right = inRight(cx + pitch / 2, cy + pitch / 2)
    let hit = 0
    let tot = 0
    for (let y = cy; y < Math.min(cy + pitch, height); y++) {
      for (let x = cx; x < Math.min(cx + pitch, width); x++) {
        const i = (y * width + x) * 3
        const l = (0.299 * raw[i] + 0.587 * raw[i + 1] + 0.114 * raw[i + 2]) / 255
        hit += right ? (l > 0.55 ? 1 : 0) : (l < 0.25 ? 1 : 0)
        tot++
      }
    }
    const cov = tot > 0 ? hit / tot : 0
    for (let y = cy; y < Math.min(cy + pitch, height); y++) {
      for (let x = cx; x < Math.min(cx + pitch, width); x++) tone[y * width + x] = cov
    }
  }
}
const blur = 0
const src = { width, height, data: new Uint8ClampedArray(width * height * 4) }
const lum = new Float32Array(width * height)
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3
    lum[y * width + x] = (0.299 * raw[i] + 0.587 * raw[i + 1] + 0.114 * raw[i + 2]) / 255
  }
}
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    let sum = 0
    let n = 0
    for (let dy = -blur; dy <= blur; dy++) {
      for (let dx = -blur; dx <= blur; dx++) {
        const sx = x + dx
        const sy = y + dy
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue
        sum += lum[sy * width + sx]
        n++
      }
    }
    const v = Math.round(255 * (blur === 0 ? tone[y * width + x] : sum / n))
    const o = (y * width + x) * 4
    src.data[o] = v
    src.data[o + 1] = v
    src.data[o + 2] = v
    src.data[o + 3] = 255
  }
}
console.log('[src] 音调场平均明度', meanLuminance(src).toFixed(3))

const slope = -0.267
const xAtY0 = 730
const len = Math.hypot(slope, 1)
const normal = [1 / len, -slope / len]
const onLine = [xAtY0, 0]

const screens = [
  {
    id: 'ref.tide',
    pitch: 10,
    angle: 0,
    phase: [5.5, 5.5],
    polarity: 'screen',
    radius: { min: 0, max: 0.38 },
    mapping: 'area',
    curve: { gamma: 1.0, contrast: 1.0 },
    dotShape: 'round',
    ground: '#e00080',
    ink: '#990854',
    mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [-normal[0], -normal[1]] }
  },
  {
    id: 'ref.noir',
    pitch: 10,
    angle: 0,
    phase: [5.5, 5.5],
    polarity: 'screen',
    radius: { min: 0, max: 0.38 },
    mapping: 'area',
    curve: { gamma: 1.0, contrast: 1.0 },
    dotShape: 'round',
    ground: '#121413',
    ink: '#c7c8c7',
    mask: { kind: 'halfplane', point: [onLine[0], onLine[1]], normal: [normal[0], normal[1]] },
    divider: { width: 3, color: '#22181e' }
  }
]

const result = applyScreens(src, screens, (hex) => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
})
mkdirSync(OUT, { recursive: true })
const png = encodePng(result.image)
writeFileSync(join(OUT, 'reference-rescreened.png'), png)
console.log('[screen] dots=' + result.observations.dots, 'radiusUsed=[' + result.observations.radiusUsed.map((n) => n.toFixed(3)).join(',') + ']')
console.log('[out] out/demo/tidal-frame/reference-rescreened.png', png.length + 'B')

// 结构对比：垂直/水平统计点的覆盖率与间距一致性（与参考帧同口径：40x40 窗口）
const cellCov = (img, x0, y0, isInk) => {
  let hit = 0
  let tot = 0
  for (let y = y0; y < y0 + 40 && y < img.height; y++) {
    for (let x = x0; x < x0 + 40 && x < img.width; x++) {
      const i = (y * img.width + x) * 4
      hit += isInk([img.data[i], img.data[i + 1], img.data[i + 2]]) ? 1 : 0
      tot++
    }
  }
  return hit / tot
}
// 左区点色 #990854 ≈ 0.19 亮度，底色 #e00080 ≈ 0.32，用亮度阈值区分（不用均值，避免饱和色误判）
const dark = (p) => (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255 < 0.25
const bright = (p) => (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255 > 0.55
const covsL = []
for (let y = 80; y < 480; y += 40) for (let x = 60; x < 480; x += 40) covsL.push(cellCov(result.image, x, y, dark))
covsL.sort((a, b) => a - b)
const covsR = []
for (let y = 80; y < 480; y += 40) for (let x = 800; x < 1140; x += 40) covsR.push(cellCov(result.image, x, y, bright))
covsR.sort((a, b) => a - b)
console.log('[cmp] 引擎重打 左区覆盖率 min/中位/max = ' + covsL[0].toFixed(2) + ' / ' + covsL[covsL.length >> 1].toFixed(2) + ' / ' + covsL[covsL.length - 1].toFixed(2))
console.log('[cmp] 引擎重打 右区覆盖率 min/中位/max = ' + covsR[0].toFixed(2) + ' / ' + covsR[covsR.length >> 1].toFixed(2) + ' / ' + covsR[covsR.length - 1].toFixed(2))
console.log('[cmp] 参考帧实测        左区 0.00 / 0.03 / 0.45   右区 0.00 / 0.08 / 0.50')
