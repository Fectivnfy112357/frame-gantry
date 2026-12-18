import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import type { Vec3 } from '@framegantry/schema'
import { railParts, stairParts } from '../../../packages/engine/scene3d/src/architecture/parts.ts'
import { createStaging } from '../../../packages/engine/scene3d/src/staging.ts'
import { structureGrid } from '../../../packages/engine/scene3d/src/architecture/structure.ts'

test('三种剖面用同一柱网，非均匀布置的梁端与支点在镜像旋转后仍重合', () => {
  const profiles = [
    [
      [-4, 3],
      [0, 6],
      [4, 3]
    ],
    [
      [-4, 5],
      [0, 5],
      [4, 5]
    ],
    [
      [-4, 2],
      [-2, 5],
      [2, 5],
      [4, 2]
    ]
  ] as const
  const parent = new T.Matrix4().makeRotationY(Math.PI / 2).scale(new T.Vector3(-2, 1.5, 0.5))
  const world = (p: Vec3) => new T.Vector3(...p).applyMatrix4(parent)
  for (const profile of profiles) {
    const grid = structureGrid({ id: 'building', start: 1, depth: 18, bays: 3, supports: [-4, 4], profile })
    assert.deepEqual(
      grid.frames.map((f) => f.z),
      [1, 7, 13, 19]
    )
    for (const { chords, anchors } of grid.frames) {
      assert.equal(chords.length, profile.length - 1)
      assert.equal(anchors.length, 2)
      assert.ok(world(chords[0]!.from).distanceTo(world(anchors[0]!.localPosition)) < 1e-12)
      assert.ok(world(chords.at(-1)!.to).distanceTo(world(anchors[1]!.localPosition)) < 1e-12)
    }
  }
})

test('改变楼层后，用同一踏步与扶手算出的结构生成绘制网格，高差和部件轴仍正确', () => {
  const stage = createStaging(T, (items) => {
    const root = new T.Group()
    root.add(...items)
    return root
  })
  const material = new T.MeshBasicMaterial()
  for (const elevation of [2, 3.5]) {
    const a: Vec3 = [-1, elevation, 3],
      b: Vec3 = [5, 0, 3]
    const count = 8
    const parts = stairParts(a, b, 2, count)
    const frame = stage.structure()
    frame.stairs(a, b, 2, count, material)
    const actual = frame.build().children
    assert.equal(actual.length, count)
    const risers = actual.map((m: any) => m.position.y + m.scale.y / 2)
    assert.ok(risers.slice(1).every((n: number, k: number) => Math.abs(risers[k]! - n - elevation / count) < 1e-10))
    assert.ok(actual.every((m: any, i: number) => m.position.distanceTo(new T.Vector3(...parts[i]!.position)) < 1e-10))
    const guide = railParts([a, b], 0.95, 0.75, 0.03)
    const guard = stage.structure()
    assert.deepEqual(guard.rail([a, b], 0.95, 0.75, 0.03, material), guide.top)
    assert.equal(guard.build().children.length, guide.parts.length)
    assert.equal(guide.top[0]![1], elevation + 0.95)
  }
  assert.throws(() => stairParts([1, 0, 2], [1, 0, 2], 2, 8), { pointer: '/stairs' })
  assert.throws(
    () =>
      railParts(
        [
          [0, 0, 0],
          [1, 0, 0]
        ],
        0,
        1,
        0.1
      ),
    { pointer: '/height' }
  )
})

test('柱网同源产生跨度、楼层和斜撑，屋架改高后附属节点跟随', () => {
  const spec = {
    id: 'grid',
    start: 0,
    depth: 12,
    bays: 3,
    supports: [-3, 3],
    base: 0,
    crossBrace: true,
    levels: [2]
  } as const
  const short = structureGrid({
    ...spec,
    profile: [
      [-3, 3],
      [0, 4],
      [3, 3]
    ]
  })
  const tall = structureGrid({
    ...spec,
    profile: [
      [-3, 5],
      [0, 6],
      [3, 5]
    ]
  })
  assert.deepEqual([...new Set(short.members.map((m) => m.kind))].sort(), ['brace', 'level', 'post', 'section', 'span'])
  assert.equal(tall.members.filter((m) => m.kind === 'post').length, 8)
  for (const member of tall.members.filter((m) => m.kind === 'post')) {
    assert.ok(tall.frames.flatMap((x) => x.anchors).some((a) => a.localPosition === member.to))
    assert.equal(member.from[1], 0)
    assert.equal(member.to[1], 5)
  }
  assert.deepEqual(
    tall.members.filter((m) => m.kind === 'level'),
    short.members.filter((m) => m.kind === 'level')
  )
  assert.ok(tall.members.filter((m) => m.kind === 'brace').every((m) => m.from[1] === 0 && m.to[1] === 5))
  assert.throws(
    () =>
      structureGrid({
        ...spec,
        levels: [3],
        profile: [
          [-3, 3],
          [3, 3]
        ]
      }),
    { pointer: '/levels' }
  )
})
