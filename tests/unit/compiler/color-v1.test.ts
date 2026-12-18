import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  COLOR_V1,
  ColorError,
  TONE_MAP_V1_GLSL,
  decodeSrgbV1,
  encodeSrgb8V1,
  encodeSrgbV1,
  luminance709,
  patchCustomToneMapping,
  toneMapPremultipliedV1,
  toneMapV1
} from '../../../packages/engine/compiler/src/color/v1.ts'
import { COLOR_VECTORS } from '../../fixtures/color-pipeline/vectors.ts'

// 线性→输出的参考向量、透明黑、预乘与单调性
test('UT color v1 参考向量、透明黑与预乘口径', () => {
  assert.deepEqual(COLOR_V1.luma, [0.2126, 0.7152, 0.0722])
  assert.equal(COLOR_V1.primaries, 'bt709')
  assert.equal(COLOR_V1.transfer, 'srgb')
  for (const v of COLOR_VECTORS) {
    const mapped = toneMapV1(v.linear)
    for (let i = 0; i < 3; i++)
      assert.ok(Math.abs(mapped[i]! - v.mapped[i]!) < 1e-6, v.name + ' linear[' + i + '] = ' + mapped[i])
    assert.deepEqual(encodeSrgb8V1(mapped), v.srgb8, v.name + ' srgb8')
  }
  // Y=1 / α=.5 → 预乘 .25（不是 1/3）：先把非预乘值映射，再乘回 α
  const premult = toneMapPremultipliedV1([1, 1, 1], 0.5)
  assert.ok(Math.abs(premult[0] - 0.25) < 1e-9, 'premultiplied ' + premult[0])
  // α=0 输出透明黑（不吃映射结果）
  assert.deepEqual(toneMapPremultipliedV1([4, 0, 0], 0), [0, 0, 0])
  assert.throws(() => toneMapPremultipliedV1([1, 1, 1], 1.5), /E_COLOR_ALPHA_RANGE/)
})

test('UT 灰阶单调与通道扫描单调，非法输入明示拒绝', () => {
  let prev = -1
  for (let y = 0; y <= 40; y++) {
    const l = toneMapV1([y / 4, y / 4, y / 4])[0]
    assert.ok(l > prev, 'gray ramp monotone at Y=' + y / 4)
    prev = l
  }
  for (let c = 0; c <= 20; c += 0.5) {
    const a = toneMapV1([c, 0.2, 0.1])
    const b = toneMapV1([c + 0.5, 0.2, 0.1])
    assert.ok(b[0] >= a[0] - 1e-12, 'red sweep monotone at ' + c)
  }
  // 保映射亮度：映射后的亮度严格随输入亮度增加，且映射后亮度 <= 1
  for (const v of COLOR_VECTORS) {
    const m = toneMapV1(v.linear)
    const yIn = luminance709(v.linear)
    const yOut = luminance709(m)
    assert.ok(Math.abs(yOut - yIn / (1 + yIn)) < 1e-6, 'mapped luma preserved for ' + v.name)
    assert.ok(yOut < 1)
  }
  assert.throws(() => toneMapV1([Number.NaN, 0, 0]), /E_COLOR_NONFINITE/)
  assert.throws(() => toneMapV1([-0.1, 0, 0]), /E_COLOR_NEGATIVE/)
})

test('UT sRGB 传递可逆且 GLSL 片段与 TS 常量同源', () => {
  for (const x of [0, 0.001, 0.004, 0.02, 0.5, 0.9, 1]) {
    assert.ok(Math.abs(decodeSrgbV1(encodeSrgbV1(x)) - x) < 1e-9, 'roundtrip ' + x)
  }
  for (const w of ['0.2126', '0.7152', '0.0722']) assert.ok(TONE_MAP_V1_GLSL.includes(w), 'glsl carries luma ' + w)
  assert.ok(TONE_MAP_V1_GLSL.includes('float d = white + y;'))
  assert.ok(TONE_MAP_V1_GLSL.includes('toneMapV1Positive(x, y, 1.0)'))
  assert.ok(TONE_MAP_V1_GLSL.includes('toneMapV1Positive(x, y, 1.0 / gain)'))
  assert.ok(TONE_MAP_V1_GLSL.includes('(1.0 - l) / (m - l)'))
  // three 的 chunk 必须被真正替换；找不到空实现就抛错，不能静默留两条链
  const chunk = readFileSync(join(process.cwd(), 'node_modules/three/build/three.module.js'), 'utf8')
  assert.ok(
    chunk.indexOf('vec3 CustomToneMapping( vec3 color ) { return color; }') > 0,
    'three still ships the custom tone-mapping stub'
  )
  const patched = patchCustomToneMapping('vec3 CustomToneMapping( vec3 color ) { return color; }')
  assert.ok(patched.includes('toneMapV1( color * toneMappingExposure )'))
  assert.throws(() => patchCustomToneMapping('nothing to patch'), ColorError)
})
