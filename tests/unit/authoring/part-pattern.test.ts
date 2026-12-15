import assert from 'node:assert/strict'
import test from 'node:test'
import { solvePartPattern } from '../../../packages/engine/authoring/src/geometry/part-pattern.ts'

const viewport = { width: 400, height: 300 }

test('重复实例由输入分布求根与朝向，局部轮廓、表面带与身份随附着变换', () => {
  const slots = { count: 4, radius: 0.2, length: 0.2, profile: [0.1, 0.3, 0.1] }
  const ring = solvePartPattern(slots, viewport)
  const rounded = (v: number) => Math.round(v * 1e8) / 1e8
  assert.deepEqual(
    ring.map(({ root: { x, y } }) => [rounded(x), rounded(y)]),
    [
      [260, 150],
      [200, 210],
      [140, 150],
      [200, 90]
    ]
  )
  assert.equal(ring[1]?.angle, Math.PI / 2)
  const wider = solvePartPattern({ ...slots, width: 0.2 }, viewport)
  assert.deepEqual(
    ring.map((x) => x.root),
    wider.map((x) => x.root)
  )
  assert.notDeepEqual(ring[1]?.contours[0]?.points, wider[1]?.contours[0]?.points)
  assert.equal(wider[1]?.contours[1]?.clipTo, ring[1]?.contours[0]?.id)
  assert.deepEqual(ring, solvePartPattern(slots, viewport))
  const spiral = solvePartPattern({ ...slots, distribution: 'spiral', orientation: 'tangent', stepAngle: 90 }, viewport)
  for (const [i, { root }] of spiral.entries())
    assert.ok(Math.abs(Math.hypot(root.x - 200, root.y - 150) - 60 * Math.sqrt((i + 0.5) / 4)) < 1e-8)
  assert.equal(spiral[0]?.angle, Math.PI / 2)
  assert.deepEqual(
    ring.map((x) => x.id),
    spiral.map((x) => x.id)
  )
})

test('结构输入不接受分数个部件、非法宽度和对环形设置螺旋步长', () => {
  for (const [slot, value] of [
    ['count', 2.5],
    ['profile', [0.2, null]],
    ['profile', [0]],
    ['stepAngle', 60],
    ['orientation', 'behind']
  ] as const)
    assert.throws(() => solvePartPattern({ [slot]: value }, viewport), {
      code: 'E_AUTHORING_PART_PATTERN',
      path: '/slots/' + slot
    })
})

test('有限变体从实际种子拆分，重复帧稳定且只把前层作为接触阴影来源', () => {
  const spec = {
    count: 12,
    radius: 0.07,
    length: 0.23,
    width: 0.16,
    profile: [0.18, 0.5, 0.4, 0.12],
    finish: 'relief',
    variation: 0.65,
    occlusion: 0.55,
    depthOrder: 'front-bottom'
  }
  const viewport = { width: 200, height: 150, seed: 17 }
  const solved = solvePartPattern(spec, viewport)
  assert.deepEqual(solved, solvePartPattern(spec, viewport))
  assert.notDeepEqual(solved, solvePartPattern(spec, { ...viewport, seed: 18 }))
  assert.deepEqual(
    solved.map(({ id }) => id).sort(),
    solvePartPattern(spec, { ...viewport, seed: 18 })
      .map(({ id }) => id)
      .sort()
  )
  assert.ok(solved.every((p, i) => i === 0 || p.root.y >= solved[i - 1]!.root.y))
  const layers = solved.flatMap((p) => p.contours)
  assert.ok(layers.some(({ contactShadow }) => contactShadow))
  for (const [i, part] of layers.entries())
    if (part.contactShadow) assert.ok(layers.findIndex(({ id }) => id === part.contactShadow!.from) > i)
  assert.throws(() => solvePartPattern(spec, { width: 200, height: 150 }), /E_AUTHORING_PART_PATTERN/)
})
