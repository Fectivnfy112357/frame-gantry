import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import type { Vec3 } from '@framegantry/schema'
import { createStaging } from '../../../packages/engine/scene3d/src/staging.ts'
import { attachWorldAt } from '../../../packages/engine/scene3d/src/geometry/attachments.ts'
import { buildWalkway } from '../../../packages/sdk/api/examples/scenery/components/shots/pool/src/walkway-preset.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

const curve = install({ THREE: T }).bind({}).geom.curve

test('走道不自动选长轴，边栏和坡道按声明布置', () => {
  const stage = createStaging(T, () => new T.Group()).structure()
  const beamed: Vec3[][] = []
  const original = stage.beam
  stage.beam = (a, b, section, material) => {
    beamed.push([a, b])
    return original(a, b, section, material)
  }
  const mat = new T.MeshStandardMaterial()
  const { anchors } = buildWalkway(
    curve,
    stage,
    {
      objectId: 'main-walk',
      center: [0, 2, 0],
      size: [2, 8],
      axis: 'x',
      base: 0,
      rails: [{ id: 'overlook', edge: 'positive', from: -0.5, to: 0.5, height: 1 }],
      chute: { start: [0, 2, 2], end: [-2, 1, -2], width: 0.4 }
    },
    [mat, mat],
    mat
  )
  assert.deepEqual(anchors[0]?.localPosition, [-0.5, 1, 3.68])
  assert.deepEqual(anchors[0]?.localForward, [1, 0, 0])
  assert.ok(beamed.some(([a, b]) => a![2] > 1 && b![2] < -1))
  assert.throws(
    () =>
      buildWalkway(
        curve,
        stage,
        {
          objectId: 'off-deck',
          center: [0, 2, 0],
          size: [2, 8],
          axis: 'x',
          base: 0,
          rails: [{ id: 'overlook', edge: 'positive', from: -3, to: 0.5, height: 1 }]
        },
        [mat, mat],
        mat
      ),
    { pointer: '/rails' }
  )
})

test('栏杆身份不依赖声明顺序，握点与镜像旋转后的实际扶手同一变换', () => {
  const Tstage = createStaging(T, (meshes) => {
    const out = new T.Group()
    out.add(...meshes)
    return out
  })
  const build = Tstage.structure()
  const mat = new T.MeshStandardMaterial()
  const rails = [
    { id: 'west', edge: 'negative' as const, from: 1, to: -1, height: 1.3 },
    { id: 'east', edge: 'positive' as const, from: -1, to: 1, height: 0.8 }
  ]
  const ordered = {
    objectId: 'raised',
    center: [4, 3, 5] as Vec3,
    size: [4, 2] as [number, number],
    axis: 'x' as const,
    base: 1,
    rails
  }
  const { anchors: a, rails: authored } = buildWalkway(curve, build, ordered, [mat, mat], mat)
  const { anchors: b } = buildWalkway(
    curve,
    Tstage.structure(),
    { ...ordered, rails: [...rails].reverse() },
    [mat, mat],
    mat
  )
  assert.deepEqual(a.map((x) => x.pointId).sort(), b.map((x) => x.pointId).sort())
  const west = a.find((x) => x.pointId.endsWith('/west:start'))!
  assert.equal(west.objectId, 'raised')
  assert.deepEqual(west.localForward, [-1, 0, 0])
  const { anchors: other } = buildWalkway(curve, build, { ...ordered, objectId: 'lower' }, [mat, mat], mat)
  assert.ok(a.every((pt) => other.every((q) => pt.pointId !== q.pointId)))
  assert.throws(() => buildWalkway(curve, build, ordered, [mat, mat], mat), { pointer: '/objectId' })
  assert.throws(
    () => buildWalkway(curve, Tstage.structure(), { ...ordered, rails: [rails[0]!, rails[0]!] }, [mat, mat], mat),
    {
      pointer: '/rails/1/id'
    }
  )
  const parent = new T.Matrix4().makeRotationY(Math.PI / 2).scale(new T.Vector3(-2, 1.5, 0.5))
  const localToStructure = new T.Matrix4().makeTranslation(...ordered.center)
  const world = parent.clone().multiply(localToStructure)
  const grip = attachWorldAt(T, west, () => world.elements, 0)
  const painted = build.build().children.find((mesh: any) => {
    mesh.updateMatrix()
    const start = new T.Vector3(0, -0.5, 0).applyMatrix4(mesh.matrix)
    const end = new T.Vector3(0, 0.5, 0).applyMatrix4(mesh.matrix)
    return (
      Math.abs(start.y - 4.3) < 1e-9 &&
      Math.abs(end.y - 4.3) < 1e-9 &&
      Math.abs(start.x - 5) < 1e-9 &&
      Math.abs(end.x - 3) < 1e-9
    )
  })
  assert.ok(painted, '实际扶手网格由同一组连接点生成')
  const start = new T.Vector3(0, -0.5, 0).applyMatrix4(painted.matrix).applyMatrix4(parent)
  assert.ok(start.distanceTo(new T.Vector3(...grip.position)) < 1e-6)
  const moving = authored
    .find((r) => r.id === 'west')!
    .query((seconds) =>
      world.clone().setPosition(new T.Vector3().setFromMatrixPosition(world).add(new T.Vector3(0, 0, seconds * 3)))
    )
  assert.ok(new T.Vector3(...moving.sampleAt(0, 0, 'local').worldPoint).distanceTo(start) < 1e-6)
  const p0 = moving.sampleAt(0.5, 0, 'local'),
    p1 = moving.sampleAt(0.5, 1, 'local')
  assert.ok(
    new T.Vector3(...p1.worldPoint).sub(new T.Vector3(...p0.worldPoint)).distanceTo(new T.Vector3(0, 0, 3)) < 1e-8
  )
})

test('无效的坡道不能先写入结构或消耗同一平台的稳定身份', () => {
  const build = createStaging(T, (meshes) => {
    const group = new T.Group()
    for (const mesh of meshes) group.add(mesh)
    return group
  }).structure()
  const mat = new T.MeshStandardMaterial()
  const spec = {
    objectId: 'same-platform',
    center: [0, 2, 0] as Vec3,
    size: [2, 3] as [number, number],
    axis: 'z' as const,
    base: 0
  }
  assert.throws(
    () =>
      buildWalkway(curve, build, { ...spec, chute: { start: [0, 2, 0], end: [1, 3, 0], width: 0.4 } }, [mat, mat], mat),
    { pointer: '/chute' }
  )
  assert.throws(
    () => buildWalkway(curve, build, { ...spec, stairs: [[[0, 2, 0], [0, 1, 0], 1, 3]] }, [mat, mat], mat),
    { pointer: '/stairs' }
  )
  assert.equal(build.build().children.length, 0)
  assert.doesNotThrow(() => buildWalkway(curve, build, spec, [mat, mat], mat))
  assert.ok(build.build().children.length > 0)
})
