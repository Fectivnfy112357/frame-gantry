import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linearPremultipliedToSrgb8, premultiplyLinear } from '../../../packages/engine/runtime/src/exposure-capture.ts'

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
