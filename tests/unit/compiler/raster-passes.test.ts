import test from 'node:test'
import assert from 'node:assert/strict'
import { bindRasterPage } from '../../../packages/engine/compiler/src/adapters/raster-page.ts'
import type { RasterProgram } from '../../../packages/engine/compiler/src/adapters/raster-passes.ts'

type Steps = RasterProgram['passes']
const blur = { id: 'soft', from: 'source', kind: 'blur', radius: 2 } as const
const limit = 65536

test('同一视图可局部重采样、折射并回混，遮罩外原色和清晰层不变', () => {
  const { api: r, owns } = bindRasterPage('panel')
  const source = r.create(8, 2, [0, 0, 0, 255])
  for (let y = 0; y < 2; y++) r.setPixel(source, 4, y, [255, 255, 255, 255])
  const mask = new Uint8Array(16)
  mask[2] = 255
  const recipe: RasterProgram = {
    byteLimit: limit,
    passes: [
      { id: 'small', kind: 'resize', from: 'source', width: 4, height: 1 },
      { id: 'large', kind: 'resize', from: 'small', width: 8, height: 2 },
      { id: 'glass', kind: 'warp', from: 'large', dx: new Float64Array(16).fill(2.5), dy: 0 },
      { id: 'front', kind: 'mix', from: 'source', over: 'glass', mask }
    ]
  }
  const first = r.passes(source, recipe)
  assert.ok(owns(first.image))
  // 一列亮像素按面积平均为 1/2，放大后两侧中心权重均为 3/4，线性 3/8 编码为 165。
  assert.deepEqual(r.pixelAt(first.image, 2, 0), [165, 165, 165, 255])
  assert.deepEqual(r.pixelAt(first.image, 4, 0), [255, 255, 255, 255])
  assert.deepEqual(r.pixelAt(first.image, 2, 1), [0, 0, 0, 255])
  assert.deepEqual(r.pixelAt(source, 2, 0), [0, 0, 0, 255])
  assert.equal(r.passes(source, { passes: [], byteLimit: 1 }).image, source)
  assert.throws(() => r.passes(source, { ...recipe, byteLimit: first.peakBytes - 1 }), /E_RASTER_MEMORY/)
  assert.deepEqual(r.passes(source, { ...recipe, byteLimit: first.peakBytes }).image.data, first.image.data)
  const next = r.create(8, 2, [0, 0, 0, 255])
  assert.equal(r.pixelAt(r.passes(next, recipe).image, 2, 0)[0], 0)
})

test('图层裁切顺序和线性预乘透明边有独立像素证据，定向拖尾只向指定一侧扩散', () => {
  const { api: r } = bindRasterPage('glass')
  const source = r.create(9, 5, [255, 0, 0, 0])
  r.setPixel(source, 4, 2, [0, 0, 255, 255])
  const run = (passes: Steps) => r.passes(source, { passes, byteLimit: limit }).image
  const clip = { id: 'area', kind: 'clip', from: 'source', rect: [0, 0, 4, 5] } as const
  const a = run([blur, { ...clip, from: 'soft' }])
  const b = run([clip, { ...blur, from: 'area' }])
  assert.ok(r.pixelAt(a, 3, 2)[3] > 0)
  assert.deepEqual(r.pixelAt(a, 3, 2).slice(0, 3), [0, 0, 255])
  assert.deepEqual(r.pixelAt(b, 3, 2), [0, 0, 0, 0])
  const blurred = run([blur])
  assert.ok(r.pixelAt(blurred, 3, 2)[3] > r.pixelAt(blurred, 2, 2)[3])
  assert.deepEqual(r.pixelAt(blurred, 3, 2), r.pixelAt(blurred, 4, 1))
  const patch = r.create(9, 1, [128, 128, 128, 255])
  r.setPixel(patch, 4, 0, [255, 0, 0, 255])
  for (const dx of [-1, 1]) {
    const trail = r.passes(patch, {
      byteLimit: limit,
      passes: [{ id: 'trail', kind: 'chroma', from: 'source', dx, dy: 0, length: 2 }]
    }).image
    assert.deepEqual(r.pixelAt(trail, 4 - dx, 0), [128, 128, 128, 255])
    assert.ok(r.pixelAt(trail, 4 + dx, 0)[0] > 128)
    assert.deepEqual(r.pixelAt(trail, 4 + 3 * dx, 0), [128, 128, 128, 255])
  }
})

test('图像只能被所属挂载和有效采样消费，提前拒绝悬空读取、循环和不对齐的输入', () => {
  const a = bindRasterPage('a'),
    b = bindRasterPage('b')
  const { api: r } = a
  const base = r.shapeFields.palette({ width: 2, height: 2, indices: new Uint8Array(4) }, ['#fff'])
  const recipe = { byteLimit: limit, passes: [blur] }
  assert.ok(a.owns(base))
  assert.throws(() => b.api.passes(base, recipe), /no readable output/)
  for (const passes of [
    new Array(1),
    [{ id: 'bad', kind: 'clip', from: 'source', rect: new Array(4) }],
    [{ ...blur, from: 'missing' }],
    [{ ...blur, from: 'soft' }],
    [blur, blur],
    [blur, { ...blur, id: 'dead' }],
    [{ ...blur, radius: 0 }],
    [{ id: 'bad', kind: 'warp', from: 'source', dx: NaN, dy: 0 }],
    [{ id: 'bad', kind: 'warp', from: 'source', dx: new Float64Array(3), dy: 0 }],
    [{ id: 'bad', kind: 'chroma', from: 'source', dx: '1', dy: 0, length: 1 }],
    [{ id: 'bad', kind: 'chroma', from: 'source', dx: 1, dy: null, length: 1 }],
    [{ id: 'bad', kind: 'chroma', from: 'source', dx: true, dy: 1, length: 1 }],
    [{ id: 'bad', kind: 'mix', from: 'source', over: 'source', mask: new Uint8Array(0) }],
    [{ id: 'bad', kind: 'resize', from: 'source', width: 3, height: 2 }]
  ] as Steps[])
    assert.throws(() => r.passes(base, { passes, byteLimit: limit }), /E_RASTER_PASS/)
  a.beginSample()
  const mark = r.shapeFields.paint(r.shapeFields.circle({ width: 2, height: 2 }, 1, 1, 1))
  assert.ok(a.owns(mark))
  const result = r.passes(mark, recipe)
  a.beginSample()
  assert.throws(() => r.passes(result.image, recipe), /expired/)
  assert.ok(a.owns(r.passes(base, recipe).image))
  a.dispose()
  assert.equal(a.owns(base), false)
  assert.throws(() => r.passes(base, recipe), /disposed/)
})

test('过期图和其他挂载的图不能经裁切、滤镜、发光或纹理上传变成当前样本', () => {
  const a = bindRasterPage('panel')
  const r = a.api
  const base = r.create(4, 4, [90, 20, 30, 255])
  const recipe = { byteLimit: limit, passes: [blur] }
  const prepared = r.passes(base, recipe).image
  a.beginSample()
  const output = r.passes(prepared, recipe).image
  assert.equal(a.owns(output), true)
  assert.deepEqual(r.pixelAt(output, 0, 0), [90, 20, 30, 255])
  a.beginSample()
  const foreign = bindRasterPage('panel').api.create(4, 4)
  for (const image of [output, foreign]) {
    assert.equal(a.owns(image), false)
    const code = image === output ? 'E_RASTER_PASS' : 'E_DOMAIN_LAYER_EFFECT'
    for (const read of [
      () => r.crop(image, { x: 0, y: 0, w: 1, h: 1 }),
      () => r.upscale(image, 2),
      () => r.grain(image, { amount: 0.2, seed: 1 }),
      () => r.threshold(image, 2),
      () => r.quantize(image, ['#fff']),
      () => a.applyEffects(image, []),
      () => a.applyEffects(base, [{ kind: 'glow', footprintPx: 1, gain: 1 }], image),
      () => r.bytes(image),
      () => r.pixelAt(image, 0, 0),
      () => r.setPixel(image, 0, 0, [0, 0, 0, 0])
    ])
      assert.throws(read, { code })
  }
  assert.equal(a.owns(prepared), true)
  assert.equal(a.owns(r.passes(prepared, recipe).image), true)
  assert.deepEqual(r.pixelAt(base, 0, 0), [90, 20, 30, 255])
})
