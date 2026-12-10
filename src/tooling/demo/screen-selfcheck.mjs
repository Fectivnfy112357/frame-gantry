/**
 * 网点屏自检（可执行判据，不依赖门禁框架）。
 *
 * 跑法：node --experimental-strip-types src/tooling/demo/screen-selfcheck.mjs
 * 检查四项：覆墨单调 / 墨量往返误差 / 点径夹取 / 相位偏差。
 */
import { applyScreens } from '../../../packages/engine/raster/src/index.ts'

const W = 400
const H = 200
const PITCH = 10
const resolve = (hex) => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const fail = []

const levels = 8
const src = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const g = Math.floor((x / W) * levels) / (levels - 1)
    const v = Math.round(255 * g)
    const i = (y * W + x) * 4
    src.data[i] = v
    src.data[i + 1] = v
    src.data[i + 2] = v
    src.data[i + 3] = 255
  }
}

const screen = {
  id: 'selfcheck',
  pitch: PITCH,
  angle: 0,
  phase: [PITCH / 2 + 0.5, PITCH / 2 + 0.5],
  polarity: 'screen',
  mapping: 'area',
  radius: { min: 0, max: 0.4 },
  dotShape: 'round',
  ground: '#000000',
  ink: '#ffffff'
}

const out = applyScreens(src, [screen], resolve)
const covOf = (img, x0, x1) => {
  let hit = 0
  let n = 0
  for (let y = 0; y < img.height; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4
      hit += (0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]) / 255
      n++
    }
  }
  return hit / n
}

const targets = []
const measured = []
for (let k = 0; k < levels; k++) {
  const x0 = Math.floor((k / levels) * W) + 2
  const x1 = Math.floor(((k + 1) / levels) * W) - 2
  targets.push(covOf(src, x0, x1))
  measured.push(covOf(out.image, x0, x1))
}
let mono = true
for (let i = 1; i < measured.length; i++) if ((measured[i]) < (measured[i - 1]) - 0.01) mono = false
if (!mono) fail.push('覆墨不单调')
console.log('[1] 覆墨单调 ' + (mono ? 'PASS' : 'FAIL') + '  实测 ' + measured.map((v) => v.toFixed(2)).join(' / '))

// 目标墨量先按点径上限截断（π·max²）再比：超出部分是被刻意夹掉的，不计入误差
const cap = Math.PI * 0.4 * 0.4
let sum = 0
let rawSum = 0
for (let i = 0; i < targets.length; i++) {
  sum += Math.abs(measured[i] - Math.min(cap, targets[i]))
  rawSum += Math.abs(measured[i] - targets[i])
}
const meanErr = sum / targets.length
const rawErr = rawSum / targets.length
console.log('[2] 墨量往返平均绝对误差 ' + meanErr.toFixed(4) + '（未截断 ' + rawErr.toFixed(4) + '，上限 ' + cap.toFixed(3) + '）' + (meanErr <= 0.03 ? '  PASS (<=0.03)' : '  FAIL'))
if (meanErr > 0.03) fail.push('墨量往返误差 ' + meanErr.toFixed(4))

const rMax = out.observations.radiusUsed[1]
console.log('[3] 点径夹取 观测最大 ' + rMax.toFixed(3) + ' <= 0.4 → ' + (rMax <= 0.4001 ? 'PASS' : 'FAIL'))
if (rMax > 0.4001) fail.push('点径超上限 ' + rMax)

// 相位要在"点彼此分离"的墨量上测（0.2 → 半径约 0.25·pitch），否则饱和区会连成一片
const flat = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }
for (let i = 0; i < W * H; i++) {
  const v = Math.round(255 * 0.2)
  flat.data[i * 4] = v
  flat.data[i * 4 + 1] = v
  flat.data[i * 4 + 2] = v
  flat.data[i * 4 + 3] = 255
}
const phaseImg = applyScreens(flat, [screen], resolve).image
let worst = 0
for (let gy = 0; gy < 6; gy++) {
  for (let gx = 0; gx < 20; gx++) {
    const cx = gx * PITCH + PITCH / 2 + 0.5
    const cy = gy * PITCH + PITCH / 2 + 0.5
    let sx = 0
    let sy = 0
    let w = 0
    for (let y = Math.floor(cy - PITCH / 2); y < cy + PITCH / 2; y++) {
      for (let x = Math.floor(cx - PITCH / 2); x < cx + PITCH / 2; x++) {
        if (x < 0 || y < 0 || x >= phaseImg.width || y >= phaseImg.height) continue
        const v = phaseImg.data[(y * phaseImg.width + x) * 4] / 255
        sx += x * v
        sy += y * v
        w += v
      }
    }
    if (w < 5) continue
    worst = Math.max(worst, Math.hypot(sx / w - cx, sy / w - cy))
  }
}
console.log('[4] 相位最大偏差 ' + worst.toFixed(2) + ' px → ' + (worst <= 1 ? 'PASS (<=1px)' : 'FAIL'))
if (worst > 1) fail.push('相位偏差 ' + worst.toFixed(2) + 'px')

console.log(fail.length === 0 ? '[selfcheck] ALL PASS' : '[selfcheck] FAIL: ' + fail.join(' | '))
process.exit(fail.length === 0 ? 0 : 1)
