import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { rootSampleSchema, poseSampleSchema } from '@framegantry/schema'
import { waterTrack, rootSampleAt, solveLocalPose } from '@framegantry/scene3d'

test('运动轨迹按秒生产根位姿与速度，实际三维对象读取同一结果', () => {
  const path = waterTrack(
    'actor',
    'body',
    'floor',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 20, position: [2, -1, 0] }
    ],
    0,
    20
  )
  const root = rootSampleAt('actor', 0.25, path.trajectoryAt, [0, 0, 0, 1])
  assert.deepEqual(rootSampleSchema.parse(root), root)
  assert.deepEqual(root.position, [0.5, 0.5, 0])
  assert.deepEqual(root.worldVelocity, [2, -2, 0])
  const object = new THREE.Object3D()
  object.position.set(...root.position)
  object.quaternion.set(...root.quaternion)
  assert.deepEqual(object.position.toArray(), [0.5, 0.5, 0])
  const pose = solveLocalPose(
    THREE,
    root,
    [0, 0, 0],
    [
      {
        id: 'wrist',
        parent: null,
        localPosition: [0, 0, 0],
        localRotation: [0, 0, 0, 1],
        localVelocity: [0, 0, 0],
        angularVelocity: [0, 0, 1]
      }
    ],
    [{ id: 'hand', joint: 'wrist', localPosition: [1, 0, 0], localVelocity: [0, 0, 0] }]
  )
  assert.deepEqual(poseSampleSchema.parse(pose), pose)
  assert.deepEqual(pose.endpoints[0]!.worldPoint, [1.5, 0.5, 0])
  assert.deepEqual(pose.endpoints[0]!.worldVelocity, [2, -1, 0])
  const wrist = new THREE.Object3D()
  wrist.position.set(...pose.joints[0]!.localPosition)
  wrist.quaternion.set(...pose.joints[0]!.localRotation)
  object.add(wrist)
  const hand = new THREE.Object3D()
  hand.position.set(1, 0, 0)
  wrist.add(hand)
  object.updateMatrixWorld(true)
  assert.deepEqual(hand.getWorldPosition(new THREE.Vector3()).toArray(), pose.endpoints[0]!.worldPoint)
  assert.throws(() => rootSampleAt('actor', 1, path.trajectoryAt, [0, 0, 0, 1]), /E_TRAJECTORY_TIME/)
  assert.throws(() => rootSampleAt('actor', 1.1, path.trajectoryAt, [0, 0, 0, 1]), /E_TRAJECTORY_TIME/)
  for (const fps of [24, 30, 60, 120]) {
    const same = waterTrack(
      'actor',
      'body',
      'floor',
      [
        { frame: 0, position: [0, 1, 0] },
        { frame: fps, position: [2, -1, 0] }
      ],
      0,
      fps
    )
    assert.deepEqual(rootSampleAt('actor', 0.25, same.trajectoryAt, [0, 0, 0, 1]), root)
  }
})

test('关节依赖可先引用后声明，循环与缺失必须拒绝', () => {
  const root = {
    objectId: 'actor',
    seconds: 0,
    position: [0, 0, 0] as [number, number, number],
    quaternion: [0, 0, 0, 1] as [number, number, number, number],
    worldVelocity: [0, 0, 0] as [number, number, number]
  }
  const joint = {
    id: 'child',
    parent: 'parent',
    localPosition: [1, 0, 0] as [number, number, number],
    localRotation: [0, 0, 0, 1] as [number, number, number, number],
    localVelocity: [0, 0, 0] as [number, number, number],
    angularVelocity: [0, 0, 0] as [number, number, number]
  }
  const parent = { ...joint, id: 'parent', parent: null, localPosition: [0, 1, 0] as [number, number, number] }
  const endpoint = {
    id: 'hand',
    joint: 'child',
    localPosition: [0, 1, 0] as [number, number, number],
    localVelocity: [0, 0, 0] as [number, number, number]
  }
  assert.deepEqual(
    solveLocalPose(THREE, root, [0, 0, 0], [joint, parent], [endpoint]).endpoints[0]!.worldPoint,
    [1, 2, 0]
  )
  assert.throws(() => solveLocalPose(THREE, root, [0, 0, 0], [joint], [endpoint]), /E_POSE_JOINT_MISSING/)
  assert.throws(
    () => solveLocalPose(THREE, root, [0, 0, 0], [joint, { ...parent, parent: 'child' }], [endpoint]),
    /E_POSE_CYCLE/
  )
  const huge = { ...root, position: [1e308, 0, 0] as [number, number, number] }
  assert.throws(
    () => solveLocalPose(THREE, huge, [0, 0, 0], [{ ...parent, localPosition: [1e308, 0, 0] }], []),
    /E_POSE_INPUT/
  )
})

test('秒轨迹折点精确落在共享节点，速度采用右侧生效段', () => {
  const fps = 49
  const seam = 1 / fps
  const path = waterTrack(
    'actor',
    'body',
    'floor',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 1, position: [8, 1, 0] },
      { frame: 2, position: [8, 1, 4] }
    ],
    0,
    fps
  )
  assert.ok(seam * fps < 1, 'a round trip through frame space would use the incoming segment')
  const sample = rootSampleAt('actor', seam, path.trajectoryAt, [0, 0, 0, 1])
  assert.deepEqual(sample.position, path.at(1))
  assert.deepEqual(sample.worldVelocity.slice(0, 2), [0, 0])
  assert.ok(Math.abs(sample.worldVelocity[2] - 4 * fps) < 1e-12)
  assert.deepEqual(path.trajectoryAt(seam / 2).position, [4, 1, 0])
  const interior = path.trajectoryAt(1.5 / fps).position
  assert.deepEqual(interior.slice(0, 2), [8, 1])
  assert.ok(Math.abs(interior[2] - 2) < 1e-14)
  assert.throws(() => path.trajectoryAt(2 / fps), /E_TRAJECTORY_TIME/)
})

test('折点秒碰撞时不把多个不同节点猜成单个右侧位置', () => {
  const first = 9007199254740943
  const fps = 3
  const path = waterTrack(
    'actor',
    'body',
    'floor',
    [
      { frame: first, position: [0, 1, 0] },
      { frame: first + 1, position: [1, 1, 0] },
      { frame: first + 2, position: [1, 1, 1] },
      { frame: first + 4, position: [1, 1, 2] }
    ],
    0,
    fps
  )
  assert.equal(first / fps, (first + 1) / fps)
  assert.deepEqual(path.at(first + 1), [1, 1, 0])
  assert.throws(() => path.trajectoryAt(first / fps), /E_TRAJECTORY_TIME: adjacent keys lose precision/)
})

test('同一输出帧内分段线性轨迹的入水和离水都有精确源时间', () => {
  const fps = 24
  const path = waterTrack(
    'actor',
    'body',
    'floor',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: 0.25, position: [0.25, -1, 0] },
      { frame: 0.75, position: [0.75, 1, 0] },
      { frame: 1, position: [1, 1, 0] }
    ],
    0,
    fps
  )
  const [enter, exit] = path.eventsIn(0, 1 / fps)
  assert.ok(enter && exit)
  assert.deepEqual([enter.kind, exit.kind, enter.crossingIndex, exit.crossingIndex], ['enter', 'exit', 0, 0])
  assert.deepEqual([enter.seconds, exit.seconds], [0.125 / fps, 0.5 / fps])
  assert.deepEqual(
    [enter.worldPoint, exit.worldPoint],
    [
      [0.125, 0, 0],
      [0.5, 0, 0]
    ]
  )
  assert.deepEqual(path.eventsIn(0, exit.seconds), [enter])
  assert.deepEqual(path.eventsIn(exit.seconds, 1 / fps), [exit])
})

test('可表示的首尾秒跨越极宽区间时仍可求中点，不可表示的秒端点明确拒绝', () => {
  const track = (fps: number) =>
    waterTrack(
      'actor',
      'body',
      'floor',
      [
        { frame: -1, position: [0, 1, 0] },
        { frame: 1, position: [2, 1, 0] }
      ],
      0,
      fps
    )
  const wide = track(1e-308)
  assert.deepEqual(wide.trajectoryAt(0), { position: [1, 1, 0], velocity: [1e-308, 0, 0] })
  assert.deepEqual(wide.at(0), [1, 1, 0])
  const unrepresentable = track(1e-309)
  assert.throws(() => unrepresentable.trajectoryAt(0), /E_TRAJECTORY_TIME/)
  assert.deepEqual(unrepresentable.at(0), [1, 1, 0])
})

test('求交精确整帧归到后一半开窗且不吞相邻真实事件', () => {
  for (const fps of [24, 30, 60]) {
    const boundary = 15 / fps
    const probe = (height: number) =>
      waterTrack(
        'actor',
        'body',
        'floor',
        [
          { frame: 0, position: [0, height, 0] },
          { frame: 22, position: [22, height - 22, 0] }
        ],
        0,
        fps
      )
    const before = probe(15 - 2 ** -48)
    const exact = probe(15)
    const after = probe(15 + 2 ** -48)
    assert.ok(before.entries[0]!.seconds < boundary)
    assert.ok(after.entries[0]!.seconds > boundary)
    assert.equal(exact.entries[0]!.seconds, boundary)
    assert.deepEqual(exact.eventsIn(boundary, 16 / fps), probe(15).eventsIn(boundary, 16 / fps))
    assert.deepEqual(exact.eventsIn(0, boundary), [])
    assert.deepEqual(exact.eventsIn(boundary, 16 / fps), exact.eventsIn(0, 16 / fps))
    assert.equal(exact.eventsIn(boundary, 16 / fps).length, 1)
  }
})

test('轨迹、进入、离开和初始接触共享有限的同段速度', () => {
  const track = (a: number, b: number, fps: number) =>
    waterTrack(
      'actor',
      'body',
      'floor',
      [
        { frame: 0, position: [0, a, 0] },
        { frame: 2, position: [0, b, 0] }
      ],
      0,
      fps
    )
  const enter = track(1e308, -1e308, 1)
  assert.deepEqual(enter.trajectoryAt(1).velocity, [0, -1e308, 0])
  assert.deepEqual(enter.entries[0]!.relativeVelocity, enter.trajectoryAt(1).velocity)
  const exit = track(-1e308, 1e308, 1)
  assert.deepEqual(exit.trajectoryAt(0).velocity, [0, 1e308, 0])
  assert.deepEqual(
    exit.eventsIn(0, 2).map((event) => event.relativeVelocity),
    [
      [0, 1e308, 0],
      [0, 1e308, 0]
    ]
  )
  assert.throws(() => track(1e308, -1e308, 4), /E_TRAJECTORY_TIME: state is not representable/)
})

test('接触速度和秒轨迹导数不随源帧起点平移', () => {
  const fps = 3
  for (const start of [0, 2 ** 52, 2 ** 52 + 1]) {
    const track = waterTrack(
      'actor',
      'hand',
      'water',
      [
        { frame: start, position: [0, 1, 0] },
        { frame: start + 1, position: [3, -1, 0] }
      ],
      0,
      fps
    )
    const [enter] = track.eventsIn(start / fps, (start + 1) / fps)
    assert.ok(enter)
    assert.deepEqual(enter.relativeVelocity, [9, -6, 0])
    assert.deepEqual(enter.worldPoint, [1.5, 0, 0])
    assert.equal(track.eventsIn((start + 1) / fps, (start + 2) / fps).length, 0)
    assert.deepEqual(track.trajectoryAt(start / fps).velocity, [9, -6, 0])
  }
})

test('速度分式不会因中间乘积溢出或下溢而失真', () => {
  for (const [frame, y, fps, velocity] of [
    [2, 5e307, 4, 1e308],
    [Number.MIN_VALUE, Number.MIN_VALUE, Number.MIN_VALUE, Number.MIN_VALUE]
  ] as const) {
    const track = waterTrack(
      'actor',
      'hand',
      'water',
      [
        { frame: -frame, position: [0, y, 0] },
        { frame, position: [0, -y, 0] }
      ],
      0,
      fps
    )
    const [enter] = track.eventsIn(0, 1)
    assert.equal(enter?.seconds, 0)
    assert.deepEqual(enter?.relativeVelocity, [0, -velocity, 0])
    assert.deepEqual(track.trajectoryAt(0).velocity, [0, -velocity, 0])
  }
})

test('水平面相对速度在平移与旋转抵消后再检查可表示性', () => {
  const keys = [
    { frame: -1, position: [-8e307, 1, 1] as [number, number, number] },
    { frame: 1, position: [8e307, -1, 1] as [number, number, number] }
  ]
  const track = (translation: number) =>
    waterTrack('actor', 'hand', 'water', keys, 0, 1, {
      origin: [0, 0, 0],
      linearVelocity: [translation, 0, 0],
      angularVelocity: [0, 1.4e308, 0]
    })
  assert.deepEqual(track(-1.4e308).entries[0]?.relativeVelocity, [8e307, -1, 0])
  assert.throws(() => track(1.4e308), /E_TRAJECTORY_TIME: state is not representable/)
})

test('平移与旋转的有限大项抵消不能抹掉主体速度', () => {
  const track = waterTrack(
    'actor',
    'hand',
    'water',
    [
      { frame: -1, position: [-1, 1, 1] },
      { frame: 1, position: [1, -1, 1] }
    ],
    0,
    1,
    { origin: [0, 0, 0], linearVelocity: [-1e308, 0, 0], angularVelocity: [0, 1e308, 0] }
  )
  assert.deepEqual(track.entries[0]?.relativeVelocity, [1, -1, 0])
})

test('水平面相对速度保留可表示的超宽力臂与次正规旋转贡献', () => {
  const make = (x0: number, x1: number, z: number, originZ: number, yawRate: number) =>
    waterTrack(
      'actor',
      'hand',
      'water',
      [
        { frame: -1, position: [x0, 1, z] },
        { frame: 1, position: [x1, -1, z] }
      ],
      0,
      1,
      { origin: [0, 0, originZ], linearVelocity: [0, 0, 0], angularVelocity: [0, yawRate, 0] }
    )
  const wide = make(0, 0, 1e308, -1e308, 0.5)
  assert.deepEqual(wide.entries[0]?.relativeVelocity, [-1e308, -1, 0])
  const tiny = make(0, 2 * Number.MIN_VALUE, Number.MIN_VALUE, 0, 0.5)
  assert.deepEqual(tiny.entries[0]?.relativeVelocity.slice(0, 2), [0, -1])
})

test('不等长杆件的局部约束保留真实长度与残差，不能用等长腿近似', async () => {
  const { hingePose } = await import('../../packages/engine/scene3d/src/character/hinge-pose.ts')
  const end = (first: number, second: number, solve: ReturnType<typeof hingePose>) => {
    const a = solve.first,
      b = a + solve.second
    return [-first * Math.sin(a) - second * Math.sin(b), first * Math.cos(a) + second * Math.cos(b)]
  }
  for (const [a, b, x, y] of [
    [1.2, 2.5, 0.3, 1.6],
    [2.5, 1.2, -1.1, 2.2],
    [0.411, 0.409, 0.04, 0.8]
  ] as const) {
    const solve = hingePose(a, b, x, y)
    const [forward, down] = end(a, b, solve)
    assert.ok(Math.hypot(forward! - x, down! - y) < 1e-14)
    assert.equal(solve.residual, 0)
  }
  const short = hingePose(0.8, 0.4, 0, 0)
  assert.ok(Math.abs(short.residual - 0.4) < 1e-15)
  assert.ok(Math.abs(end(0.8, 0.4, short)[1]! - 0.4) < 1e-15)
  assert.ok(Math.abs(hingePose(1, 2, 0, 4).residual - 1) < 1e-15)
})
