import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { rngStream } from '@framegantry/det'
import type { GroundActor } from '../../../packages/engine/scene3d/src/character/crowd.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

const vendor = install({ THREE: T })
const kit = vendor.bind({ 'color.accent': '#ff0000' })
const paint = { color: 'color.accent', seed: 11, wear: 0.1, scale: 3 }

test('材质表面取主题颜色，按种子生成可重放的凹凸、粗糙与磨损纹理，随材质释放', () => {
  for (const kind of ['wood', 'stone', 'glass', 'metal', 'cloth']) {
    const a = kit.surface({ ...paint, kind })
    const b = vendor.bind({ 'color.accent': '#0000ff' }).surface({ ...paint, kind })
    assert.equal(a.color.getHexString(), 'ff0000')
    assert.equal(b.color.getHexString(), '0000ff')
    assert.deepEqual(a.bumpMap.image.data, b.bumpMap.image.data)
    assert.equal(a.bumpMap.repeat.x, 3)
    assert.equal(a.transparent, kind === 'glass')
    assert.notDeepEqual(a.bumpMap.image.data, kit.surface({ ...paint, kind, seed: 12 }).bumpMap.image.data)
    let released = 0
    a.bumpMap.addEventListener('dispose', () => released++)
    a.dispose()
    assert.equal(released, 1)
  }
  assert.throws(() => kit.surface({ ...paint, kind: 'metal', wear: 2 }), /E_DOMAIN_MATERIAL_RANGE/)
  assert.throws(() => kit.surface({ kind: 'metal', color: 'color.missing' }), /E_MODEL_TOKEN_MISSING/)
})

test('静态组共享几何使用实例，不同几何按兼容状态合批，透明、不同阴影或自定义回调保持独立', () => {
  const g = new T.BoxGeometry()
  const mat = kit.surface({ ...paint, kind: 'stone' })
  const a = new T.Mesh(g, mat),
    b = new T.Mesh(g, mat)
  const distinct = a.clone()
  distinct.castShadow = true
  const glass = kit.surface({ ...paint, kind: 'glass' })
  const pane = new T.Mesh(g, glass),
    pane2 = pane.clone()
  const callback = a.clone()
  callback.onBeforeRender = () => {}
  b.position.set(2, 3, 4)
  const group = kit.geom.batch([a, b, pane, pane2, distinct, callback])
  for (const o of [pane, pane2, distinct, callback]) assert.equal(o.parent, group)
  const instanced = group.children.find((o: any) => o.isInstancedMesh)
  assert.equal(instanced.count, 2)
  const result = new T.Matrix4()
  instanced.getMatrixAt(1, result)
  assert.deepEqual(result.elements, b.matrix.elements)
  const mixed = kit.geom.batch([a, new T.Mesh(new T.SphereGeometry(), mat)])
  assert.equal(mixed.children.length, 1)
  assert.equal(mixed.children[0].isBatchedMesh, true)
  assert.equal(mixed.children[0].instanceCount, 2)
  assert.throws(() => kit.geom.batch([pane]), /E_STATIC_PARENT/)
})

test('群体的坐站姿态与步行路径按本地时间重建，种子相同时逐矩阵复现', () => {
  const base = {
    position: [0, 0, 0] as GroundActor['position'],
    height: 1.8,
    seed: 73,
    outfit: kit.surface({ ...paint, kind: 'cloth' }),
    skin: new T.MeshStandardMaterial()
  }
  function group(seed: number) {
    return kit.character.crowd([
      { ...base, pose: 'stand' },
      { ...base, pose: 'sit' },
      {
        ...base,
        pose: 'walk',
        seed,
        path: [
          [0, 0, 0],
          [2, 0, 0]
        ],
        speed: 1
      }
    ])
  }
  function snapshot(g: any, t: number) {
    g.setTime(t)
    g.root.updateMatrixWorld(true)
    const out: number[] = []
    g.root.traverse((o: any) => out.push(...o.matrixWorld.elements))
    return out
  }
  const g = group(13)
  const initial = snapshot(g, 1)
  const [standing, seated, walking] = g.root.children
  assert.ok(new T.Box3().setFromObject(standing).max.y > new T.Box3().setFromObject(seated).max.y)
  assert.ok(Math.abs(walking.position.x - 1) < 0.001)
  assert.notDeepEqual(snapshot(g, 10), initial)
  assert.equal(walking.position.x, 2)
  assert.deepEqual(snapshot(g, 1), initial)
  assert.deepEqual(snapshot(group(13), 1), initial)
  assert.notDeepEqual(snapshot(group(14), 1), initial)
  assert.throws(() => kit.character.crowd([{ ...base, pose: 'walk', path: [[0, 0, 0]] }]), /E_ACTOR_PATH/)
  assert.throws(() => g.setTime(NaN), /E_ACTOR_TIME/)
})

test('带标识的走路演员使用真实骨骼，插入未命名观众后仍按同一标识与秒重放', () => {
  const look = {
    position: [0, 0, 0] as GroundActor['position'],
    height: 1.8,
    seed: 73,
    outfit: kit.surface({ ...paint, kind: 'cloth' }),
    skin: new T.MeshStandardMaterial()
  }
  const named: GroundActor = {
    ...look,
    label: 'commuter',
    pose: 'walk',
    path: [
      [0, 0, 0],
      [3, 0, 0]
    ]
  }
  const companion: GroundActor = { ...look, label: 'companion', pose: 'sit' }
  assert.equal(Object.hasOwn(kit, 'crowd'), false)
  const alone = kit.character.crowd([named])
  const many = kit.character.crowd([{ ...look, pose: 'sit' }, named, companion])
  const reordered = kit.character.crowd([companion, { ...named, outfit: new T.MeshStandardMaterial() }])
  assert.throws(() => kit.character.crowd([named, { ...named, pose: 'sit' }]), /E_CHARACTER_CROWD_ID.*commuter/)
  function walking(g: ReturnType<typeof kit.character.crowd>, index: number, time: number) {
    g.setTime(time)
    const root = g.root.children[index]!
    root.updateMatrixWorld(true)
    const knee = root.getObjectByName('kneeL')!
    return { position: root.position.toArray(), kneeMatrix: knee.matrixWorld.toArray() }
  }
  const first = walking(alone, 0, 0.25)
  assert.deepEqual(walking(many, 1, 0.25), first)
  assert.deepEqual(walking(reordered, 1, 0.25), first)
  assert.notDeepEqual(walking(many, 1, 0.75).kneeMatrix, first.kneeMatrix)
  assert.deepEqual(walking(many, 1, 0.25), first)
})

test('a mounted pathless actor advances its local action without resetting external root placement', () => {
  const { root, setTime } = kit.character.crowd([
    {
      position: [0, 0, 0],
      pose: 'stand',
      height: 1.8,
      facing: 0.5,
      seed: 73,
      outfit: kit.surface({ ...paint, kind: 'cloth' }),
      skin: new T.MeshStandardMaterial()
    }
  ])
  const actor = root.children[0]!
  const chest = actor.getObjectByName('chest')!
  const initialChest = chest.quaternion.toArray()
  actor.position.set(2, 1, 4)
  actor.rotation.set(0.1, -0.2, 0.3)
  const placement = actor.quaternion.toArray()
  setTime(1.25)
  assert.deepEqual(actor.position.toArray(), [2, 1, 4])
  assert.deepEqual(actor.quaternion.toArray(), placement)
  assert.notDeepEqual(chest.quaternion.toArray(), initialChest)
  setTime(0)
  assert.deepEqual(chest.quaternion.toArray(), initialChest)
})

test('crowd can mount and seek finite positions even when a path derivative overflows', () => {
  const { root, setTime } = kit.character.crowd([
    {
      position: [0, 0, 0],
      pose: 'walk',
      height: 1.8,
      speed: Number.MAX_VALUE,
      path: [
        [0, 0, 0],
        [0, 0, 0.01],
        [0, 0, 2]
      ],
      seed: 73,
      outfit: kit.surface({ ...paint, kind: 'cloth' }),
      skin: new T.MeshStandardMaterial()
    }
  ])
  const actor = root.children[0]!
  assert.deepEqual(actor.position.toArray(), [0, 0, 0])
  setTime(1)
  assert.ok(Math.abs(actor.position.z - 2) < 1e-14)
  setTime(0)
  assert.deepEqual(actor.position.toArray(), [0, 0, 0])
})

test('the rising actor follows a continuous tangent through the reverse heading branch', () => {
  const color = new T.MeshBasicMaterial()
  const intent: GroundActor = {
    seed: 8,
    height: 1.72,
    label: 'actor',
    pose: 'sit',
    position: [0, 0, 0],
    facing: 0,
    speed: 1,
    path: [
      [0, 0, 0],
      [1, 0, -2],
      [0, 0, -4]
    ],
    riseAndWalk: { rise: [0.4, 0.8], walkIn: [1, 5] },
    skin: color,
    outfit: color,
    hair: color,
    trim: color
  }
  const withRise = kit.character.crowd([intent])
  const ordinary = kit.character.crowd([{ ...intent, pose: 'walk', riseAndWalk: undefined }])
  const mid = 1 + new T.CatmullRomCurve3(intent.path!.map((point) => new T.Vector3(...point))).getLength() / 2
  const dt = 1e-5
  function read(mount: typeof withRise, t: number) {
    mount.setTime(t)
    const actor = mount.root.getObjectByName('actor')!
    return {
      root: actor.getWorldPosition(new T.Vector3()),
      foot: actor.getObjectByName('footL')!.getWorldPosition(new T.Vector3()),
      heading: actor.getWorldQuaternion(new T.Quaternion())
    }
  }
  const before = read(withRise, mid - dt)
  const after = read(withRise, mid + dt)
  const plainA = read(ordinary, mid - dt - 1)
  const plainB = read(ordinary, mid + dt - 1)
  assert.deepEqual(before.root.toArray(), plainA.root.toArray())
  assert.deepEqual(after.root.toArray(), plainB.root.toArray())
  assert.ok(before.foot.distanceTo(after.foot) < 1e-4)
  assert.ok(before.heading.angleTo(after.heading) < 1e-4)
  assert.ok(plainA.heading.angleTo(plainB.heading) < 1e-4)
  assert.deepEqual(read(withRise, mid - dt), before)
  assert.deepEqual(read(kit.character.crowd([intent]), mid + dt), after)
  const end = read(withRise, 5)
  const plainEnd = read(ordinary, 4)
  assert.deepEqual(end.root.toArray(), plainEnd.root.toArray())
  assert.ok(end.heading.angleTo(plainEnd.heading) < 0.001)
  assert.throws(
    () =>
      kit.character.crowd([
        {
          ...intent,
          path: [
            [0, 0, 0],
            [0, 2, 0]
          ]
        }
      ]),
    /E_CHARACTER_RISE_WALK_HEADING/
  )
  assert.throws(
    () =>
      kit.character.crowd([
        {
          ...intent,
          path: [
            [0, 0, 0],
            [0, 0, 2],
            [0, 0, 0]
          ]
        }
      ]),
    /E_CHARACTER_RISE_WALK_HEADING/
  )
})

test('mounted ground observation reads the adopted rig without guessing parent or effector rates', () => {
  const color = new T.MeshBasicMaterial()
  const look = { seed: 8, height: 1.72, facing: 0, speed: 1, skin: color, hair: color, outfit: color, trim: color }
  const mount = kit.character.crowd([
    {
      ...look,
      label: 'walker',
      position: [0, 0, 0],
      pose: 'walk',
      path: [
        [0, 0, 0],
        [2, 0, 0]
      ]
    },
    { ...look, label: 'seated', position: [0, 0, 0], pose: 'sit' }
  ])
  const scene = new T.Scene()
  const parent = new T.Group()
  parent.add(mount.root)
  scene.add(parent)
  parent.position.set(5, 0, 1)
  parent.rotation.y = 0.4
  const time = 0.613
  mount.setTime(time)
  const actor = mount.root.getObjectByName('walker')!
  actor.updateMatrix()
  const rootBefore = actor.matrix.clone()
  const read = mount.adoptedCharacter('walker', time)
  assert.equal(read.phase, 'walking')
  assert.ok(Math.abs(read.root.sourceVelocity![0] - 1) < 0.05)
  assert.deepEqual(read.root.position, actor.getWorldPosition(new T.Vector3()).toArray())
  assert.deepEqual(read.root.matrixWorld, actor.matrixWorld.elements)
  assert.ok(actor.matrix.equals(rootBefore) || actor.matrix.elements[12] === time, 'reading never advances the actor')
  const foot = actor.getObjectByName('footL')!
  const shoe = foot.children[0]!
  const toe = new T.Vector3(0, shoe.position.y - shoe.scale.y, shoe.position.z + shoe.scale.z * 0.5)
  assert.deepEqual(
    read.endpoints.find(({ pointId }: { pointId: string }) => pointId === 'toeL')!.worldPoint,
    foot.localToWorld(toe).toArray()
  )
  assert.ok(read.endpoints.every(({ worldVelocity }: { worldVelocity: unknown }) => worldVelocity === null))
  const seated = mount.root.getObjectByName('seated')!
  seated.position.x = 8
  const still = mount.adoptedCharacter('seated', time)
  assert.equal(still.phase, 'seated')
  assert.equal(still.root.sourceVelocity, null)
  assert.deepEqual(still.root.position, seated.getWorldPosition(new T.Vector3()).toArray())
  assert.throws(() => mount.adoptedCharacter('walker', time + 0.001), /E_CHARACTER_SAMPLE_TIME/)
  actor.position.x += 2
  assert.throws(() => mount.adoptedCharacter('walker', time), /E_CHARACTER_SAMPLE_STALE/)
  mount.setTime(time)
  assert.deepEqual(mount.adoptedCharacter('walker', time), read)
  foot.rotation.z += 0.2
  assert.throws(() => mount.adoptedCharacter('walker', time), /E_CHARACTER_SAMPLE_STALE: walker \/ footL/)
  mount.setTime(time)
  assert.deepEqual(mount.adoptedCharacter('walker', time), read)
  mount.setTime(0)
  assert.equal(mount.adoptedCharacter('walker', 0).root.sourceVelocity, null)
})

test('seated and standing holds publish the adopted hand velocities from the same pose curves', () => {
  const color = new T.MeshBasicMaterial()
  const scene = new T.Scene()
  const kit = vendor.bind({ 'color.accent': '#ff0000' }, { readScene: () => scene })
  for (const seed of [0, 1, 2, 3, 4, 8]) {
    const group = kit.character.crowd([
      {
        seed,
        height: 1.72,
        label: 'subject',
        pose: 'sit',
        position: [0, 0, 0],
        facing: 0.3,
        speed: 1,
        path: [
          [0, 0, 0],
          [0, 0, 2]
        ],
        riseAndWalk: { rise: [0.5, 1], walkIn: [1.5, 2] },
        skin: color,
        hair: color,
        outfit: color,
        trim: color
      }
    ])
    const parent = new T.Group()
    parent.position.set(3, 1, 2)
    parent.rotation.y = 0.37
    parent.scale.setScalar(1.7)
    scene.add(parent)
    parent.add(group.root)
    const sample = (t: number) => {
      group.setTime(t)
      return group.adoptedCharacter('subject', t)
    }
    for (const time of [0.25, 1.25]) {
      const h = 1e-5
      const next = sample(time + h)
      const prev = sample(time - h)
      const mid = sample(time)
      let positive = 0
      for (const [i, { worldVelocity }] of mid.endpoints.entries()) {
        assert.ok(worldVelocity)
        const a = new T.Vector3(...prev.endpoints[i].worldPoint)
        const b = new T.Vector3(...next.endpoints[i].worldPoint)
        assert.ok(
          b
            .sub(a)
            .multiplyScalar(0.5 / h)
            .distanceTo(new T.Vector3(...worldVelocity)) < 1e-8
        )
        if (Math.hypot(...worldVelocity) > 1e-4) positive++
      }
      assert.equal(positive, 2)
      assert.deepEqual(sample(time), mid)
    }
    for (const time of [0.5, 0.75, 1, 1.5, 1.75, 2, 2.3])
      assert.ok(sample(time).endpoints.every((e: { worldVelocity: unknown }) => e.worldVelocity === null))
    sample(1.25)
    parent.position.x += 1
    assert.ok(sample(1.25).endpoints.every((e: { worldVelocity: unknown }) => e.worldVelocity === null))
    scene.remove(parent)
  }
})

test('a straight native walker publishes true transported toe and palm rates away from contact boundaries', () => {
  const scene = new T.Scene()
  const kit = vendor.bind({ 'color.accent': '#ff0000' }, { readScene: () => scene })
  const color = new T.MeshBasicMaterial()
  const seed = 7
  const actor = {
    seed,
    height: 1.8,
    speed: 1.25,
    label: 'walker-rate',
    pose: 'walk',
    position: [0, 0, 0],
    path: [
      [0, 0, 0],
      [1, 0.15, 3]
    ],
    skin: color,
    hair: color,
    outfit: color,
    trim: color
  }
  const ground = kit.character.crowd([actor])
  const holder = new T.Group()
  holder.position.set(4, 2, 1)
  holder.rotation.y = 0.6
  holder.scale.setScalar(1.4)
  holder.add(ground.root)
  scene.add(holder)
  const observe = (time: number) => {
    ground.setTime(time)
    return ground.adoptedCharacter('walker-rate', time)
  }
  for (const time of [0.325, 0.625, 0.951, 1.4]) {
    const h = 1e-6
    const a = observe(time - h),
      b = observe(time + h),
      mid = observe(time)
    for (const [i, endpoint] of mid.endpoints.entries()) {
      assert.ok(endpoint.worldVelocity)
      const left = new T.Vector3(...a.endpoints[i].worldPoint)
      const right = new T.Vector3(...b.endpoints[i].worldPoint)
      const measured = right.sub(left).multiplyScalar(0.5 / h)
      assert.ok(
        measured.distanceTo(new T.Vector3(...endpoint.worldVelocity)) < 2e-7,
        JSON.stringify({ time, id: endpoint.pointId, measured: measured.toArray(), actual: endpoint.worldVelocity })
      )
    }
    assert.deepEqual(observe(time), mid)
  }
  const worldActor = ground.root.getObjectByName('walker-rate')!
  const phaseCycles = rngStream(seed, 'walker-rate.gait.phase').next()
  const stride = Math.min(1.12, 0.52 + 0.44 * actor.speed)
  const boundary = ((Math.ceil(phaseCycles * 2) / 2 - phaseCycles) * stride * worldActor.scale.y) / actor.speed
  const cusp = observe(boundary)
  assert.ok(
    cusp.endpoints
      .filter((e: { pointId: string }) => e.pointId.startsWith('toe'))
      .every((e: { worldVelocity: unknown }) => e.worldVelocity === null)
  )
  assert.ok(
    cusp.endpoints
      .filter((e: { pointId: string }) => e.pointId.startsWith('palm'))
      .every((e: { worldVelocity: unknown }) => e.worldVelocity !== null)
  )
  holder.position.x += 1
  assert.ok(observe(0.625).endpoints.every((e: { worldVelocity: unknown }) => e.worldVelocity === null))
})
