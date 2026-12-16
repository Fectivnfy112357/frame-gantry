import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { decodeRgba, encodeRgba } from '../../../packages/engine/runtime/src/png.ts'
import { test } from 'node:test'
import {
  captureExposureFrameSequence,
  linearPremultipliedToSrgb8,
  premultiplyLinear
} from '../../../packages/engine/runtime/src/exposure-capture.ts'

test('UT-EXPOSURE-LINEAR-01 8 位 sRGB → 线性预乘 → 回写是恒等（无误差累积）', () => {
  const rgba = new Uint8Array([10, 128, 250, 255, 0, 0, 0, 0, 200, 30, 60, 128])
  const back = linearPremultipliedToSrgb8(premultiplyLinear(rgba))
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] as number
    if (a === 0) {
      assert.equal(back[i + 3], 0, 'transparent pixel stays transparent')
      continue
    }
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs((back[i + k] as number) - (rgba[i + k] as number)) <= 1, 'channel ' + k + ' of pixel ' + i / 4)
    }
    assert.equal(back[i + 3], a, 'alpha preserved')
  }
})

test('UT-EXPOSURE-LINEAR-02 预乘在线性光里做：暗部半透明像素不按编码域线性插值', () => {
  // 同色 (0.5 sRGB) 与透明黑各占一半：正确结果应等于该色本身，而不是编码域 0.5×0.5
  const half = new Uint8Array([128, 128, 128, 128])
  const clear = new Uint8Array([0, 0, 0, 0])
  const a = premultiplyLinear(half)
  const b = premultiplyLinear(clear)
  const acc = new Float64Array(a.length)
  for (let i = 0; i < acc.length; i++) acc[i] = (a[i] as number) * 0.5 + (b[i] as number) * 0.5
  const out = linearPremultipliedToSrgb8(acc)
  assert.ok(Math.abs((out[0] as number) - 128) <= 2, 'premultiplied average keeps the encoded colour, got ' + out[0])
  assert.ok(Math.abs((out[3] as number) - 64) <= 2, 'alpha averages linearly, got ' + out[3])
})

test('曝光累加逐张释放中间采样；逐时刻合成结果不被分层平均替代', async () => {
  const outDir = mkdtempSync('out/exposure-footprint-')
  const times: number[] = []
  // Independent scalar oracle in linear light: each instant has a black background
  // or opaque black foreground. Averaging opacity and background first leaks light.
  const overBlack = (alpha: number, background: number) => (1 - alpha) * background
  const instants = [
    { alpha: 1, background: 1 },
    { alpha: 0, background: 0 }
  ]
  const composed = instants.map(({ alpha, background }) => overBlack(alpha, background))
  assert.deepEqual(composed, [0, 0])
  assert.equal(overBlack(0.5, 0.5), 0.25)
  try {
    const result = await captureExposureFrameSequence({
      fps: 30,
      width: 2,
      height: 1,
      frames: 1,
      firstFrame: 4,
      shutter: 0.5,
      shot: { start: 1, end: 10 },
      samples: 2,
      authorized: true,
      outDir,
      async renderSample(time, path) {
        assert.deepEqual(readdirSync(dirname(path)), [], 'previous sample is no longer needed')
        times.push(time)
        // Pixel one checks transparent color, pixel two carries the independently composed scene.
        const black = composed[time < 4 ? 0 : 1]! * 255
        const foreground = time < 4 ? [255, 0, 0, 255] : [0, 0, 255, 0]
        encodeRgba(path, 2, 1, new Uint8Array([...foreground, black, black, black, 255]))
      }
    })
    assert.deepEqual(times, [3.875, 4.125])
    assert.deepEqual(result.plans[0]!.weights, [0.5, 0.5])
    assert.deepEqual(Array.from(decodeRgba(join(outDir, 'frame_000001.png')).rgba), [255, 0, 0, 128, 0, 0, 0, 255])
    assert.deepEqual(readdirSync(outDir), ['frame_000001.png'])
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
})

test('多帧复用线性累加器不保留前帧，透明样本不泄漏编码颜色', async () => {
  const outDir = mkdtempSync('out/exposure-frame-reuse-')
  try {
    const result = await captureExposureFrameSequence({
      fps: 30,
      width: 1,
      height: 1,
      frames: 2,
      firstFrame: 4,
      shutter: 0.5,
      shot: { start: 0, end: 9 },
      samples: 2,
      authorized: true,
      outDir,
      async renderSample(time, path) {
        const pixel = time < 4.5 ? [241, 12, 97, 255] : time < 5 ? [0, 220, 0, 0] : [124, 91, 48, 128]
        encodeRgba(path, 1, 1, new Uint8Array(pixel))
      }
    })
    assert.deepEqual(
      result.plans.map((plan) => plan.times),
      [
        [3.875, 4.125],
        [4.875, 5.125]
      ]
    )
    assert.deepEqual(Array.from(decodeRgba(join(outDir, 'frame_000001.png')).rgba), [241, 12, 97, 255])
    assert.deepEqual(Array.from(decodeRgba(join(outDir, 'frame_000002.png')).rgba), [124, 91, 48, 64])
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
})

test('转换拒绝错误大小，未写入调用方提供的缓冲', () => {
  const out = new Float64Array([9, 8, 7, 6])
  assert.throws(() => premultiplyLinear(new Uint8Array(2), out), /E_EXPOSURE_PIXELS/)
  assert.deepEqual(Array.from(out), [9, 8, 7, 6])
})

test('预乘拒绝完全及部分重叠视图但允许同一缓冲的相邻不重叠视图', () => {
  const shared = new ArrayBuffer(64)
  const out = new Float64Array(shared, 8, 4)
  for (const offset of [8, 6, 38]) {
    const input = new Uint8Array(shared, offset, 4)
    input.set([255, 0, 0, 255])
    const before = new Uint8Array(shared).slice()
    assert.throws(() => premultiplyLinear(input, out), /E_EXPOSURE_PIXELS/)
    assert.deepEqual(new Uint8Array(shared), before, 'rejection must leave every byte untouched')
  }

  const adjacent = new Uint8Array(shared, 40, 4)
  adjacent.set([255, 0, 0, 255])
  assert.deepEqual(Array.from(premultiplyLinear(adjacent, out)), [1, 0, 0, 1])
  assert.deepEqual(Array.from(adjacent), [255, 0, 0, 255])

  const independent = new Uint8Array([255, 0, 0, 255])
  assert.deepEqual(Array.from(premultiplyLinear(independent, out)), [1, 0, 0, 1])
  assert.deepEqual(Array.from(independent), [255, 0, 0, 255])
})

test('共享内存克隆的对象身份不同，仍不可覆盖借用字节', () => {
  const shared = new SharedArrayBuffer(40)
  const clone = structuredClone(shared)
  assert.notEqual(shared, clone)
  const out = new Float64Array(shared, 0, 4)
  const input = new Uint8Array(clone, 0, 4)
  input.set([255, 0, 0, 255])
  assert.throws(() => premultiplyLinear(input, out), /E_EXPOSURE_PIXELS/)
  assert.deepEqual(Array.from(input), [255, 0, 0, 255])
  const adjacent = new Uint8Array(clone, 32, 4)
  adjacent.set(input)
  assert.deepEqual(Array.from(premultiplyLinear(adjacent, out)), [1, 0, 0, 1])
  assert.deepEqual(Array.from(adjacent), [255, 0, 0, 255])
})
