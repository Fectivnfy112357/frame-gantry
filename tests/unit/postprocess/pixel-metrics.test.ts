import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  PIXEL_METRICS_LONG_EDGE,
  PIXEL_METRICS_VERSION,
  measureDims,
  measureFilm,
  quantile,
  roundHalfEven,
  weightedMedian
} from '../../../packages/engine/postprocess/src/pixel-metrics.ts'

/**
 * 320 px 与真实时长的统计复算。
 *
 * 真值来源：测量定义本身（长边 320、保比例、偶数取整、短源不放大、area 缩放、真实 PTS、
 * 时长加权中位数），不是实现回读。夹具用 ffmpeg 现造的纯色片：颜色与时长都是已知的。
 */
test('分位选择与全排序参考逐值一致，保留输入顺序和非有限值', () => {
  for (const size of [0, 1, 2, 15, 601, 19200]) {
    const values = Array.from({ length: size }, (_, i) => (i % 7 === 0 ? 0 : Math.sin(i * 29) * 1e6))
    values.push(NaN, Infinity, -Infinity)
    const original = values.slice()
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
    for (const q of [0, 0.001, 0.25, 0.5, 0.998, 1]) {
      const position = q * (size - 1)
      const low = Math.floor(position)
      const f = position - low
      const expected = size === 0 ? null : f === 0 ? sorted[low] : sorted[low]! * (1 - f) + sorted[low + 1]! * f
      assert.equal(quantile(values, q), expected)
    }
    assert.deepEqual(values, original)
  }
})

const root = fileURLToPath(new URL('../../../', import.meta.url))
const scratch = join(root, 'out/structure-evidence/ut-qc-01')

function ensureDir(): void {
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true })
}

/**
 * 造三段片（24 帧、24fps）：棋盘纹理 + 纯白 + 全黑。
 *
 * 为什么第一段要画棋盘：纯色画面没有带通能量，"没有显著区"是正确读数，
 * 不能拿它当"有区"的夹具。棋盘给出真正的高对比结构。
 */
function buildFilm(path: string): void {
  const frames = 24
  const w = 64
  const h = 36
  const raw = Buffer.alloc(frames * w * h * 3)
  for (let f = 0; f < frames; f++) {
    const base = f * w * h * 3
    for (let i = 0; i < w * h; i++) {
      const x = i % w
      const y = Math.floor(i / w)
      const checker = x >= 16 && x < 48 && y >= 8 && y < 28 && (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0
      if (f < 8) {
        // 白底 + 中央棋盘。
        const v = checker ? 0 : 255
        raw[base + i * 3] = v
        raw[base + i * 3 + 1] = v
        raw[base + i * 3 + 2] = v
      } else if (f < 16) {
        raw[base + i * 3] = 255
        raw[base + i * 3 + 1] = 255
        raw[base + i * 3 + 2] = 255
      }
      // 16..23 全黑
    }
  }
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      w + 'x' + h,
      '-r',
      '24',
      '-i',
      'pipe:0',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv444p',
      '-preset',
      'ultrafast',
      path
    ],
    { input: raw, stdio: ['pipe', 'ignore', 'pipe'] }
  )
}

test('UT 测量尺寸：长边 320、保比例、偶数取整、短源不放大', () => {
  assert.equal(PIXEL_METRICS_LONG_EDGE, 320)
  assert.deepEqual(measureDims(1920, 1080), [320, 180])
  assert.deepEqual(measureDims(1080, 1920), [180, 320])
  // 短源不放大：长边只有 200 时原样。
  assert.deepEqual(measureDims(200, 100), [200, 100])
  assert.deepEqual(measureDims(320, 200), [320, 200])
  // 偶数取整：避免奇数边让 area 缩放的相位漂移。
  for (const [w, h] of [
    [3840, 2160],
    [1000, 567],
    [720, 1281]
  ] as const) {
    const [mw, mh] = measureDims(w, h)
    assert.equal(mw % 2, 0, w + 'x' + h + ' → 宽必须是偶数')
    assert.equal(mh % 2, 0, w + 'x' + h + ' → 高必须是偶数')
    assert.ok(Math.max(mw, mh) <= 320)
  }
})

test('UT 取整与统计：银行家舍入、线性插值分位、时长加权中位数跳过缺值', () => {
  // Python round() 对 .5 取偶：2.5→2、3.5→4。
  assert.equal(roundHalfEven(2.5), 2)
  assert.equal(roundHalfEven(3.5), 4)
  assert.equal(roundHalfEven(2.4), 2)
  assert.equal(roundHalfEven(2.6), 3)
  // numpy 的线性插值分位。
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5)
  assert.equal(quantile([1, 2, 3, 4], 0.25), 1.75)
  assert.equal(quantile([], 0.5), null)
  // 缺值不参与、也不当 0：权重只落在有值的帧上。
  assert.equal(weightedMedian([1, null, 100], [1, 1, 0.2]), 1)
  assert.equal(weightedMedian([null, null], [1, 1]), null)
  assert.equal(weightedMedian([10, 20], [1, 3]), 20)
})

test('UT 复算：纯色/半黑/全黑三段的覆盖率、主色与时长都来自真实帧', async () => {
  ensureDir()
  const film = join(scratch, 'three-tone.mp4')
  buildFilm(film)
  const m = await measureFilm({ mediaPath: film })
  assert.equal(m.metricsVersion, PIXEL_METRICS_VERSION)
  assert.equal(m.frames, 24, '真实 PTS 帧数必须等于造片帧数')
  assert.equal(m.source.measuredWidth, 64, '短源不放大')
  assert.equal(m.source.measuredHeight, 36)
  assert.equal(m.decode.pixFmt, 'rgb24')
  assert.equal(m.decode.fpsMode, 'passthrough')
  // 24 帧 × 1/24 s。
  const total = m.durationsSec.reduce((s, d) => s + d, 0)
  assert.ok(Math.abs(total - 1) < 0.05, '全片时长应约 1 s，实测 ' + total.toFixed(3))
  // 只有第一段（8/24 帧）有棋盘纹理 → 覆盖率约 1/3；纯白与全黑段都没有可检测显著区。
  assert.ok(m.coveragePct > 25 && m.coveragePct < 40, 'coverage=' + m.coveragePct.toFixed(2))
  // 纯白/纯红/纯黑都是单色，主色份额接近 100%。
  assert.ok(m.spatial.dominantShare > 90, 'dominantShare=' + m.spatial.dominantShare.toFixed(2))
  // 纯白帧（第 8..15）与全黑帧都不得被判成「有区」：单色画面没有结构可测。
  assert.equal(m.perFrame[10]?.salient, false, '纯白帧没有显著区')
  // 全黑帧的亮度均值 ≈ 0、暗像素占比 ≈ 1（解码对齐核对用）。
  const blackFrame = m.perFrame[m.perFrame.length - 1]
  assert.ok(blackFrame !== undefined)
  assert.ok((blackFrame as { lumaMean: number }).lumaMean < 5)
  assert.ok((blackFrame as { darkFraction: number }).darkFraction > 0.95)
})

test('UT 全黑片：没有显著区时覆盖率是 0、集中度是缺值而不是 0', async () => {
  ensureDir()
  const film = join(scratch, 'black.mp4')
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=64x36:r=24:d=0.5',
      '-pix_fmt',
      'yuv444p',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      film
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  )
  const m = await measureFilm({ mediaPath: film })
  assert.equal(m.coveragePct, 0, '没有任何可检测显著区')
  assert.equal(m.spatial.concentration, null, '信号不足记缺值，不能填 0')
  assert.ok(m.spatial.whitespace > 99, '全黑的留白比例接近 100：' + m.spatial.whitespace)
  // 单色片只有中性桶：桶号是可判定的单值，不是「多桶取中位」。
  assert.equal(typeof m.spatial.dominantBucket, 'number', '单桶片应给出桶号')
})

test('UT 多桶片：片级主色桶号是 null（桶号不能取中位数）', async () => {
  ensureDir()
  const film = join(scratch, 'two-bucket.mp4')
  // 前 8 帧纯蓝、后 8 帧纯黄：两种帧的主色桶必然不同。
  const frames = 16
  const w = 32
  const h = 18
  const raw = Buffer.alloc(frames * w * h * 3)
  for (let f = 0; f < frames; f++) {
    const base = f * w * h * 3
    for (let i = 0; i < w * h; i++) {
      if (f < 8) {
        raw[base + i * 3 + 2] = 255
      } else {
        raw[base + i * 3] = 255
        raw[base + i * 3 + 1] = 255
      }
    }
  }
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      w + 'x' + h,
      '-r',
      '24',
      '-i',
      'pipe:0',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv444p',
      '-preset',
      'ultrafast',
      film
    ],
    { input: raw, stdio: ['pipe', 'ignore', 'pipe'] }
  )
  const m = await measureFilm({ mediaPath: film })
  assert.equal(m.spatial.dominantBucket, null, '逐帧主色桶不同时，片级桶号是 null')
  assert.ok(m.spatial.dominantShare > 90, '单色帧的主色份额仍接近 100%')
})
