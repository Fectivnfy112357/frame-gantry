import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createScenery } from '../../../packages/engine/scene3d/src/scenery.ts'
import { createPerformers } from '../../../packages/engine/scene3d/src/performers.ts'
import type { Vec3 } from '../../../packages/engine/scene3d/src/model-doc.ts'

const { performers } = createPerformers(T, createScenery(T))
const spec = {
  fps: 30,
  durationFrames: 100,
  level: 0.4,
  surface: 'basin',
  seed: 67,
  skin: new T.MeshStandardMaterial(),
  hair: new T.MeshStandardMaterial(),
  trim: new T.MeshStandardMaterial(),
  outfits: [new T.MeshStandardMaterial(), new T.MeshStandardMaterial()]
}
const dive = { id: 'one', height: 1.74, launch: [-2, 2.2, 1] as Vec3, velocity: [2.2, 2.9, 0.5] as Vec3, takeoff: 9 }
type Group = ReturnType<typeof performers>
function snapshot(group: Group, f: number) {
  group.setFrame(f)
  return (group.root.children as any[]).flatMap((obj) =>
    obj instanceof T.InstancedMesh ? Array.from(obj.instanceMatrix.array) : obj.position.toArray()
  )
}

test('两只手的真实网格末端与入水事件重合，改变跳台和起跳时刻后共同移动', () => {
  const a = performers({ ...spec, dives: [dive] })
  assert.equal(a.impacts.length, 1)
  const e = a.impacts[0]!
  assert.ok(!Number.isInteger(e.frame))
  assert.ok(e.velocity[1] < 0)
  a.setFrame(e.frame)
  const point = new T.Vector3(...e.position)
  assert.ok(a.contacts[0]!.object.position.distanceTo(point) < 1e-6)
  const tips: Array<InstanceType<typeof T.Vector3>> = []
  for (const batch of a.root.children as any[]) {
    if (
      !(batch instanceof T.InstancedMesh) ||
      batch.material !== spec.skin ||
      !batch.geometry.isBufferGeometry ||
      batch.geometry.type !== 'SphereGeometry'
    )
      continue
    for (let i = 0; i < batch.count; i++) {
      const m = new T.Matrix4()
      batch.getMatrixAt(i, m)
      const tip = new T.Vector3(0, -1, 0).applyMatrix4(m)
      if (tip.distanceTo(point) < 0.045) tips.push(tip)
    }
  }
  assert.equal(tips.length, 2)
  assert.ok(tips[0]!.lerp(tips[1]!, 0.5).distanceTo(point) < 1e-5)
  const moved = performers({ ...spec, dives: [{ ...dive, launch: [2, 2.2, 1], takeoff: 13 }] })
  assert.ok(Math.abs(moved.impacts[0]!.frame - e.frame - 4) < 1e-7)
  assert.ok(Math.abs(moved.impacts[0]!.position[0] - e.position[0] - 4) < 1e-7)
  const doubled = performers({ ...spec, fps: 60, durationFrames: 200, dives: [{ ...dive, takeoff: 18 }] })
  assert.ok(Math.abs(doubled.impacts[0]!.frame - e.frame * 2) < 1e-7)
  assert.deepEqual(doubled.impacts[0]!.position, e.position)
})

test('同位两人各自触发一次入水，岸边演员和镜头外事件不触发', () => {
  const group = performers({
    ...spec,
    dives: [dive, { ...dive, id: 'two' }, { ...dive, id: 'later', takeoff: 200 }],
    spectators: [{ from: [-1, 1, 1], to: [2, 1, 1], count: 2, facing: 1, walk: 1 }]
  })
  assert.deepEqual(
    group.entries.map((e) => e.subject),
    ['one', 'two']
  )
  assert.equal(group.contacts.length, 3)
  assert.throws(() => performers({ ...spec, dives: [dive, dive] }), /E_PERFORMER_ID/)
  assert.throws(() => performers({ ...spec, dives: [{ ...dive, launch: [0, -1, 0] }] }), /E_DIVE_LAUNCH/)
})

test('自由泳与蛙泳四肢不同，同一条路线重建位置和尾迹，逆序定位不受上一帧影响', () => {
  const swim = { id: 'moving', from: [0, 0.4, 2] as Vec3, to: [1, 0.4, 4] as Vec3 }
  const first = performers({ ...spec, swimmers: [swim] })
  const second = performers({ ...spec, swimmers: [{ ...swim, stroke: 'breast' }] })
  assert.deepEqual(first.impacts, [])
  assert.deepEqual(first.entries, second.entries)
  assert.ok(first.entries.length > 1)
  for (const entry of first.entries) {
    first.setFrame(entry.frame)
    assert.deepEqual(first.contacts[0]!.object.position.toArray(), entry.position)
  }
  const pose = snapshot(first, 19.5)
  assert.notDeepEqual(snapshot(second, 19.5), pose)
  assert.notDeepEqual(snapshot(first, 86), pose)
  assert.deepEqual(snapshot(first, 19.5), pose)
  assert.throws(() => first.setFrame(NaN), /E_ACTOR_TIME/)
})

test('群体按共享材质与几何实例化，显式种子在逐帧与随机定位间重建同一姿态', () => {
  const row = { from: [-3, 1, 1] as Vec3, to: [6, 1, 1] as Vec3, count: 6, walk: 0.7, facing: 0 }
  const cast = {
    ...spec,
    spectators: [row, { ...row, sit: true, from: [-3, 2, 2] as Vec3, to: [6, 2, 2] as Vec3 }],
    dives: [dive]
  }
  const a = performers(cast)
  const b = performers(cast)
  const ordered = new Map<number, number[]>()
  for (let f = 0; f < 72; f++) ordered.set(f, snapshot(a, f))
  for (const f of [34, 0, 71, 7, 18, 35, 34]) {
    const actual = snapshot(b, f)
    assert.ok(actual.every(Number.isFinite))
    assert.deepEqual(actual, ordered.get(f))
  }
  assert.notDeepEqual(snapshot(performers({ ...cast, seed: 8 }), 7), ordered.get(7))
  const meshes = (a.root.children as any[]).filter((o) => o instanceof T.InstancedMesh)
  assert.ok(meshes.length < 24)
  assert.ok(meshes.reduce((n, o) => n + o.count, 0) > 300)
  assert.throws(() => performers({ ...cast, spectators: [{ ...row, count: -1 }] }), /E_CAST_ROW/)
})
