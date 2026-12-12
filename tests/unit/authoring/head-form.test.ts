import assert from 'node:assert/strict'
import test from 'node:test'
import { headForm, type Bust } from '../../../packages/engine/authoring/src/figure/head-form.ts'
import { illustration } from '../../../packages/engine/authoring/src/figure/illustration.ts'
import { front, behind } from '../../../packages/engine/authoring/src/figure/bust-hair.ts'
import type { Layer } from '../../../packages/engine/authoring/src/figure/cel.ts'
const d: Bust = { subject: 'bust', width: 480, height: 600 }
test('UT-AUTHORING-BUST-01 转头同时改变头顶、面部中线、耳根和远眼', () => {
  for (const yaw of [5, 15, 30]) {
    const a = headForm({ ...d, yaw }),
      b = headForm({ ...d, yaw: -yaw })
    assert.ok(a.crown[0] < 0 && a.nose[0] > a.chin[0] && a.chin[0] > 0)
    assert.equal(a.ear(-1)[0], -b.ear(1)[0])
    assert.ok(a.eyes[0]!.span > a.eyes[1]!.span)
    for (let i = 0; i < 6; i++) assert.equal(a.edge(1, i)[0], -b.edge(-1, i)[0])
  }
})
test('UT-AUTHORING-BUST-02 发量控制截面与下庭，叠加发束后不重复扩宽', () => {
  const a = headForm({ ...d, volume: 0 }),
    b = headForm({ ...d, volume: 1 })
  assert.ok(a.top < b.top && a.chin[1] > b.chin[1] && a.fringe(2)[1] > b.fringe(2)[1])
  for (const yaw of [-30, 0, 30])
    for (const volume of [0, 0.5, 1]) {
      const f = headForm({ ...d, volume, yaw, wind: 0 }),
        l: Layer[] = []
      behind(l, f)
      front(l, f)
      const xs = l.flatMap((t) => t.contour.filter((p) => Math.abs(p[1]) < 2).map((p) => p[0]))
      assert.ok(xs.length > 1)
      assert.ok(Math.max(...xs) <= f.edge(1, 3)[0] + 3)
      assert.ok(Math.min(...xs) >= f.edge(-1, 3)[0] - 3)
    }
})
test('UT-AUTHORING-BUST-03 最小输入输出完整胸像，端点无非法坐标，闭眼保留头型', () => {
  const s = illustration(d)
  assert.ok('joints' in s && 'crown' in s.joints && s.joints.crown[1] < 0)
  for (const mood of ['quiet', 'joy', 'thoughtful', 'rest'] as const) {
    const shot = illustration({ ...d, mood, yaw: -30, tilt: 15, wind: 1, volume: 1, gaze: -1 })
    assert.ok(shot.layers.every((l) => l.contour.length > 2 && l.contour.every(([x, y]) => Number.isFinite(x + y))))
    assert.equal(shot.layers.filter((l) => l.colors[0] === '#27182c').length, mood === 'rest' ? 0 : 2)
  }
  assert.throws(() => illustration({ ...d, subject: 'unknown' } as unknown as Bust), /E_AUTHORING_BUST/)
  assert.throws(() => illustration({ ...d, volume: 1.1 }), /E_AUTHORING_BUST/)
  assert.throws(() => illustration({ ...d, yaw: NaN }), /E_AUTHORING_BUST/)
})
