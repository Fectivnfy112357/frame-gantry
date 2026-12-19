import assert from 'node:assert/strict'
import test from 'node:test'
import type { Vec2, Vec3 } from '@framegantry/schema'
import * as THREE from 'three'
import {
  createAuthoredCurveQuery,
  createCurveQuery,
  createRouteQuery,
  routeSamples,
  sweepProfile
} from '../../../packages/engine/scene3d/src/geometry/route.ts'

test('不均匀路径等弧长，局部度量与缩放后世界度量不同', () => {
  assert.deepEqual(
    routeSamples(
      [
        [0, 0, 0],
        [0.1, 0, 0],
        [1, 0, 0]
      ],
      0.25
    ).map((p) => p[0]),
    [0, 0.25, 0.5, 0.75, 1]
  )
  const path: [[number, number, number], [number, number, number], [number, number, number]] = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 2, 0]
  ]
  const curve = createCurveQuery(THREE, path, (time) =>
    new THREE.Matrix4().makeScale(2, 0.5, 1).setPosition(time, 0, 0)
  )
  assert.deepEqual(curve.sampleAt(0.5, 0, 'local'), { worldPoint: [2, 0.25, 0], worldTangent: [0, 1, 0] })
  assert.deepEqual(curve.sampleAt(0.5, 8, 'local').worldPoint, [10, 0.25, 0])
  assert.deepEqual(curve.sampleAt(0.5, 0, 'world'), { worldPoint: [1.5, 0, 0], worldTangent: [1, 0, 0] })
  assert.deepEqual(curve.sampleAt(1 / 3, 0, 'local'), { worldPoint: [2, 0, 0], worldTangent: [0, 1, 0] })
  const loop = routeSamples(path, 0.5, true)
  assert.equal(loop.filter((p) => p.every((v) => v === 0)).length, 1)
})
test('停留取首次到达，线路上分数秒可以反查', () => {
  const plan = createRouteQuery(
    [
      [0, 0, 0],
      [8, 0, 0]
    ],
    0,
    [
      { fromSeconds: 0, toSeconds: 2, metresPerSecond: 2 },
      { fromSeconds: 2, toSeconds: 4, metresPerSecond: 0 },
      { fromSeconds: 4, toSeconds: 5, metresPerSecond: 4 }
    ]
  )
  assert.deepEqual(plan.at(3.5), {
    seconds: 3.5,
    arcLength: 4,
    position: [4, 0, 0],
    tangent: [1, 0, 0],
    arrivalSeconds: 2
  })
  for (const s of [0, 0.375, 1.375, 4.5, 5]) assert.equal(plan.arrivalAt(plan.at(s).arcLength), s)
  assert.equal(plan.arrivalAt(9), null)
})

test('扫掠不舍弃折点，反向和闭合接缝保留截面方向', () => {
  const profile: [number, number][] = [
    [-0.02, -0.04],
    [0.02, -0.04],
    [0.02, 0.04],
    [-0.02, 0.04]
  ]
  const route = sweepProfile(THREE, {
    path: [
      [0, 0, 0],
      [0.1, 0, 0],
      [0.05, 0, 0],
      [0.05, 2, 0]
    ],
    profile,
    steps: 3
  })
  assert.ok(Math.abs(route.length - 2.15) < 1e-12)
  assert.ok(route.frames.some(({ origin }) => origin[0] === 0.1 && origin[1] === 0))
  for (let i = 1; i < route.frames.length; i++) {
    const a = new THREE.Vector3(...route.frames[i - 1]!.y)
    const b = new THREE.Vector3(...route.frames[i]!.y)
    assert.ok(a.dot(b) > 0)
  }
  const loop = sweepProfile(THREE, {
    path: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0]
    ],
    profile,
    steps: 4,
    closed: true
  })
  assert.deepEqual(loop.frames[0], loop.frames.at(-1))
  assert.equal(loop.geometry.groups.length, 1)
})

test('路径扫掠经过竖直段与转角，退化段和零面积截面给出明确错误', () => {
  const path: Vec3[] = [
    [0, 0, 0],
    [0, 2, 0],
    [0.4, 2.4, 0],
    [2, 2.4, 0]
  ]
  const section: Vec2[] = [
    [-0.02, -0.04],
    [0.02, -0.04],
    [0.02, 0.04],
    [-0.02, 0.04]
  ]
  const rail = sweepProfile(THREE, { path, profile: section, steps: 32 }).geometry
  assert.ok(rail.attributes.position.array.every(Number.isFinite))
  assert.ok(rail.attributes.normal.array.every(Number.isFinite))
  rail.computeBoundingBox()
  assert.ok(rail.boundingBox.min.y <= 0 && rail.boundingBox.max.x >= 2)
  assert.throws(
    () =>
      sweepProfile(THREE, {
        path: [
          [0, 0, 0],
          [0, 0, 0]
        ],
        profile: section,
        steps: 5
      }),
    /E_SWEEP_INPUT/
  )
  assert.throws(
    () =>
      sweepProfile(THREE, {
        path,
        profile: [
          [0, 0],
          [0, 2],
          [0, 3]
        ],
        steps: 8
      }),
    /E_SWEEP_SECTION/
  )
})

test('世界弧长的站位不随巨大的平移丢失；切线取实际的缩放轴', () => {
  const local: Vec3[] = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 4, 0]
  ]
  const curve = createCurveQuery(THREE, local, (seconds) =>
    new THREE.Matrix4().makeScale(2, 0.5, 1).setPosition(seconds, 0, 0)
  )
  const zero = curve.sampleAt(0.75, 0, 'world')
  const translated = curve.sampleAt(0.75, 1e20, 'world')
  assert.deepEqual(zero.worldPoint, [2, 1, 0])
  assert.deepEqual(translated.worldPoint, [1e20, 1, 0])
  assert.deepEqual(translated.worldTangent, zero.worldTangent)
})

test('扫掠检查真实 Float32 墙面，不接受无穷坐标、合并站位或塌陷截面', () => {
  const profile: Vec2[] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
  ]
  const positive = sweepProfile(THREE, {
    path: [
      [1e12, 0, 0],
      [1e12 + 1e6, 0, 0]
    ],
    // Exactly repeated closing point is not a degenerate extra wall.
    profile: [...profile, [-1, -1]],
    steps: 2
  }).geometry
  const positions = positive.getAttribute('position')
  assert.ok(positions.array instanceof Float32Array)
  assert.equal(positive.groups[1].count, 4 * 6 * 2)
  positive.computeBoundingBox()
  assert.ok(positive.boundingBox.max.x > positive.boundingBox.min.x)
  assert.equal(positive.boundingBox.max.y - positive.boundingBox.min.y, 2)
  for (let i = 0; i < positions.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(positions, i)
    const b = new THREE.Vector3().fromBufferAttribute(positions, i + 1)
    const c = new THREE.Vector3().fromBufferAttribute(positions, i + 2)
    assert.ok(b.sub(a).cross(c.sub(a)).length() > 0)
  }
  const fail = (path: Vec3[], message: RegExp) =>
    assert.throws(
      () => sweepProfile(THREE, { path, profile, steps: 1 }),
      (error: unknown) =>
        error instanceof Error && /E_SWEEP_GEOMETRY.*\/sweep/.test(error.message) && message.test(error.message)
    )
  fail(
    [
      [0, 0, 0],
      [1e39, 0, 0]
    ],
    /not finite/
  )
  fail(
    [
      [1e12, 0, 0],
      [1e12 + 10, 0, 0]
    ],
    /collapsed/
  )
  fail(
    [
      [1e12, 0, 0],
      [1e12, 0, 10]
    ],
    /collapsed/
  )
})

test('原始截面面积非零时也不能悄悄丢掉作者声明的边', () => {
  const profile: Vec2[] = [
    [1e10, 0],
    [1e10 + 0.5, 0],
    [1e10 + 0.5, 20],
    [1e10, 20]
  ]
  assert.ok(THREE.ShapeUtils.area(profile.map((p) => new THREE.Vector2(...p))) > 0)
  assert.throws(
    () =>
      sweepProfile(THREE, {
        path: [
          [0, 0, 0],
          [0, 0, 10]
        ],
        profile,
        steps: 1
      }),
    /E_SWEEP_SECTION.*\/profile.*lost section edges/
  )
})

test('布置采样之前，按实际展开墙面和 JS 缓冲区容量拒绝不可表示的步数', () => {
  const path: Vec3[] = [
    [0, 0, 0],
    [1, 0, 0]
  ]
  const profile: Vec2[] = [
    [0, 0],
    [1, 0],
    [0, 1]
  ]
  assert.throws(
    () => sweepProfile(THREE, { path, profile, steps: Number.MAX_SAFE_INTEGER }),
    /E_SWEEP_CAPACITY.*\/steps/
  )
})

test('authored closed arc includes its last directed edge in local and transformed world units', () => {
  const points: Vec3[] = [
    [0, 0, 0],
    [4, 0, 0],
    [4, 0, 3]
  ]
  const transform = new THREE.Matrix4().makeScale(2, 1, 1)
  const curve = createAuthoredCurveQuery(THREE, { points, closed: true }, () => transform)
  const local = curve.sampleAt(3 / 4, 3, 'local')
  const world = curve.sampleAt(3 / 4, 3, 'world')
  const expectedWorld = (8 + 3 + Math.hypot(8, 3)) / (4 * Math.hypot(8, 3))
  assert.ok(new THREE.Vector3(...local.worldPoint).distanceTo(new THREE.Vector3(4.8, 0, 1.8)) < 1e-12)
  assert.ok(
    new THREE.Vector3(...world.worldPoint).distanceTo(new THREE.Vector3(8 * expectedWorld, 0, 3 * expectedWorld)) <
      1e-12
  )
  assert.ok(local.worldTangent[0] < 0 && local.worldTangent[2] < 0)
  assert.deepEqual(curve.sampleAt(0, 0, 'world'), curve.sampleAt(1, 5, 'world'))
  transform.setPosition(10, 20, 30)
  assert.deepEqual(curve.sampleAt(1, 6, 'world').worldPoint, [10, 20, 30])
  const smooth = (tension: number) =>
    createAuthoredCurveQuery(THREE, { points, tension, closed: true }, () => transform)
  assert.notDeepEqual(smooth(0).sampleAt(0.35, 0, 'local'), smooth(1).sampleAt(0.35, 0, 'local'))
  assert.deepEqual(smooth(0).sampleAt(0, 0, 'local'), smooth(0).sampleAt(1, 10, 'local'))
})

test('closed vertical heading ties choose the forward arc and open ends keep the exact authored node', () => {
  const identity = new THREE.Matrix4()
  const ring = createAuthoredCurveQuery(
    THREE,
    {
      points: [
        [0, 0, 0],
        [0, 1, 0],
        [1, 1, 0],
        [1, 0, 0]
      ],
      closed: true
    },
    () => identity
  )
  const allowed = ([x, , z]: Vec3) => x !== 0 || z !== 0
  const inspect = (fraction: number, seconds: number) => ring.sampleAt(fraction, seconds, 'local', allowed)
  assert.deepEqual(inspect(0.125, 0), { worldPoint: [0, 0.5, 0], worldTangent: [1, 0, 0] })
  assert.deepEqual(inspect(0.1, 1).worldTangent, [-1, 0, 0])
  assert.deepEqual(inspect(0.15, 0).worldTangent, [1, 0, 0])
  assert.deepEqual(inspect(0, 2), inspect(1, 0))

  const points: Vec3[] = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 0, 0.2]
  ]
  const open = createAuthoredCurveQuery(THREE, { points }, () => identity)
  assert.deepEqual(open.sampleAt(1, 5, 'local').worldPoint, [1, 0, 0.2])
  assert.deepEqual(open.sampleAt(1, 2, 'world').worldPoint, [1, 0, 0.2])
  identity.makeScale(2, 3, 4)
  assert.deepEqual(open.sampleAt(1, 7, 'local').worldPoint, [2, 0, 0.8])
  assert.deepEqual(open.sampleAt(1, 9, 'world').worldPoint, [2, 0, 0.8])
})
