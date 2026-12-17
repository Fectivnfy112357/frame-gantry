import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { surfaceHitSchema } from '@framegantry/schema'
import { firstSurfaceEntry } from '../../packages/engine/scene3d/src/motion/surface-contact.ts'
import { bindSurfaceQueries } from '../../packages/engine/scene3d/src/geometry/surface-selection.ts'
import { closestSurface, raySurface, waterTrack } from '@framegantry/scene3d'

test('真实网格的表面命中被运动读取，未命中不伪造水平面', () => {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 0, 0, 1, 1, 0, -1], 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 1, 0, 1, 1, 0, 1, 1], 3))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  mesh.position.y = 2
  mesh.updateMatrixWorld()
  const hits = raySurface(THREE, 'surface', mesh, [0, 5, 0], [0, -1, 0], 5)
  assert.equal(hits.length, 1)
  const hit = surfaceHitSchema.parse(hits[0])
  assert.deepEqual(hit.worldPoint, [0, 2, 0])
  assert.deepEqual(hit.worldNormal, [0, 1, 0])
  assert.ok(Math.abs(hit.worldNormalSmooth[2] - Math.SQRT1_2) < 1e-7)
  assert.equal(hit.distance, 3)
  const fromBelow = raySurface(THREE, 'surface', mesh, [0, 0, 0], [0, 1, 0], 5)
  assert.equal(fromBelow.length, 1)
  assert.deepEqual(fromBelow[0]!.worldNormal, [0, 1, 0])
  mesh.material.side = THREE.BackSide
  assert.deepEqual(raySurface(THREE, 'surface', mesh, [0, 5, 0], [0, -1, 0], 5), hits)
  const track = waterTrack(
    'stone',
    'body',
    hit.surfaceId,
    [
      { frame: 0, position: [0, 3, 0] },
      { frame: 20, position: [0, 1, 0] }
    ],
    hit.worldPoint[1],
    20
  )
  assert.equal(track.entries[0]!.seconds, 0.5)
  assert.deepEqual(track.entries[0]!.worldPoint, hit.worldPoint)
  assert.deepEqual(raySurface(THREE, 'surface', mesh, [5, 5, 0], [0, -1, 0], 5), [])
  assert.deepEqual(raySurface(THREE, 'surface', mesh, [0, 5, 0], [0, -1, 0], 2), [])
  assert.throws(() => raySurface(THREE, 'surface', mesh, [0, 5, 0], [0, 0, 0], 5), /E_SURFACE_RAY/)
})

test('同向射线不因方向分量的数值尺度改变有界世界命中', () => {
  const geometry = new THREE.PlaneGeometry(4, 4)
  const mesh = new THREE.Mesh(geometry)
  mesh.scale.set(-2, 3, 0.5)
  mesh.position.set(1, 0, 2)
  mesh.updateMatrixWorld()
  try {
    for (const scale of [1, 1e-200, 1e200]) {
      const direction = [0, 0, -scale] as [number, number, number]
      const hits = raySurface(THREE, 'plane', mesh, [1.5, 0.5, 5], direction, 4)
      assert.equal(hits.length, 1)
      assert.deepEqual(hits[0]!.worldPoint, [1.5, 0.5, 2])
      assert.equal(hits[0]!.distance, 3)
      assert.deepEqual(raySurface(THREE, 'plane', mesh, [1.5, 0.5, 5], direction, 2), [])
    }
  } finally {
    geometry.dispose()
    mesh.material.dispose()
  }
})

test('接触点使用同一个线段内根，不能从已舍入的绝对帧倒算位置', () => {
  const frame = 2 ** 52
  const track = waterTrack(
    'stone',
    'body',
    'surface',
    [
      { frame, position: [0, 3, 0] },
      { frame: frame + 2, position: [20, -5, 0] },
      { frame: frame + 4, position: [40, 3, 0] }
    ],
    0,
    1
  )
  const events = track.eventsIn(frame, frame + 4)
  assert.deepEqual(
    events.map((event) => [event.kind, event.crossingIndex, event.worldPoint]),
    [
      ['enter', 0, [7.5, 0, 0]],
      ['exit', 0, [32.5, 0, 0]]
    ]
  )
  assert.deepEqual(track.eventsIn(frame, events[1]!.seconds), [events[0]])
  assert.deepEqual(track.eventsIn(events[1]!.seconds, frame + 4), [events[1]])
})

test('静态三角网格按有效分组及绘制范围取世界米，保留稀疏层和原面号', () => {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [2, 3, 4, 8].flatMap((y) => [-1, y, -1, 0, y, 1, 1, y, -1]),
      3
    )
  )
  geometry.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  geometry.computeVertexNormals()
  geometry.addGroup(0, 3, 0)
  geometry.addGroup(6, 3, 0)
  geometry.addGroup(9, 3, 1)
  const materials = [
    new THREE.MeshBasicMaterial({ side: THREE.BackSide }),
    new THREE.MeshBasicMaterial({ visible: false })
  ]
  const mesh = new THREE.Mesh(geometry, materials)
  mesh.scale.set(-2, 2, 3)
  mesh.position.y = 1
  mesh.updateMatrixWorld()
  try {
    const probe = () => raySurface(THREE, 'deck', mesh, [0, 10, 0], [0, -1, 0], 6)
    assert.deepEqual(
      probe().map((h) => [h.faceId, h.worldPoint[1], h.distance, h.worldNormal[1]]),
      [
        [2, 9, 1, 1],
        [0, 5, 5, 1]
      ]
    )
    assert.deepEqual(raySurface(THREE, 'deck', mesh, [0, 10, 0], [0, -1, 0], 0.5), [])
    const indexBefore = [...geometry.index!.array]
    geometry.setDrawRange(3, 6)
    assert.deepEqual(
      probe().map((h) => h.faceId),
      [2]
    )
    geometry.clearGroups()
    assert.deepEqual(probe(), [], '多材质没有分组，不存在绘制三角形')
    geometry.addGroup(3, 3, 0)
    assert.deepEqual(
      probe().map((h) => h.faceId),
      [1]
    )
    assert.deepEqual([...geometry.index!.array], indexBefore, '查询不能重排绘制索引')
  } finally {
    geometry.dispose()
    materials.forEach((material) => material.dispose())
  }
})

test('查询只使用已提交的世界仿射矩阵，并对顶点版本改变重新计算局部范围', () => {
  const geometry = new THREE.PlaneGeometry(2, 2)
  const mesh = new THREE.Mesh(geometry)
  mesh.matrixWorld.set(1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1)
  const origin: [number, number, number] = [1.91, 0.95, 5]
  const direction: [number, number, number] = [0, 0, -1]
  function probe(from = origin) {
    return raySurface(THREE, 'panel', mesh, from, direction, 5)
  }
  try {
    // Local [0.96, 0.95, 0] is valid even though the sheared point exceeds
    // the radius from scaling the source sphere by just the longest column.
    const first = probe()
    assert.equal(first.length, 1)
    assert.equal(first[0]!.distance, 5)
    assert.ok(Math.abs(first[0]!.worldPoint[0] - 1.91) < 1e-12)
    const position = geometry.attributes.position!
    for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + 10)
    position.needsUpdate = true
    assert.deepEqual(probe(), [])
    assert.equal(probe([11.91, 0.95, 5]).length, 1)
    mesh.matrixWorld.elements[3] = 1
    assert.throws(() => probe(), /E_SURFACE_RAY/)
  } finally {
    geometry.dispose()
    mesh.material.dispose()
  }
})

test('非均匀缩放后按世界距离选择最近三角形，并跟随绘制版本', () => {
  const geometry = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.Float32BufferAttribute([1, -3, -2, 1, 3, -2, 1, 0, 3, -3, 2, -2, 3, 2, -2, 0, 2, 3], 3)
  )
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  mesh.scale.set(5, 1, 1)
  mesh.updateMatrixWorld(true)
  const probe = (limit: number) => closestSurface(THREE, 'scaled', mesh, [0, 0, 0], limit)
  assert.equal(probe(6)?.faceId, 1)
  assert.equal(probe(6)?.distance, 2)
  assert.equal(probe(1), null)
  geometry.setDrawRange(0, 3)
  assert.equal(probe(6)?.faceId, 0)
  assert.equal(probe(6)?.distance, 5)
  const positions = geometry.getAttribute('position')
  for (let i = 0; i < 3; i++) positions.setX(i, 2)
  positions.needsUpdate = true
  assert.equal(probe(6), null)
  assert.equal(probe(11)?.distance, 10)
})

test('射线与最近点共享当前绘制拓扑，保留跨树节点的原始面号', () => {
  // Unordered heights force BVH partitioning without changing drawing order.
  const levels = Array.from({ length: 29 }, (_, i) => (i * 13) % 29)
  const geo = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      levels.flatMap((y) => [-1, y, -1, 0, y, 1, 1, y, -1]),
      3
    )
  )
  const drawIndex = levels.flatMap((_, i) => [i * 3, i * 3 + 1, i * 3 + 2])
  geo.setIndex(drawIndex)
  geo.computeVertexNormals()
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial())
  mesh.scale.set(-3, 2, 4)
  mesh.position.set(7, 1, 11)
  mesh.updateMatrixWorld(true)
  const start: [number, number, number] = [7, 62, 11]
  const ray = () => raySurface(THREE, 'deck', mesh, start, [0, -1, 0], 61)
  const nearest = () => closestSurface(THREE, 'deck', mesh, start, 61)
  try {
    const expected = levels.map((height, faceId) => ({ faceId, y: height * 2 + 1 })).sort((a, b) => b.y - a.y)
    assert.deepEqual(
      ray().map((h) => ({ faceId: h.faceId, y: h.worldPoint[1] })),
      expected
    )
    assert.deepEqual(nearest(), ray()[0])
    assert.deepEqual([...geo.index!.array], drawIndex, '查询不能重排绘制索引')

    const last = levels.indexOf(28)
    geo.setDrawRange(last * 3, 3)
    for (const [corner, vertex] of [0, 1, 2].entries()) geo.index!.setX(last * 3 + corner, vertex)
    geo.index!.needsUpdate = true
    assert.deepEqual(
      ray().map((h) => ({ faceId: h.faceId, y: h.worldPoint[1] })),
      [{ faceId: last, y: 1 }]
    )
    assert.deepEqual(nearest(), ray()[0])
    geo.setDrawRange(0, 0)
    assert.deepEqual(ray(), [])
    assert.equal(nearest(), null)
  } finally {
    geo.dispose()
    mesh.material.dispose()
  }
})

test('同源射线与最近点复用局部树，刚体移动不重建，释放后不复用旧树', () => {
  const geometry = new THREE.PlaneGeometry(2, 2)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  let built = 0
  class CountingGeometry extends THREE.BufferGeometry {
    constructor() {
      super()
      built++
    }
  }
  const T = { ...THREE, BufferGeometry: CountingGeometry }
  const ray = () => raySurface(T, 'deck', mesh, [0, 0, 10], [0, 0, -1], 20)
  const nearest = () => closestSurface(T, 'deck', mesh, [0, 0, 10], 20)
  try {
    mesh.updateMatrixWorld(true)
    assert.equal(ray()[0]?.distance, 10)
    assert.equal(nearest()?.distance, 10)
    assert.equal(built, 1)

    mesh.position.z = 3
    mesh.updateMatrixWorld(true)
    assert.equal(nearest()?.distance, 7)
    assert.equal(ray()[0]?.distance, 7)
    assert.equal(built, 1)

    geometry.getAttribute('position').needsUpdate = true
    assert.equal(ray()[0]?.distance, 7)
    assert.equal(built, 2)

    geometry.dispose()
    // Three allows a disposed geometry to be submitted again; its next read
    // must prepare a fresh index, even if version and topology stayed equal.
    assert.equal(nearest()?.distance, 7)
    assert.equal(built, 3)
    assert.equal(ray()[0]?.distance, 7)
    assert.equal(built, 3)
  } finally {
    geometry.dispose()
    mesh.material.dispose()
  }
})

test('真实贴水轨迹在键帧入水时使用右侧入水速度，分窗仍只归属一次', () => {
  const track = waterTrack(
    'actor',
    'sole',
    'water',
    [
      { frame: 0, position: [0, 2, 0] },
      { frame: 2, position: [1, 0, 0] },
      { frame: 4, position: [4, -0.25, 0] }
    ],
    0,
    2
  )
  assert.deepEqual(track.eventsIn(0, 1), [], '接口以半开源秒范围交付')
  const events = track.eventsIn(1, 2)
  assert.equal(events.length, 1)
  const [entry] = events
  assert.equal(entry?.kind, 'enter')
  assert.equal(entry?.seconds, 1)
  assert.deepEqual(entry?.worldPoint, [1, 0, 0])
  assert.deepEqual(entry?.relativeVelocity, [3, -0.25, 0], '废弃的接近段速度为 [1, -2, 0]')
  assert.deepEqual(entry?.relativeVelocity, track.trajectoryAt(1).velocity)
  assert.deepEqual(track.eventsIn(1, 1.5), events)
})

test('层叠表面保留完整命中并要求显式支撑层，换绘制顺序或未命中不误绑', () => {
  const floor = (height: number) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = height
    mesh.updateMatrixWorld(true)
    return mesh
  }
  const deck = floor(3)
  const road = floor(0)
  const declarations = [
    { surfaceId: 'road', mesh: road },
    { surfaceId: 'deck', mesh: deck }
  ]
  const query = { origin: [0.25, 5, 0.1], direction: [0, -1, 0], maxDistance: 6 } as {
    origin: [number, number, number]
    direction: [number, number, number]
    maxDistance: number
  }
  const group = bindSurfaceQueries(THREE, declarations)
  try {
    assert.deepEqual(
      group.ray(query).map((hit) => hit.surfaceId),
      ['deck', 'road']
    )
    assert.deepEqual(bindSurfaceQueries(THREE, [...declarations].reverse()).ray(query), group.ray(query))
    assert.equal(group.nearest(query.origin, 6)?.surfaceId, 'deck')
    assert.throws(() => group.support(query), /E_SURFACE_AMBIGUOUS/)
    assert.equal(group.support(query, { surfaceId: 'road' })?.distance, 5)
    assert.equal(group.support({ ...query, maxDistance: 1 }, { surfaceId: 'road' }), null)
    assert.throws(() => group.support(query, { surfaceId: 'missing' }), /E_SURFACE_OWNER/)
    assert.throws(() => bindSurfaceQueries(THREE, [declarations[0]!, declarations[0]!]), /E_SURFACE_OWNER/)
  } finally {
    for (const mesh of [deck, road]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
})

test('垂直平移的水平面参与连续求交，按源秒归属相对速度与真实接触位置', () => {
  const keys = [
    { frame: 0, position: [0, 1, 0] },
    { frame: 2, position: [2, 1, 0] },
    { frame: 4, position: [4, 5, 0] }
  ] satisfies Parameters<typeof waterTrack>[3]
  const motion = {
    origin: [0, 0, 0],
    linearVelocity: [0, 1, 0],
    angularVelocity: [0, 0, 0]
  } satisfies NonNullable<Parameters<typeof waterTrack>[6]>
  const track = waterTrack('subject', 'tip', 'water', keys, 0, 1, motion)
  assert.equal(track.eventsIn(0, 1).length, 0)
  const entries = track.eventsIn(1, 2)
  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0]?.worldPoint, [1, 1, 0])
  assert.deepEqual(entries[0]?.relativeVelocity, [1, -1, 0])
  const exit = track.eventsIn(3, 4)[0]
  assert.equal(exit?.kind, 'exit')
  assert.equal(exit?.seconds, 3)
  assert.throws(
    () =>
      waterTrack('subject', 'tip', 'water', keys, 0, 1, {
        ...motion,
        angularVelocity: [1, 0, 0]
      }),
    /E_WATER_SURFACE_MOTION/
  )
})

test('同一连续求交入口可绑定不同主体，保留移动面的点速度和半开归属', () => {
  const solve = (partId: string, through: number, inside: boolean) =>
    firstSurfaceEntry({
      identity: { subjectId: 'actor', partId, surfaceId: 'moving', crossingIndex: 0 },
      span: { from: 0, to: 0.5, gap: (u) => u * u - u + 3 / 16 },
      sourceOrigin: 7,
      visibility: { from: 7, to: through },
      endpointAt(u) {
        return { point: [0, u * u + u + 3 / 16, 0], velocity: [0, 2 * u + 1, 0] }
      },
      surfaceAt(u, [x, , z]) {
        return inside ? { point: [x, 2 * u, z], normal: [0, 1, 0], velocity: [0, 2, 0] } : null
      }
    })
  const entry = solve('tool', 8, true)?.event
  assert.equal(entry?.seconds, 7.25)
  assert.deepEqual(entry?.worldPoint, [0, 0.5, 0])
  assert.deepEqual(entry?.relativeVelocity, [0, -0.5, 0])
  assert.deepEqual(solve('sole', 8, true)?.event, { ...entry, partId: 'sole' })
  assert.equal(solve('tool', 7.25, true)?.event, null)
  assert.equal(solve('tool', 8, false)?.event, null)
})

test('同一绘制几何的两种可见分组同时复用，索引换版均失效', () => {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, 0, -1, 0, 0, 1, 1, 0, -1, -1, 2, -1, 0, 2, 1, 1, 2, -1], 3)
  )
  geometry.setIndex([0, 1, 2, 3, 4, 5])
  geometry.addGroup(0, 3, 0)
  geometry.addGroup(3, 3, 1)
  geometry.computeVertexNormals()
  const yes = new THREE.MeshBasicMaterial()
  const no = new THREE.MeshBasicMaterial({ visible: false })
  const lower = new THREE.Mesh(geometry, [yes, no])
  const upper = new THREE.Mesh(geometry, [no, yes])
  let builds = 0
  const T = {
    ...THREE,
    BufferGeometry: class CountingGeometry extends THREE.BufferGeometry {
      constructor() {
        super()
        builds++
      }
    }
  }
  const ray = (mesh: typeof lower) => raySurface(T, 'deck', mesh, [0, 5, 0], [0, -1, 0], 10)[0]!
  const near = (mesh: typeof lower) => closestSurface(T, 'deck', mesh, [0, 5, 0], 10)
  try {
    for (let n = 0; n < 5; n++) {
      assert.equal(ray(lower).faceId, 0)
      assert.equal(ray(upper).faceId, 1)
      assert.equal(near(lower)?.worldPoint[1], 0)
      assert.equal(near(upper)?.worldPoint[1], 2)
    }
    assert.equal(builds, 2)
    geometry.setIndex([3, 4, 5, 0, 1, 2])
    assert.equal(ray(lower).worldPoint[1], 2)
    assert.equal(ray(upper).worldPoint[1], 0)
    assert.equal(builds, 4)
  } finally {
    geometry.dispose()
    yes.dispose()
    no.dispose()
  }
})

test('末端只到达水面不是本轨迹入水，续段给出右侧速度后才交付事件', () => {
  const track = (end: boolean) =>
    waterTrack(
      'tip',
      'part',
      'surface',
      [
        { frame: 0, position: [0, 2, 0] },
        { frame: 10, position: [1, 0, 0] },
        ...(end ? [{ frame: 20, position: [3, -1, 0] } satisfies Parameters<typeof waterTrack>[3][number]] : [])
      ],
      0,
      10
    )
  assert.deepEqual(track(false).entries, [])
  assert.deepEqual(track(true).eventsIn(0, 1), [])
  assert.equal(track(true).eventsIn(1, 2)[0]?.seconds, 1)
  assert.deepEqual(track(true).eventsIn(1, 2)[0]?.relativeVelocity, [2, -1, 0])
})
