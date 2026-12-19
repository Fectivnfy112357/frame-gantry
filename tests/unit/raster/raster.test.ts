import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { defBayer } from '@thi.ng/pixel-dither'
import { pixelFootprint } from '../../../packages/engine/raster/src/pixel-footprint.ts'
import {
  BAYER_MATRICES,
  COVERAGE_BYTE_LIMIT,
  SCREEN_ANGLE_STEP_DEGREES,
  channelOffset,
  coverageMask,
  coveragePeakBytes,
  createImage,
  crop,
  decodePng,
  dither,
  encodePng,
  fieldFlow,
  fieldValue,
  grain,
  gridCells,
  halftone,
  parseHex,
  pixelAt,
  pixelate,
  quantize,
  sampleGrid,
  scanlines,
  setPixel,
  snapScreenAngle,
  threshold,
  toneToRadiusNorm,
  uniqueColors,
  upscaleNearest
} from '@framegantry/raster'

/**
 * raster 包的可执行规格（C3；三库对账；内存峰值；角度台阶）。
 *
 * 这批用例的存在理由：换库（@thi.ng/rasterize、@thi.ng/pixel-dither、pngjs）之后，
 * 「库还在按预期工作」只能靠断言说出来，脚本观测不算覆盖率。
 */

function ink(width = 8, height = 6): ReturnType<typeof createImage> {
  const img = createImage(width, height, [255, 255, 255, 255])
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) setPixel(img, x, y, [0, 0, 0, 255])
  return img
}

test('UT-RASTER-01 raster.grid：网格在 design-space 定义，余数可读，放大按整数倍', () => {
  const g = gridCells({ cell: 8, anchor: [0, 0] }, { x: 13, y: 5, w: 30, h: 20 })
  assert.equal(g.cols, 5)
  assert.equal(g.rows, 4)
  assert.deepEqual(g.snapped, { x: 8, y: 0, w: 40, h: 32 })
  assert.deepEqual(g.remainder, { x: 5, y: 5, w: 6, h: 4 })
  assert.throws(() => gridCells({ cell: 0, anchor: [0, 0] }, { x: 0, y: 0, w: 1, h: 1 }), /E_RASTER_GRID/)
  const up = upscaleNearest(ink(2, 2), 3)
  assert.equal(up.width, 6)
  assert.deepEqual(pixelAt(up, 5, 5), [0, 0, 0, 255])
  assert.throws(() => upscaleNearest(ink(2, 2), 1.5), /E_RASTER_SCALE/)
})

test('浏览器入口的导出与 Node 入口共享，打包无需 PNG 或 Buffer', async () => {
  const browser = await import('@framegantry/raster/browser')
  const node = await import('@framegantry/raster')
  for (const [key, member] of Object.entries(browser)) assert.equal(node[key as keyof typeof node], member)
  assert.equal('encodePng' in browser, false)
  assert.equal('decodePng' in browser, false)
  const { build } = await import('esbuild')
  const result = await build({
    entryPoints: ['packages/engine/raster/src/browser.ts'],
    platform: 'browser',
    bundle: true,
    write: false,
    metafile: true
  })
  assert.ok(!Object.keys(result.metafile.inputs).some((p) => p.includes('pngjs') || p.endsWith('/png.ts')))
  assert.doesNotMatch(result.outputFiles[0]!.text, /\bBuffer\b/)
})

test('UT-RASTER-GRID-SCALE design-space 网格经 720p/1080p 输出缩放后仍保持同一结构', () => {
  const rect = { x: 0, y: 0, w: 320, h: 180 }
  const designGrid = gridCells({ cell: 10, anchor: [0, 0] }, rect)
  assert.deepEqual([designGrid.cols, designGrid.rows], [32, 18])
  const source = createImage(320, 180, [0, 0, 0, 255])
  for (let y = 0; y < 180; y++) {
    for (let x = 10; x < 320; x++) {
      if (Math.floor(x / 10) % 2 === 1) setPixel(source, x, y, [255, 255, 255, 255])
    }
  }
  const designPixels = pixelate(source, rect, { grid: { cell: 10, anchor: [0, 0] } }).image
  assert.deepEqual([designPixels.width, designPixels.height], [32, 18])
  const at720 = upscaleNearest(designPixels, 40)
  const at1080 = upscaleNearest(designPixels, 60)
  assert.deepEqual([at720.width, at720.height], [1280, 720])
  assert.deepEqual([at1080.width, at1080.height], [1920, 1080])
  assert.deepEqual(pixelAt(at720, 39, 100), [0, 0, 0, 255])
  assert.deepEqual(pixelAt(at720, 40, 100), [255, 255, 255, 255])
  assert.deepEqual(pixelAt(at1080, 59, 100), [0, 0, 0, 255])
  assert.deepEqual(pixelAt(at1080, 60, 100), [255, 255, 255, 255])
})

test('UT-RASTER-02 raster.sample：nearest 取格心、area 给覆盖率，同参同值', () => {
  const src = createImage(4, 4, [255, 255, 255, 255])
  setPixel(src, 0, 0, [0, 0, 0, 255])
  setPixel(src, 1, 0, [0, 0, 0, 255])
  const nearest = sampleGrid(src, { x: 0, y: 0, w: 4, h: 4 }, { cell: 2, anchor: [0, 0] }, 'nearest')
  assert.equal(nearest.cols, 2)
  // 第 (0,0) 格的格心是 (1,1)：纯白；第 (0,1) 格中心 (3,1)：纯白
  assert.deepEqual([...nearest.color.slice(0, 4)], [255, 255, 255, 255])
  // coverage 是 alpha 覆盖率，不是明度：先让两个像素全透明，覆盖率才是 0.5
  const cut = createImage(4, 4, [255, 255, 255, 255])
  setPixel(cut, 0, 0, [0, 0, 0, 0])
  setPixel(cut, 1, 0, [0, 0, 0, 0])
  const area = sampleGrid(cut, { x: 0, y: 0, w: 4, h: 4 }, { cell: 2, anchor: [0, 0] }, 'area')
  assert.equal(area.coverage[0], 0.5, 'two of four pixels are transparent')
  assert.equal(sampleGrid(src, { x: 0, y: 0, w: 4, h: 4 }, { cell: 2, anchor: [0, 0] }, 'area').coverage[0], 1)
  assert.deepEqual(
    [...sampleGrid(cut, { x: 0, y: 0, w: 4, h: 4 }, { cell: 2, anchor: [0, 0] }, 'area').coverage],
    [...area.coverage],
    'sampling is a pure function'
  )
  assert.throws(
    () => sampleGrid(src, { x: 0, y: 0, w: 4, h: 4 }, { cell: 2, anchor: [0, 0] }, 'cubic' as never),
    /E_RASTER_FILTER/
  )
})

test('UT-RASTER-03 raster.quantize：输出严格落在调色板内', () => {
  const img = createImage(3, 1, [0, 0, 0, 255])
  setPixel(img, 0, 0, [10, 10, 10, 255])
  setPixel(img, 1, 0, [128, 128, 128, 255])
  setPixel(img, 2, 0, [250, 250, 250, 255])
  const out = quantize(img, ['#000000', '#ffffff'], 'rgb')
  assert.deepEqual(uniqueColors(out).colors, ['0,0,0', '255,255,255'])
  assert.deepEqual(pixelAt(out, 0, 0), [0, 0, 0, 255])
  assert.deepEqual(pixelAt(out, 2, 0), [255, 255, 255, 255])
  assert.throws(() => quantize(img, []), /E_RASTER_PALETTE/)
})

test('UT-RASTER-PALETTE-RGB 3 色 palette 经正确量化链保持在声明色板内', () => {
  const palette = ['#ff0000', '#00ff00', '#0000ff']
  const source = createImage(3, 1, [0, 0, 0, 255])
  setPixel(source, 0, 0, [255, 0, 0, 255])
  setPixel(source, 1, 0, [0, 255, 0, 255])
  setPixel(source, 2, 0, [0, 0, 255, 255])
  const output = quantize(source, palette, 'rgb')
  const colors = uniqueColors(output).colors
  assert.equal(colors.length, 3)
  assert.deepEqual(colors, ['0,0,255', '0,255,0', '255,0,0'])
})

test('UT-RASTER-04 raster.threshold：levels 决定色阶数，非法阶数显式报错', () => {
  const img = createImage(256, 1, [0, 0, 0, 255])
  for (let x = 0; x < 256; x++) setPixel(img, x, 0, [x, x, x, 255])
  const two = uniqueColors(threshold(img, 2)).count
  const four = uniqueColors(threshold(img, 4)).count
  assert.equal(two, 2)
  assert.equal(four, 4)
  assert.throws(() => threshold(img, 1), /E_RASTER_THRESHOLD/)
  assert.throws(() => threshold(img, 17), /E_RASTER_THRESHOLD/)
})

test('UT-RASTER-05 raster.pixelate：一格一色，边缘保持按 alpha 投票', () => {
  const img = createImage(4, 4, [255, 255, 255, 255])
  // 左上 2×2 是黑：cell=2 时第 (0,0) 格应为纯黑（主导色），不是灰
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) setPixel(img, x, y, [0, 0, 0, 255])
  const res = pixelate(img, { x: 0, y: 0, w: 4, h: 4 }, { grid: { cell: 2, anchor: [0, 0] } })
  assert.equal(res.cols, 2)
  assert.deepEqual(pixelAt(res.image, 0, 0), [0, 0, 0, 255])
  assert.deepEqual(pixelAt(res.image, 1, 1), [255, 255, 255, 255])
})

test('UT-RASTER-06 raster.dither：Bayer 矩阵逐项等于库的 defBayer（N5 换库对账）', () => {
  for (const size of [2, 4, 8] as const) {
    const lib = defBayer(size).mat.flat()
    assert.deepEqual([...BAYER_MATRICES[size]], lib, 'size ' + size + ' must match @thi.ng/pixel-dither')
    assert.equal(new Set(lib).size, size * size, 'a Bayer matrix is a permutation of 0..n²−1')
  }
  const img = createImage(8, 8, [128, 128, 128, 255])
  const out = dither(img, ['#000000', '#ffffff'], { matrix: 4, strength: 1 })
  assert.deepEqual(uniqueColors(out).colors, ['0,0,0', '255,255,255'])
  assert.deepEqual(
    uniqueColors(dither(img, ['#000000', '#ffffff'], { matrix: 4, strength: 1 })).colors,
    uniqueColors(out).colors,
    'dither is a pure function'
  )
  assert.throws(() => dither(img, ['#000000'], { matrix: 4, strength: 2 }), /E_RASTER_DITHER/)
})
test('UT-RASTER-DIFFUSION 扩散方向、透明像素及局部绘制', () => {
  const src = createImage(4, 2, [128, 128, 128, 210])
  setPixel(src, 1, 1, [0, 0, 0, 0])
  const draw = () =>
    dither(src, ['#000000', '#ffffff'], { matrix: 4, strength: 1, mode: 'diffusion' }, { x: 1, y: 0, w: 3, h: 2 })
  const img = draw()
  assert.deepEqual(img, draw())
  assert.deepEqual(pixelAt(img, 0, 0), [128, 128, 128, 210])
  assert.deepEqual(pixelAt(img, 1, 1), [0, 0, 0, 0])
  assert.deepEqual(pixelAt(img, 1, 0), [255, 255, 255, 210])
  assert.deepEqual(pixelAt(img, 2, 0), [0, 0, 0, 210])
  assert.deepEqual(pixelAt(src, 2, 0), [128, 128, 128, 210])
})

test('UT-RASTER-07 网点角度台阶（N4）：台阶值可读、落盘角在台阶上、偏差取环上最短段', () => {
  assert.equal(SCREEN_ANGLE_STEP_DEGREES, 15)
  assert.deepEqual(snapScreenAngle(15), { requested: 15, degrees: 15, offsetDegrees: 0, stepped: true })
  assert.deepEqual(snapScreenAngle(17), { requested: 17, degrees: 15, offsetDegrees: 2, stepped: false })
  assert.deepEqual(snapScreenAngle(179), { requested: 179, degrees: 0, offsetDegrees: -1, stepped: false })
  // 音调 → 点径单调（area 律），且夹在 [min,max]
  const m = { mapping: 'area' as const, radius: { min: 0.1, max: 0.5 } }
  const seq = [0, 0.25, 0.5, 0.75, 1].map((t) => toneToRadiusNorm(t, m))
  for (let i = 1; i < seq.length; i++) assert.ok((seq[i] as number) >= (seq[i - 1] as number))
  assert.ok((seq[0] as number) >= 0.1 && (seq[4] as number) <= 0.5)
})

test('UT-RASTER-08 raster.halftone：点径随音调增长，同参同图', () => {
  const dark = createImage(32, 32, [0, 0, 0, 255])
  const light = createImage(32, 32, [255, 255, 255, 255])
  const opts = {
    pitch: 8,
    angle: 0,
    radius: { min: 0.05, max: 0.5 },
    mapping: 'area' as const,
    polarity: 'inverse' as const,
    ink: '#000000',
    paper: '#ffffff'
  }
  const a = halftone(dark, opts)
  const b = halftone(light, opts)
  assert.ok(a.observations.dots > b.observations.dots, 'inverse polarity: darker tone must carry more dot pixels')
  assert.deepEqual([...halftone(dark, opts).image.data], [...a.image.data], 'halftone is a pure function')
  assert.equal(a.observations.angle.degrees, 0)
  assert.throws(() => halftone(dark, { ...opts, pitch: 0 }), /E_RASTER_PITCH/)
})

test('UT-RASTER-09 通道/扫描线/颗粒：确定性，且口径与参数一致', () => {
  const white = createImage(8, 8, [255, 255, 255, 255])
  // 红通道左移 2px：x=0 的红通道取到越界值 → 0；绿蓝不动
  // 语义：目标像素取源像素 x−dx 的通道。dx=-2 时 x=0 读源 x=2（在界内），x=7 读源 x=9（越界 → 0）
  const shifted = channelOffset(white, { red: [-2, 0] })
  assert.deepEqual(pixelAt(shifted, 0, 0), [255, 255, 255, 255], 'in-bounds shift keeps the source channel')
  assert.deepEqual(pixelAt(shifted, 7, 0), [0, 255, 255, 255], 'out-of-bounds shift zeroes that channel')
  const ch = channelOffset(white, { red: [-2, 0] })
  assert.deepEqual([...ch.data], [...channelOffset(white, { red: [-2, 0] }).data], 'channel offset is pure')
  assert.throws(() => channelOffset(white, { red: [-0.5, 0] }), /E_RASTER_CHANNEL/)

  // 扫描线只在亮底上可见（黑底乘系数仍是黑），所以这里用白底
  const s1 = scanlines(white, { period: 4, width: 1, contrast: 1, phase: 0 })
  const s2 = scanlines(white, { period: 4, width: 1, contrast: 1, phase: 1 })
  assert.notDeepEqual([...s1.data], [...s2.data], 'phase must move the lines')
  assert.deepEqual(pixelAt(s1, 0, 0), [0, 0, 0, 255], 'phase 0 darkens row 0')
  assert.deepEqual(pixelAt(s2, 0, 1), [0, 0, 0, 255], 'phase 1 moves the dark row to y=1')
  assert.deepEqual([...scanlines(white, { period: 4, width: 1, contrast: 1, phase: 0 }).data], [...s1.data])

  const g0 = grain(ink(8, 8), { amount: 1, seed: 3, frame: 0 })
  const g1 = grain(ink(8, 8), { amount: 1, seed: 3, frame: 1 })
  assert.notDeepEqual([...g0.data], [...g1.data], 'grain depends on the frame index')
  assert.deepEqual(
    [...grain(ink(8, 8), { amount: 1, seed: 3, frame: 0 }).data],
    [...g0.data],
    'grain is a pure function'
  )
  assert.throws(() => grain(white, { amount: 2 }), /E_RASTER_GRAIN/)
})

/**
 * field.value / field.flow：**demo 未验证项**（组 4）。
 * 这里只断言「纯函数 + 值域 + 非 NaN」，不断言它能表达形体明暗——那要等 的求解函数。
 */
test('UT-RASTER-10 field.value / field.flow：纯函数、值域 [0,1]、平坦区不出 NaN', () => {
  const spec = { seed: 7, scale: 0.25, octaves: 3, lacunarity: 2, gain: 0.5 }
  for (const [x, y] of [
    [0, 0],
    [1.5, 2.5],
    [10, -3]
  ] as Array<[number, number]>) {
    const v = fieldValue(spec, x, y)
    assert.ok(v >= 0 && v <= 1, 'field.value must stay in [0,1], got ' + v)
    assert.equal(fieldValue(spec, x, y), v, 'same coordinate twice = same value')
  }
  const f = fieldFlow(spec, 1.5, 2.5)
  assert.ok(Number.isFinite(f.dx) && Number.isFinite(f.dy) && Number.isFinite(f.angle))
  assert.ok(Math.abs(Math.hypot(f.dx, f.dy) - (f.length === 0 ? 0 : 1)) < 1e-9, 'flow is normalized')
  assert.throws(() => fieldValue({ ...spec, octaves: 0 }, 0, 0), /E_FIELD_OCTAVES/)
  assert.throws(() => fieldFlow({ ...spec }, 0, 0, 0), /E_FIELD_EPS/)
})

test('UT-RASTER-11 coverageMask：fillPoly 覆盖率与解析面积对账；超限显式报错（N5 / N7）', () => {
  // 直角三角 (0,0)-(10,0)-(0,10)：面积 50
  const tri: Array<[number, number]> = [
    [0, 0],
    [10, 0],
    [0, 10]
  ]
  const cov = coverageMask(10, 10, tri, { subsamples: 8 })
  const area = [...cov.coverage].reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(area - 50) <= 1.5, 'coverage sum must approximate the analytic area 50, got ' + area)
  assert.equal(cov.peakBytes, 10 * 10 * 8 * 8)
  assert.equal(coveragePeakBytes(10, 10, 8), 6400)
  // 峰值与 subsamples² 成正比；超限抛 E_RASTER_MEMORY 而不是等 OOM
  assert.equal(coveragePeakBytes(10, 10, 16), 10 * 10 * 16 * 16)
  assert.throws(() => coverageMask(100, 100, tri, { subsamples: 8, byteLimit: 1000 }), /E_RASTER_MEMORY/)
  assert.ok(COVERAGE_BYTE_LIMIT > 0, 'the suggested limit exists (its value is pending calibration)')
  assert.throws(() => coverageMask(4, 4, [[0, 0]], {}), /E_RASTER_POLY/)
})

test('UT-RASTER-12 pngjs 编码逐字节可复现，解码回原图（N5）', () => {
  const img = createImage(4, 3)
  for (let i = 0; i < 12; i++) setPixel(img, i % 4, Math.floor(i / 4), [i * 10, 255 - i * 10, i, 255])
  const a = encodePng(img)
  const b = encodePng(img)
  assert.deepEqual([...a], [...b], 'two encodes of the same pixels must be byte-identical')
  const back = decodePng(a)
  assert.equal(back.width, 4)
  assert.equal(back.height, 3)
  assert.deepEqual([...back.data], [...img.data])
  assert.throws(() => decodePng(new Uint8Array([1, 2, 3, 4])), /E_RASTER_PNG/)
  assert.deepEqual(parseHex('#abc'), { r: 170, g: 187, b: 204, a: 255 })
  assert.throws(() => parseHex('red'), /E_RASTER_COLOR/)
})

test('UT-RASTER-GOLDEN 半灰扩散的 8x8 黑白棋盘', () => {
  const expected = decodePng(readFileSync('tests/fixtures/pixels/diffusion.png'))
  const result = dither(createImage(8, 8, [128, 128, 128, 255]), ['#000000', '#ffffff'], {
    mode: 'diffusion',
    matrix: 4,
    strength: 1
  })
  assert.deepEqual(result, expected)
})

test('面积采样和像素化以实际交叠面积计算分数格，图外透明不污染颜色', () => {
  const src = createImage(2, 1)
  setPixel(src, 0, 0, [255, 0, 0, 255])
  setPixel(src, 1, 0, [0, 0, 255, 255])
  const rect = { x: 0, y: 0, w: 1.5, h: 1.5 }
  const grid = { cell: 1.5, anchor: [0, 0] as [number, number] }
  const area = sampleGrid(src, rect, grid, 'area')
  assert.deepEqual(Array.from(area.color), [170, 0, 85, 170])
  assert.ok(Math.abs(area.coverage[0]! - 2 / 3) < 1e-7)
  assert.deepEqual(pixelAt(pixelate(src, rect, { grid, edgePreserve: false }).image, 0, 0), [170, 0, 85, 170])
  assert.deepEqual(pixelAt(pixelate(src, rect, { grid }).image, 0, 0), [255, 0, 0, 255])
  const second = sampleGrid(src, { ...rect, x: 1.5 }, grid, 'area')
  assert.deepEqual(Array.from(second.color), [0, 0, 255, 57])
  assert.ok(Math.abs(second.coverage[0]! - 2 / 9) < 1e-7)
  const quarter = sampleGrid(src, { ...rect, x: 0.25, y: 0.25, w: 0.25, h: 0.25 }, { ...grid, cell: 0.25 }, 'area')
  assert.equal(quarter.coverage[0], 1)
})

test('面积采样和像素化在相同格线上停止，不额外覆盖一行一列', () => {
  const src = createImage(1, 1, [100, 80, 60, 255])
  const grid = { cell: 0.1, anchor: [0, 0] as [number, number] }
  const rect = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }
  assert.equal(rect.x + rect.w, 3 * grid.cell, '输入右边界与实际第三条格线相等')
  const sampled = sampleGrid(src, rect, grid, 'area')
  const drawn = pixelate(src, rect, { grid, edgePreserve: false })
  assert.deepEqual([sampled.cols, sampled.rows], [2, 2])
  assert.deepEqual([drawn.image.width, drawn.image.height], [2, 2])
  assert.deepEqual([...sampled.coverage], [1, 1, 1, 1])
  assert.deepEqual(drawn.image.data, sampled.color)
  const coveredArea = [...sampled.coverage].reduce((a, b) => a + b, 0) * grid.cell ** 2
  assert.ok(Math.abs(coveredArea - 0.04) < 1e-15)
})

test('分数格校验实际格线而不吞掉任意近的正宽，支持负索引与偏移原点', () => {
  const cell = 0.1
  const anchor = [0.1, 0.1] as [number, number]
  const first = anchor[0] - 3 * cell
  const span = gridCells({ cell, anchor }, { x: first, y: first, w: 0.2, h: 0.2 })
  assert.deepEqual([span.cols, span.rows, span.snapped.x, span.snapped.y], [2, 2, first, first])
  assert.deepEqual([span.remainder.x, span.remainder.y], [0, 0])

  const bound = 3 * cell
  const following = 0.3000000000000001
  assert.ok(following > bound)
  const x = 1 * cell
  const width = following - x
  assert.equal(x + width, following)
  const stillSpills = gridCells({ cell, anchor: [0, 0] }, { x, y: x, w: width, h: width })
  assert.deepEqual([stillSpills.cols, stillSpills.rows], [3, 3], '可表示的越界不能被全局容差吞掉')
})

test('极小采样格保留完整像素及一半图外覆盖，不把不透明像素变透明', () => {
  const src = createImage(1, 1)
  setPixel(src, 0, 0, [255, 0, 0, 255])
  for (const cell of [0.3, 1e-180]) {
    for (const [x, expectedAlpha, expectedCoverage] of [
      [0, 255, 1],
      [-cell / 2, 128, 0.5]
    ] as const) {
      const rect = { x, y: 0, w: cell, h: cell }
      const grid = { cell, anchor: [x, 0] as [number, number] }
      const sampled = sampleGrid(src, rect, grid, 'area')
      assert.deepEqual([sampled.cols, sampled.rows], [1, 1])
      assert.equal(sampled.coverage[0], expectedCoverage)
      assert.deepEqual(Array.from(sampled.color), [255, 0, 0, expectedAlpha])
      assert.deepEqual(pixelAt(pixelate(src, rect, { grid, edgePreserve: false }).image, 0, 0), [
        255,
        0,
        0,
        expectedAlpha
      ])
      assert.deepEqual(pixelAt(pixelate(src, rect, { grid }).image, 0, 0), [255, 0, 0, 255])
    }
  }
})

test('极小实有边长在像素内部成立；公共网格不接受重合的绝对端点', () => {
  const src = createImage(2, 1, [255, 0, 0, 255])
  setPixel(src, 1, 0, [0, 0, 255, 255])
  const cell = 1e-180
  for (const [x, r, b] of [
    [0.5, 255, 0],
    [1, 0, 255]
  ] as const) {
    assert.deepEqual(pixelFootprint(src, x, 0.5, cell), { r, g: 0, b, alphaWeight: 1, coverage: 1 })
  }
  assert.equal(pixelFootprint(src, 2, 0.5, cell).coverage, 0, 'last right edge is outside')
  assert.equal(pixelFootprint(src, 0.5, 1, cell).coverage, 0, 'last bottom edge is outside')
  const exactVotes = new Map<number, number>()
  pixelFootprint(src, 0.5, 0, 0.5, exactVotes)
  assert.deepEqual([...exactVotes.keys()], [0xff0000], 'right edge does not count the next pixel')
  const spillVotes = new Map<number, number>()
  pixelFootprint(src, 0.5, 0, 0.5 + Number.EPSILON / 2, spillVotes)
  assert.ok(spillVotes.get(0x0000ff)! > 0, 'a positive overlap is not rounded away at the same edge')
  const rect = { x: 0.5, y: 0.5, w: cell, h: cell }
  const grid = { cell, anchor: [0.5, 0.5] as [number, number] }
  assert.throws(() => sampleGrid(src, rect, grid, 'area'), /E_RASTER_GRID/)
  assert.throws(() => pixelate(src, rect, { grid }), /E_RASTER_GRID/)
})

test('边缘保留颜色按真实相同权重保留首先出现的颜色', () => {
  const src = createImage(3, 1)
  setPixel(src, 0, 0, [255, 0, 0, 1])
  setPixel(src, 1, 0, [255, 0, 0, 2])
  setPixel(src, 2, 0, [0, 0, 255, 3])
  const grid = { cell: 3, anchor: [0, 0] as [number, number] }
  const rect = { x: 0, y: 0, w: 3, h: 3 }
  assert.deepEqual(pixelAt(pixelate(src, rect, { grid }).image, 0, 0), [255, 0, 0, 255])
})

test('raster crop copies complete RGBA texels with a fixed private row stride', () => {
  const original = createImage(4, 3)
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < 4; x++) setPixel(original, x, y, [20 * x, 30 * y, 10 * (x + y), x + y === 2 ? 0 : 128])
  const out = crop(original, { x: 1, y: 1, w: 2, h: 2 })
  assert.deepEqual([out.width, out.height], [2, 2])
  assert.deepEqual([...out.data], [20, 30, 20, 0, 40, 30, 30, 128, 20, 60, 30, 128, 40, 60, 40, 128])
  setPixel(original, 1, 1, [149, 148, 147, 146])
  assert.deepEqual(pixelAt(out, 0, 0), [20, 30, 20, 0])
  for (const changed of [{ x: 0.25 }, { y: 0.25 }, { x: NaN }, { x: 3 }, { h: 0 }, { w: 1.25 }])
    assert.throws(() => crop(original, { x: 1, y: 1, w: 2, h: 2, ...changed }), { code: 'E_RASTER_RECT' })
  // Array shape cannot be changed without changing the privately owned RGBA bytes.
  assert.equal(Reflect.set(original, 'width', 2), false)
  assert.equal(Reflect.set(original, 'height', 6), false)
  assert.equal(Reflect.set(out, 'width', 4), false)
  assert.deepEqual(pixelAt(original, 1, 1), [149, 148, 147, 146])
})
