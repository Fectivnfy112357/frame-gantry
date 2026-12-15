import assert from 'node:assert/strict'
import test from 'node:test'
import { illustrate, type IllustrationDesign } from '@framegantry/sdk'
import { decodePng, uniqueColors } from '@framegantry/raster'

test('CT-ILLUSTRATION-01 四类静帧由语义选项生成可复现的 PNG', () => {
  const designs: IllustrationDesign[] = [
    { subject: 'figure', pose: 'balance', setting: 'garden', finish: 'print' },
    { subject: 'eye', palette: 'rose' },
    { subject: 'floating', setting: 'pool', palette: 'lagoon', detail: 0.85 },
    { subject: 'bust', yaw: 90, pitch: -20 }
  ]
  for (const input of designs) {
    const d = Object.freeze({ ...input, width: 128, height: 144 })
    const png = illustrate(d)
    const frame = decodePng(png)
    assert.equal(frame.width, 128)
    assert.equal(frame.height, 144)
    assert.ok(uniqueColors(frame).count > 300)
    assert.ok(Buffer.from(png).equals(illustrate(d)))
    assert.ok(!Buffer.from(png).equals(illustrate({ ...d, mood: 'rest' })))
  }
})
test('CT-ILLUSTRATION-02 未知主体、跨主体选项与外部绘制数据带指针拒绝', () => {
  for (const [field, value] of Object.entries({
    subject: 'unknown',
    width: 2049,
    quality: 'raw',
    iris: 'ellipse',
    seed: 1.5,
    alignment: 'left',
    shapes: [],
    image: 'portrait.png',
    pose: 'dash',
    paint: () => {},
    pitch: NaN
  })) {
    assert.throws(() => illustrate({ subject: 'bust', [field]: value } as IllustrationDesign), {
      code: 'E_AUTHORING_ILLUSTRATION',
      path: '/' + field
    })
  }
})

test('高清静帧尺寸显式开启，拒绝越界、非法种子和特写偏移', () => {
  const image = decodePng(
    illustrate({
      subject: 'figure',
      width: 2112,
      height: 96,
      quality: 'adaptive',
      setting: 'avenue',
      pose: 'pray',
      armLayer: 'inFrontOfTorso',
      alignment: 'left'
    })
  )
  assert.equal(image.width, 2112)
  assert.equal(image.height, 96)
  for (const quality of ['fine', 'adaptive'] as const) {
    assert.throws(() => illustrate({ subject: 'figure', quality, height: 4097 }), { path: '/height' })
  }
  assert.throws(() => illustrate({ subject: 'figure', seed: -1 }), { path: '/seed' })
  assert.throws(() => illustrate({ subject: 'figure', framing: 'eye', alignment: 'right' }), { path: '/alignment' })
})
test('同一设计在开启晶体虹膜后按种子复现，闭眼不残留虹膜高光', () => {
  const d = { subject: 'eye', width: 192, height: 112, iris: 'crystal', quality: 'adaptive', seed: 10 } as const
  assert.deepEqual(illustrate(d), illustrate(d))
  assert.notDeepEqual(illustrate(d), illustrate({ ...d, seed: 11 }))
  assert.deepEqual(illustrate({ ...d, mood: 'wink' }), illustrate({ ...d, mood: 'wink', iris: 'classic' }))
})
