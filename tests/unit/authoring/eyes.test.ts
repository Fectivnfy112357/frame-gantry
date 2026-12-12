import { head } from '../../../packages/engine/authoring/src/figure/portrait-hair.ts'
import { compact, classic, layout } from '../../../packages/engine/authoring/src/figure/face-layout.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { features, validateView, type Look } from '../../../packages/engine/authoring/src/figure/eyes.ts'
import type { Layer } from '../../../packages/engine/authoring/src/figure/cel.ts'
import { pointInPoly } from '../../../packages/engine/authoring/src/geometry/geom.ts'

function draw(look: Look, pixels = 160) {
  const layers: Layer[] = []
  features(layers, { iris: 'jade', ...look }, layout(look, compact), pixels)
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
    const [a, b] = layout({ yaw }, compact).sockets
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

test('UT-AUTHORING-FACE-01 转脸镜像，眼角在脸内，鼻尖比嘴更靠外', () => {
  for (const fit of [compact, classic])
    for (const profile of ['soft', 'balanced', 'slender'] as const) {
      for (let yaw = 0; yaw <= 32; yaw++) {
        const right = layout({ yaw, profile }, fit),
          left = layout({ yaw: -yaw, profile }, fit)
        for (const part of ['nose', 'mouth', 'chin'] as const) {
          assert.ok(Math.abs(right[part][0] + left[part][0]) < 1e-8)
          assert.equal(right[part][1], left[part][1])
        }
        for (const [i, eye] of right.sockets.entries()) {
          const other = left.sockets[1 - i]!
          assert.equal(eye.sx, -other.sx)
          assert.ok(Math.abs(eye.origin[0] + other.origin[0]) < 1e-8)
          assert.ok(Math.abs(eye.origin[0]) + 4.75 * Math.abs(eye.sx) < fit.width / 2)
        }
        if (yaw) assert.ok(right.nose[0] > right.mouth[0])
        assert.ok(right.chin[1] - right.mouth[1] > fit.width * 0.17)
        assert.ok(right.mouth[1] - right.nose[1] > fit.width * 0.12)
      }
    }
})
test('UT-AUTHORING-FACE-02 眼裂较高的脸型眉弓上移、下庭缩短，拒绝未知脸型', () => {
  validateView({ framing: 'head', look: { profile: 'balanced' } })
  assert.throws(() => validateView({ look: { profile: 'constructor' } as unknown as Look }), /E_AUTHORING_EYE/)
  const soft = layout({ profile: 'soft' }, classic),
    slender = layout({ profile: 'slender' }, classic)
  const a = soft.sockets[0]!,
    b = slender.sockets[0]!
  assert.ok(a.sy > b.sy && a.brow * a.sy < b.brow * b.sy)
  assert.ok(soft.chin[1] < slender.chin[1])
  assert.ok(layout({ expression: 'smile' }, classic).mouth[1] < layout({}, classic).mouth[1])
})
test('UT-AUTHORING-FACE-03 全开眼裂在实际脸部轮廓内，正面留出眼间距', () => {
  for (const yaw of [-32, 0, 32]) {
    const layers = draw({ yaw, expression: 'surprise', profile: 'soft' })
    const skin = layers[0]!.contour.map(([x, y]) => ({ x, y }))
    const eyes = layers.filter((l) => l.colors[0] === '#847592')
    assert.equal(eyes.length, 2)
    for (const eye of eyes) for (const [x, y] of eye.contour) assert.ok(pointInPoly({ x, y }, skin))
    if (!yaw)
      assert.ok(
        Math.min(...eyes[1]!.contour.map((p) => p[0])) - Math.max(...eyes[0]!.contour.map((p) => p[0])) >
          compact.width * 0.26
      )
  }
})

test('UT-AUTHORING-FACE-04 转脸时前额发束不压住可见瞳孔内部', () => {
  for (const yaw of [32, -32]) {
    const layers: Layer[] = []
    head(layers, [0, 0], 0, 1, { expression: 'calm', yaw }, 36)
    const pupils = layers.filter((l) => l.colors[0] === '#16102e')
    assert.equal(pupils.length, 2)
    // 唇部高光是五官的最后一层，之后才铺前发。检查瞳孔内部，允许睫毛遮住边缘。
    const lip = layers.map((l) => l.colors[0]).lastIndexOf('#fffaff')
    assert.ok(lip > 0)
    const hair = layers
      .slice(lip + 1)
      .filter((l) => l.opacity >= 0.9)
      .map((l) => l.contour.map(([x, y]) => ({ x, y })))
    assert.ok(hair.length > 0)
    for (const { contour } of pupils) {
      const cx = contour.reduce((v, p) => v + p[0] / contour.length, 0)
      const cy = contour.reduce((v, p) => v + p[1] / contour.length, 0)
      for (const [x, y] of contour) {
        const point = { x: cx + 0.72 * (x - cx), y: cy + 0.72 * (y - cy) }
        assert.ok(!hair.some((h) => pointInPoly(point, h)), String(yaw))
      }
    }
  }
})
