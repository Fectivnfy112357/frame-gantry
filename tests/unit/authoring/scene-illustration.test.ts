import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDesign, pigments } from '../../../packages/engine/authoring/src/figure/design.ts'
import { pointInPoly } from '../../../packages/engine/authoring/src/geometry/geom.ts'
import { projectHead } from '../../../packages/engine/authoring/src/figure/cranium.ts'
import { solveEye, focalEye } from '../../../packages/engine/authoring/src/figure/eye.ts'
import { skeleton, torso } from '../../../packages/engine/authoring/src/figure/outfit.ts'
import { Brush } from '../../../packages/engine/authoring/src/geometry/brush.ts'
import { clearOf, perspective, subjectLayout } from '../../../packages/engine/authoring/src/geometry/perspective.ts'
import { composeFigure } from '@framegantry/authoring/internal'

test('长裙领口从颈部到双肩连续覆盖，身后发束不会从衣领与皮肤之间透出', () => {
  const b = new Brush([])
  const d = resolveDesign({ subject: 'figure', clothes: 'gown', pose: 'pray' })
  torso(b, d, pigments(d), [0, -245])
  const shapes = b.layers.map((l) => l.contour.map(([x, y]) => ({ x, y })))
  for (let x = -68; x <= 68; x++)
    assert.ok(
      shapes.some((poly) => pointInPoly({ x, y: -178 }, poly)),
      String(x)
    )
})
test('笔触细分按局部投影放大，直线收尖保留中间压力', () => {
  const b = new Brush([])
  const path = (q: Brush) => q.path([0, 0], [4, 4, 8, 0])
  assert.ok(path(b.local([0, 0], 45, -10, 10)).length > path(b).length)
  b.stroke(
    '#ffffff',
    [
      [0, 0],
      [10, 0]
    ],
    [0, 4, 0]
  )
  assert.deepEqual(b.layers[0]!.contour.slice(0, 3), [
    [0, 0],
    [5, -2],
    [10, 0]
  ])
})
test('两手按共同接触面解算，换身形和抬手高度时腕距及臂长保持约束', () => {
  for (const stature of [0, 0.5, 1])
    for (const build of [0, 1])
      for (const energy of [0, 1]) {
        const body = skeleton(resolveDesign({ subject: 'figure', pose: 'pray', stature, build, energy }))
        const [a, b] = body.limbs
        assert.ok(Math.abs(Math.hypot(a!.wrist[0] - b!.wrist[0], a!.wrist[1] - b!.wrist[1]) - 18) < 1e-8)
        for (const l of body.limbs) {
          const { wrist, elbow, shoulder } = l
          assert.ok(Math.abs(Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]) - 96 * body.scale) < 1e-6)
          assert.ok(Math.abs(Math.hypot(shoulder[0] - elbow[0], shoulder[1] - elbow[1]) - 103 * body.scale) < 1e-6)
          assert.ok(elbow[1] > wrist[1])
        }
      }
})
test('左右转头时眨眼只关闭近眼，完全遮挡的远眼不产生结构，闭眼不渲染晶体材质', () => {
  for (const yaw of [-90, -35, 35, 90]) {
    const d = resolveDesign({ subject: 'bust', yaw, iris: 'crystal', mood: 'wink' })
    const h = projectHead(d)
    for (const eye of h.eyes) {
      const solution = solveEye(d, eye, h)
      if (!eye.alpha) assert.equal(solution, null)
      else if (eye === focalEye(h)) assert.equal(solution?.iris, null)
      else assert.ok(solution?.iris)
    }
    const open = composeFigure({ subject: 'bust', yaw, iris: 'crystal' })
    assert.ok(open.layers.some((l) => l.gradient === 'radial' && l.clips?.length))
    const closed = composeFigure({ subject: 'bust', yaw, mood: 'rest', iris: 'crystal' })
    assert.deepEqual(closed, composeFigure({ subject: 'bust', yaw, mood: 'rest' }))
  }
})
test('远排先画且向消失点收敛，主体移动受剩余留白约束，装饰避让随投影变化', () => {
  const c = perspective([120, 90], 120, 1)
  const rows = c.rows(3, 2, 1)
  assert.deepEqual(
    rows.map((r) => r.scale),
    [30, 40, 60]
  )
  assert.deepEqual(c.project(1, 1, 2), [180, 90])
  assert.throws(() => c.project(1, 1, 0), RangeError)
  assert.equal(subjectLayout(100, 96, 1, 'right'), 52)
  assert.equal(subjectLayout(100, 96, 1, 'left'), 48)
  assert.equal(clearOf([4, 0], 1, [{ center: [1, 0], radius: 2 }]), false)
  assert.equal(clearOf([4, 0], 1, [{ center: [0, 0], radius: 2 }]), true)
})
test('特写独立于背景，修改种子改变细节但关节不变', () => {
  const d = { subject: 'figure', hair: 'flowing', seed: 31, width: 300, height: 240, iris: 'crystal' } as const
  const a = composeFigure({ ...d, setting: 'arcade' })
  const b = composeFigure({ ...d, setting: 'avenue' })
  const c = composeFigure({ ...d, setting: 'arcade', seed: 32 })
  const face = composeFigure({ ...d, framing: 'face' })
  assert.deepEqual(face, composeFigure({ ...d, framing: 'face', setting: 'avenue' }))
  assert.notDeepEqual(face, composeFigure({ ...d, framing: 'face', seed: 32 }))
  assert.notDeepEqual(a, b)
  assert.notDeepEqual(a, c)
  assert.deepEqual(skeleton(resolveDesign(d)).limbs, skeleton(resolveDesign({ ...d, seed: 32 })).limbs)
})
