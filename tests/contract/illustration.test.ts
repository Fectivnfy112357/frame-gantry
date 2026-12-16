import assert from 'node:assert/strict'
import test from 'node:test'
import { illustrate, type IllustrationDesign } from '@framegantry/sdk'
import { decodePng, uniqueColors } from '@framegantry/raster'

const size = { width: 128, height: 144 }
const relief = { finish: 'relief', radius: 0.05, length: 0.35, ridge: 0.72, variation: 0.25 }
test('CT-ILLUSTRATION-01 普通部件、分布、投影和附着共用可复现的 PNG 出口', () => {
  const designs: IllustrationDesign[] = [
    { ...size, slots: relief, finish: 'print' },
    { ...size, slots: { ...relief, distribution: 'spiral', count: 36 } },
    { ...size, slots: { surfaceTilt: 25, surfaceGroups: [{ id: 'rays', ...relief }] } },
    {
      ...size,
      slots: {
        surfaceGroups: [
          { id: 'rays', ...relief },
          { id: 'tip', attach: { group: 'rays', at: 0.85 }, length: 0.07, material: 'warning' }
        ]
      }
    }
  ]
  for (const d of designs) {
    const png = illustrate(d),
      image = decodePng(png)
    assert.equal(image.width, 128)
    assert.equal(image.height, 144)
    assert.ok(uniqueColors(image).count > 300)
    assert.deepEqual(png, illustrate(d))
    assert.notDeepEqual(png, illustrate({ ...d, seed: 31 }))
    assert.notDeepEqual(png, illustrate({ ...d, colors: { primary: '#ffb117' } }))
  }
})
test('CT-ILLUSTRATION-02 拒绝人物专用参数、外部轮廓、图像与回调', () => {
  for (const [field, value] of Object.entries({
    subject: 'figure',
    hair: 'bob',
    pose: 'dash',
    clothes: 'coat',
    mood: 'wink',
    width: 4097,
    quality: 'raw',
    seed: 1.5,
    image: 'a.png',
    paint: () => {},
    layers: []
  })) {
    assert.throws(() => illustrate({ ...size, slots: {}, [field]: value }), {
      code: 'E_AUTHORING_ILLUSTRATION',
      path: '/' + field
    })
  }
  for (const key of ['subject', 'pose', 'contour', 'layers', 'points', 'image', 'paint']) {
    assert.throws(() => illustrate({ ...size, slots: { [key]: [] } }), { path: '/slots/' + key })
  }
  assert.throws(() => illustrate({ ...size, slots: {}, colors: { neutral: 'bad' } }), { path: '/colors/neutral' })
})
test('高清、蒙版和材质独立于结构，越界输入被拒绝', () => {
  const d = { width: 2112, height: 96, slots: relief, quality: 'adaptive' } as const
  assert.equal(decodePng(illustrate(d)).width, 2112)
  assert.throws(() => illustrate({ ...d, quality: 'standard' }), { path: '/width' })
  assert.throws(() => illustrate({ ...d, seed: -1 }), { path: '/seed' })
  assert.throws(() => illustrate({ ...d, ripple: { mask: [], strength: 1, direction: [0, 0] } }), { path: '/ripple' })
  for (const quality of ['fine', 'adaptive'] as const)
    assert.throws(() => illustrate({ ...d, quality, height: 4097 }), { path: '/height' })
})
