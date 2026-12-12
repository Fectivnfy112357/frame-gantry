import assert from 'node:assert/strict'
import test from 'node:test'
import { features, sockets, validateView, type Look } from '../../../packages/engine/authoring/src/figure/eyes.ts'
import type { Layer } from '../../../packages/engine/authoring/src/figure/cel.ts'
import { pointInPoly } from '../../../packages/engine/authoring/src/geometry/geom.ts'

function draw(look: Look, pixels = 160) {
  const layers: Layer[] = []
  features(layers, { iris: 'jade', ...look }, 0, 10, pixels)
  return layers
}
const pupils = (look: Look) => draw(look).filter((l) => l.colors[0] === '#0b1830')
const x = (l: Layer) => l.contour.reduce((t, p) => t + p[0], 0) / l.contour.length

test('UT-AUTHORING-EYE-01 视线同向平移，转脸压缩远眼', () => {
  const left = pupils({ gaze: -0.7 }),
    right = pupils({ gaze: 0.7 })
  assert.equal(left.length, 2)
  for (const i of [0, 1]) assert.ok(x(left[i]!) < x(right[i]!))
  for (const yaw of [-32, 32]) {
    const [a, b] = sockets({ yaw }, 0)
    assert.equal(Math.abs(a!.sx) > Math.abs(b!.sx), yaw > 0)
  }
})
test('UT-AUTHORING-EYE-02 眨眼和闭眼剔除相应瞳孔与反光', () => {
  for (const [expression, n] of [
    ['closed', 0],
    ['wink', 1],
    ['calm', 2]
  ] as const) {
    assert.equal(pupils({ expression }).length, n)
    assert.equal(draw({ expression }).filter((l) => l.colors[0] === '#fffefb').length, 3 * n)
  }
})
test('UT-AUTHORING-EYE-03 极端视线下可见瞳孔裁切在眼裂内', () => {
  for (const gaze of [-1, 1])
    for (const lift of [-1, 1])
      for (const yaw of [-32, 32]) {
        const layers = draw({ expression: 'focus', pupil: 1.45, gaze, lift, yaw })
        const whites = layers.filter((l) => l.colors[0] === '#847592')
        const visible = layers.filter((l) => l.colors[0] === '#0b1830')
        assert.equal(visible.length, 2)
        for (const [i, l] of visible.entries()) {
          // 朝内部收缩极小量，避免边界点的开闭约定影响判定。
          const poly = whites[i]!.contour.map(([x, y]) => ({ x, y }))
          const c = poly.reduce((t, p) => ({ x: t.x + p.x / poly.length, y: t.y + p.y / poly.length }), { x: 0, y: 0 })
          for (const [x, y] of l.contour)
            assert.ok(pointInPoly({ x: x + (c.x - x) * 1e-6, y: y + (c.y - y) * 1e-6 }, poly))
        }
      }
})
test('UT-AUTHORING-EYE-04 同一造型按投影尺寸选择虹膜细节，输入越界拒绝', () => {
  const look = { gaze: 0, yaw: 32 }
  validateView({ look })
  assert.ok(draw(look, 200).length > draw(look, 28).length)
  for (const invalid of [{ yaw: 33 }, { gaze: 1.01 }, { lift: NaN }, { pupil: 0.59 }])
    assert.throws(() => validateView({ look: invalid }), /E_AUTHORING_EYE/)
})
