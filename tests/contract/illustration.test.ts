import assert from 'node:assert/strict'
import test from 'node:test'
import { illustrate, type IllustrationDesign } from '@framegantry/sdk'
import { decodePng, uniqueColors } from '@framegantry/raster'

test('CT-ILLUSTRATION-01 四类静帧由语义选项生成可复现的 PNG', () => {
  const designs: IllustrationDesign[] = [
    { subject: 'figure', pose: 'balance', setting: 'garden', finish: 'print' },
    { subject: 'eye', palette: 'rose' },
    { subject: 'floating', detail: 0.85 },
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
