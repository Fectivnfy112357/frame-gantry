import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring, cameraSolve, motionSolve } from '@framegantry/authoring'
import { install as installAuthoring } from '../../../packages/engine/authoring/src/vendor-entry.ts'

/** motion/ 的 7 个求解成员 + 两个 solver 的纯函数性（乱序 seek 与顺序一致）。 */

test('UT-AUTHORING-025 camera.rig：机位骨架与闭集 kind', () => {
  const dolly = authoring['camera.rig']({ kind: 'dolly', target: [0, 0, 0], distance: 5 })
  assert.deepEqual(dolly.position, [0, 0, 5])
  assert.equal(dolly.fov, 35)
  assert.deepEqual(dolly.up, [0, 1, 0])
  const crane = authoring['camera.rig']({ kind: 'crane', target: [0, 0, 0], distance: 5 })
  assert.ok(Math.abs(Math.hypot(...crane.position) - 6) < 1e-9, 'crane 有 1.2 的机距系数')
  assert.throws(
    () => authoring['camera.rig']({ kind: 'drone' as never, target: [0, 0, 0], distance: 5 }),
    /E_AUTHORING_CAMERA_KIND/
  )
  assert.throws(
    () => authoring['camera.rig']({ kind: 'dolly', target: [0, 0, 0], distance: 0 }),
    /E_AUTHORING_CAMERA_DISTANCE/
  )
})

test('UT-AUTHORING-026 camera.path：弧长等速（0.25/0.5/0.75 等距）', () => {
  const spline = {
    points: [
      [0, 0, 0],
      [10, 0, 0],
      [20, 0, 0]
    ] as Array<[number, number, number]>,
    tension: 0
  }
  const at = (s: number) => authoring['camera.path']({ spline, lookAt: { kind: 'point', at: [0, 0, 0] }, s })
  const xs = [0, 0.25, 0.5, 0.75, 1].map((s) => at(s).position[0])
  for (let i = 2; i < xs.length; i++) {
    const step = (xs[i] as number) - (xs[i - 1] as number)
    assert.ok(Math.abs(step - 5) < 1e-6, '等速段每 25% 走 5 单位，实测 ' + step)
  }
  assert.ok(Math.abs((at(0.5).arcLength as number) - 20) < 1e-6)
  assert.throws(
    () => authoring['camera.path']({ spline, lookAt: { kind: 'point', at: [0, 0, 0] }, s: 2 }),
    /E_AUTHORING_CAMERA_S/
  )
  assert.throws(
    () => authoring['camera.path']({ spline, lookAt: { kind: 'point', at: [0, 0, 0] }, s: 0.5, from: 0.8, to: 0.2 }),
    /E_AUTHORING_CAMERA_RANGE/
  )
})

test('camera.path preserves arc length and sampled position across scales, including Z', () => {
  for (const a of [1, 1e-13, 1e-150, 1e150]) {
    const points: Array<[number, number, number]> = [
      [0, 0, 0],
      [0, 3 * a, 0],
      [4 * a, 3 * a, 0]
    ]
    const lookAt = { kind: 'point', at: [0, 0, 1] } as const
    for (const [s, x, y] of [
      [1, 4, 3],
      [0.5, 0.5, 3],
      [0, 0, 0],
      [0.25, 0, 1.75],
      [0.5, 0.5, 3]
    ] as const) {
      const result = authoring['camera.path']({
        spline: { points },
        segments: 1,
        s,
        lookAt: { ...lookAt, at: [...lookAt.at] }
      })
      assert.ok(Math.abs(result.position[0] / a - x) < 1e-12, `scale ${a}, s ${s}, x ${result.position[0] / a}`)
      assert.ok(Math.abs(result.position[1] / a - y) < 1e-12, `scale ${a}, s ${s}, y ${result.position[1] / a}`)
      assert.ok(Math.abs(result.arcLength / a - 7) < 1e-12)
    }
    const result = authoring['camera.path']({
      spline: {
        points: [
          [0, 0, 0],
          [0, 0, 3 * a],
          [4 * a, 0, 3 * a]
        ]
      },
      segments: 1,
      from: 0.25,
      to: 0.75,
      s: 0.5,
      lookAt: { ...lookAt, at: [...lookAt.at] }
    })
    assert.ok(Math.abs(result.position[0] / a - 0.5) < 1e-12)
    assert.ok(Math.abs(result.position[2] / a - 3) < 1e-12)
    assert.ok(Math.abs(result.arcLength / a - 7) < 1e-12)
  }
})

test('camera.path retains range, degeneracy and non-duplicated closed sampling conventions', () => {
  const a: [number, number, number] = [0, 0, 0]
  const b: [number, number, number] = [0, 3, 0]
  const c: [number, number, number] = [4, 3, 0]
  const lookAt = { kind: 'point' as const, at: [0, 0, 1] as [number, number, number] }
  const points = [a, a, b, b, b, c, c]
  const at = (s: number) => authoring['camera.path']({ spline: { points }, segments: 1, lookAt, s })
  assert.deepEqual(at(0).position, a)
  assert.deepEqual(at(3 / 7).position, b)
  assert.deepEqual(at(1).position, c)
  assert.deepEqual(
    authoring['camera.path']({ spline: { points: [...points].reverse() }, segments: 1, lookAt, s: 0.5 }).position,
    [0.5, 3, 0]
  )
  assert.throws(
    () => authoring['camera.path']({ spline: { points: [a, a] }, segments: 1, lookAt, s: 1 }),
    /E_AUTHORING_CAMERA_SPLINE/
  )
  const closed = (s: number) =>
    authoring['camera.path']({
      spline: { points: [a, b, c], closed: true },
      segments: 1,
      lookAt,
      s
    })
  // Unlike path.at, camera.path queries only its generated samples; no implicit last-to-first span is measured.
  assert.deepEqual(closed(0).position, a)
  assert.deepEqual(closed(1).position, c)
  assert.equal(closed(1).arcLength, 7)
})

test('camera.path rejects constant translated splines instead of measuring cancellation as motion', () => {
  const point: [number, number, number] = [1e100, 1e100, 1e100]
  assert.throws(
    () =>
      authoring['camera.path']({
        spline: { points: [point, point, point] },
        lookAt: { kind: 'point', at: [0, 0, 0] },
        s: 0.5
      }),
    /E_AUTHORING_CAMERA_SPLINE/
  )
})

test('UT-AUTHORING-027 camera.match：同轴/反打/越轴判定', () => {
  const a = {
    position: [0, 0, 5] as [number, number, number],
    target: [0, 0, 0] as [number, number, number],
    fov: 35,
    roll: 0,
    up: [0, 1, 0] as [number, number, number]
  }
  const b = {
    position: [0, 0, -5] as [number, number, number],
    target: [0, 0, 0] as [number, number, number],
    fov: 35,
    roll: 0,
    up: [0, 1, 0] as [number, number, number]
  }
  assert.equal(authoring['camera.match']({ a, b: a, mode: 'same-axis' }).verdict, 'same-axis')
  assert.equal(authoring['camera.match']({ a, b, mode: 'reverse' }).verdict, 'reverse')
  assert.ok(Math.abs(authoring['camera.match']({ a, b, mode: 'reverse' }).deviationDeg - 180) < 1e-6)
  assert.equal(authoring['camera.match']({ a, b: b, mode: 'cross' }).ok, false)
  assert.throws(() => authoring['camera.match']({ a, b, mode: 'jump' as never }), /E_AUTHORING_CAMERA_MATCH/)
})

test('UT-AUTHORING-028 camera.dof：对焦面/光圈/范围', () => {
  const dof = authoring['camera.dof']({ focus: 10, aperture: 2, range: 4 })
  assert.deepEqual(dof, { near: 8, far: 12, cocScale: 0.2 })
  assert.throws(() => authoring['camera.dof']({ focus: 0, aperture: 2, range: 4 }), /E_AUTHORING_DOF_FOCUS/)
  assert.throws(() => authoring['camera.dof']({ focus: 10, aperture: 2, range: 0 }), /E_AUTHORING_DOF_RANGE/)
})

test('camera.dof rejects authored intervals and scales that cannot reach float uniforms', () => {
  for (const [focus, range] of [
    [Number.MAX_VALUE, Number.MAX_VALUE],
    [4, 1e-12],
    [0.001, 0.001]
  ] as const) {
    assert.throws(() => authoring['camera.dof']({ focus, aperture: 1, range }), /E_AUTHORING_DOF_RANGE/)
  }
  for (const aperture of [Number.MAX_VALUE, Number.MIN_VALUE]) {
    assert.throws(() => authoring['camera.dof']({ focus: 4, aperture, range: 2 }), /E_AUTHORING_DOF_APERTURE/)
  }
  assert.deepEqual(authoring['camera.dof']({ focus: 0.02, aperture: 0.001, range: 0.04 }), {
    near: 0.01,
    far: 0.04,
    cocScale: 0.05
  })
})

test('UT-AUTHORING-029 anim.key：插值闭集、hold、越界夹取', () => {
  const keys = [
    { at: 0, value: 0 },
    { at: 10, value: 1 }
  ]
  assert.equal(authoring['anim.key']({ keys, at: 5 }).value, 0.5)
  assert.equal(
    authoring['anim.key']({
      keys: [
        { at: 0, value: 0, interp: 'hold' },
        { at: 10, value: 1 }
      ],
      at: 5
    }).value,
    0
  )
  assert.equal(authoring['anim.key']({ keys, at: -3 }).value, 0)
  assert.equal(authoring['anim.key']({ keys, at: 99 }).value, 1)
  assert.throws(
    () =>
      authoring['anim.key']({
        keys: [
          { at: 10, value: 1 },
          { at: 0, value: 0 }
        ],
        at: 5
      }),
    /E_AUTHORING_ANIM_KEYS/
  )
  assert.throws(() => authoring['anim.key']({ keys: [], at: 5 }), /E_AUTHORING_ANIM_KEYS/)
  assert.throws(
    () => authoring['anim.key']({ keys: [{ at: 0, value: 0, interp: 'bounce' as never }], at: 5 }),
    /E_AUTHORING_ANIM_INTERP/
  )
})

test('UT-AUTHORING-030 anim.curve：monotone 不过冲、hold/linear 口径', () => {
  // t 是整条曲线的归一化位置（x = t·(n−1)），不是段内位置：t=0.5 落在第 2 段中点
  const points = [0, 0, 1, 0]
  const monotone = authoring['anim.curve']({ points, kind: 'monotone', t: 0.5 })
  assert.equal(monotone.value.toFixed(6), '0.500000')
  const catmull = authoring['anim.curve']({ points, kind: 'catmull', tension: 0.5, t: 0.5 })
  assert.ok(Math.abs(catmull.value - monotone.value) > 1e-3, '两种曲线不是同一实现：' + catmull.value.toFixed(6))
  for (let i = 0; i <= 10; i++) {
    const v = authoring['anim.curve']({ points, kind: 'monotone', t: i / 10 }).value
    assert.ok(v >= -1e-9 && v <= 1 + 1e-9, 'monotone 不越过端点值')
  }
  assert.equal(authoring['anim.curve']({ points, kind: 'hold', t: 0.9 }).value, 1)
  assert.equal(authoring['anim.curve']({ points: [0, 10], kind: 'linear', t: 0.5 }).value, 5)
  assert.throws(() => authoring['anim.curve']({ points: [1], kind: 'linear', t: 0.5 }), /E_AUTHORING_CURVE_POINTS/)
  assert.throws(() => authoring['anim.curve']({ points, kind: 'bezier' as never, t: 0.5 }), /E_AUTHORING_ANIM_KIND/)
})

test('UT-AUTHORING-031 anim.stagger：错峰延迟与总量', () => {
  const s = authoring['anim.stagger']({ index: 2, count: 4, step: 3 })
  assert.equal(s.delayFrames, 6)
  assert.equal(s.totalFrames, 9)
  assert.equal(s.t.toFixed(6), '0.666667')
  assert.equal(authoring['anim.stagger']({ index: 0, count: 4, step: 3 }).t, 0)
  assert.equal(authoring['anim.stagger']({ index: 3, count: 4, step: 3 }).t, 1)
  assert.throws(() => authoring['anim.stagger']({ index: 4, count: 4, step: 3 }), /E_AUTHORING_STAGGER_INDEX/)
  assert.throws(() => authoring['anim.stagger']({ index: 0, count: 0, step: 3 }), /E_AUTHORING_STAGGER_COUNT/)
})

test('运动求解接收宿主非零起点与分数帧时钟', () => {
  const doc = {
    tracks: [
      {
        target: 'opacity',
        keys: [
          { at: 0, value: 0 },
          { at: 24, value: 1 }
        ]
      }
    ]
  }
  const clock = {
    fps: 24,
    projectSeconds: 2.5208333333333335,
    instanceStartFrame: 60,
    localFrame: 0.5,
    validFrames: 96
  }
  assert.equal(motionSolve(doc, clock).opacity, 0.5 / 24)
})

test('UT-AUTHORING-032 solver 纯函数性：乱序 seek 与顺序一致（cameraSolve / motionSolve）', () => {
  const plan = {
    id: 'p',
    shots: [
      {
        span: [0, 12] as [number, number],
        rig: 'dolly' as const,
        path: {
          points: [
            [0, 0, 0],
            [12, 0, 0]
          ] as Array<[number, number, number]>,
          tension: 0
        },
        lookAt: { kind: 'point' as const, at: [0, 0, 0] as [number, number, number] }
      },
      {
        span: [12, 24] as [number, number],
        rig: 'orbit' as const,
        lookAt: { kind: 'point' as const, at: [0, 0, 0] as [number, number, number] }
      }
    ]
  }
  const sequential = [0, 1, 2, 3, 11, 12, 20].map((f) => cameraSolve(plan, f))
  const shuffled = [20, 3, 11, 0, 12, 2, 1].map((f) => cameraSolve(plan, f))
  assert.deepEqual(shuffled[0], sequential[6])
  assert.deepEqual(shuffled[1], sequential[3])

  const doc = {
    tracks: [
      {
        target: 'opacity',
        keys: [
          { at: 0, value: 0 },
          { at: 24, value: 1 }
        ]
      }
    ]
  }
  const seq = [0, 6, 12, 18, 24].map(
    (f) =>
      motionSolve(doc, {
        fps: 24,
        projectSeconds: (60 + f) / 24,
        instanceStartFrame: 60,
        localFrame: f,
        validFrames: 96
      }).opacity
  )
  const rev = [24, 18, 12, 6, 0]
    .map(
      (f) =>
        motionSolve(doc, {
          fps: 24,
          projectSeconds: (60 + f) / 24,
          instanceStartFrame: 60,
          localFrame: f,
          validFrames: 96
        }).opacity
    )
    .reverse()
  assert.deepEqual(rev, seq)
})

test('bound assembly view uses one arc preparation per shot and preserves closed, eased fractional seeks', () => {
  const plan = {
    id: 'bound-closed',
    shots: [
      {
        span: [0, 12],
        rig: 'dolly',
        path: {
          points: [
            [0, 0, 5],
            [2, 0, 5],
            [2, 4, 5]
          ],
          tension: 0.8,
          closed: true
        },
        ease: 'quad-in-out',
        lookAt: { kind: 'point', at: [0, 0, 0] }
      }
    ]
  } as Parameters<typeof cameraSolve>[0]
  const frames = [0, 2.75, 7.5, 11.75]
  const equivalent = frames.map((frame) => cameraSolve(plan, frame))
  const browser = installAuthoring({})
  const bound = browser.bindCameraPlan(plan)
  const hypot = Math.hypot
  let arcSpans = 0
  try {
    Math.hypot = (...values) => {
      arcSpans++
      return hypot(...values)
    }
    assert.deepEqual(bound(frames[3]!), equivalent[3])
    const initialized = arcSpans
    assert.ok(initialized > 0)
    for (const i of [0, 2, 1, 0, 3]) assert.deepEqual(bound(frames[i]!), equivalent[i])
    assert.equal(arcSpans, initialized)
  } finally {
    Math.hypot = hypot
  }
  assert.deepEqual(equivalent[0]!.position, [0, 0, 5])
  const bad = structuredClone(plan)
  bad.shots[0]!.path!.points = [
    [0, 0, 5],
    [0, 0, 5],
    [0, 0, 5]
  ]
  assert.throws(() => browser.bindCameraPlan(bad)(2.75), /E_AUTHORING_CAMERA_SPLINE/)
})

test('monotone interpolation preserves flat knots exactly and stays inside rising and falling segments', () => {
  const level = 1 / 13
  const evaluateKey = (points: number[], t: number) =>
    authoring['anim.key']({
      keys: points.map((value, at) => ({ at, value })),
      at: t * (points.length - 1),
      interp: 'monotone'
    }).value
  const evaluateCurve = (points: number[], t: number) => authoring['anim.curve']({ points, kind: 'monotone', t }).value
  for (const evaluate of [evaluateKey, evaluateCurve]) {
    assert.equal(evaluate([level, level], 0.2), level)
    assert.equal(evaluate([2, level, level, -1], 0.4), level)
    const next = 0.07692307692307694
    // Adjacent representable values: the Hermite sum used to go past either segment's start.
    for (const sign of [-1, 1]) {
      assert.equal(evaluate([sign * level, sign * next], 0.009), sign * level)
      assert.equal(evaluate([sign * next, sign * level], 0.02), sign * next)
    }
    const points = [-2, 0.123, 3, 2.8, 0]
    assert.equal(evaluate(points, 0), points[0])
    assert.equal(evaluate(points, 1), points[4])
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i]!
      const b = points[i + 1]!
      let previous = a
      for (let k = 1; k <= 40; k += 1) {
        const value = evaluate(points, (i + k / 40) / (points.length - 1))
        assert.ok(Math.min(a, b) <= value && value <= Math.max(a, b))
        assert.ok(a < b ? previous < value : previous > value)
        previous = value
      }
      assert.equal(previous, b)
    }
  }
  const keys = [
    { at: 0, value: 0 },
    { at: 1, value: 1 }
  ]
  assert.ok(authoring['anim.key']({ keys, at: 0.7, interp: 'spring' }).value > 1)
})
