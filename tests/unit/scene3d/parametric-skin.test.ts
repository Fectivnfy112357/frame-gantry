import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

function mount() {
  const scene = new T.Scene(),
    resources = new Set<{ dispose(): void }>()
  const { geom } = install({ THREE: T }).bind(
    {},
    {
      instancePath: 'canopy',
      readScene: () => scene,
      retainResource(resource: any) {
        resources.add(resource)
        resource.addEventListener('dispose', () => resources.delete(resource))
      },
      recordRay(row: { complete: boolean; surfaces?: unknown }) {
        assert.equal(row.complete, true)
        assert.equal(row.surfaces, undefined)
      }
    }
  )
  function query(mesh: any) {
    return geom.deformation([{ mesh, surfaceId: 'fabric' }], { record: 'cloth', units: 'm', archive: false })
  }
  return { scene, geom, query, resources }
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)
const plane = (u: number, v: number, patch: number) => [u + patch * 2, v, 0] as const
const ray = (x: number, y: number) => ({
  origin: [x, y, 4] as [number, number, number],
  direction: [0, 0, -1] as [number, number, number],
  maxDistance: 10
})
const material = () => new T.MeshStandardMaterial({ side: T.DoubleSide })
const identity = [0, 0, 0, 1] as const
const joint = { id: 'base', position: [0, 0, 0] as const }
const chain = [joint, { id: 'tip', parent: 'base', position: [1, 0, 0] as const }]

test('两片独立带状曲面各自覆盖单位面积，翻面改变法线，间隙不会被连面', () => {
  const { scene, geom, query } = mount()
  for (const flip of [true, false]) {
    const { geometry } = geom.parametric({ segments: [10, 1], patches: 2, position: plane, flip })
    assert.equal(geometry.index.count, 120)
    assert.equal(geometry.attributes.normal.getZ(0), flip ? -1 : 1)
    const mesh = new T.Mesh(geometry, material())
    scene.add(mesh)
    const surface = query(mesh).at({ sourceSeconds: 0 })
    near(
      surface.triangles().reduce((s: number, t: { area: number }) => s + t.area, 0),
      2
    )
    assert.equal(surface.ray(ray(1.4, 0.4)).length, 0)
    assert.ok(surface.ray(ray(2.45, 0.3)).length)
  }
  const { geometry } = geom.parametric({ segments: [256, 256], position: plane })
  assert.ok(geometry.index.array instanceof Uint32Array)
  assert.equal(geometry.index.getX(geometry.index.count - 2), 257 * 257 - 1)
})

test('圆锥末圈收束为极点，保留 UV 两端，接缝和极点均有共享法线，全部面可供查询', () => {
  const { geom, scene, query } = mount()
  const { geometry } = geom.parametric({
    segments: [12, 3],
    wrapU: true,
    position: (u: number, v: number) =>
      [(1 - v) * Math.cos(2 * Math.PI * u), v, (1 - v) * Math.sin(2 * Math.PI * u)] as const
  })
  const { uv, position, normal } = geometry.attributes
  assert.equal(uv.getX(0), 0)
  assert.equal(uv.getX(12), 1)
  const at = (attr: any, i: number) => new T.Vector3().fromBufferAttribute(attr, i)
  for (let j = 0; j <= 3; j++) {
    assert.deepEqual(at(position, j * 13), at(position, j * 13 + 12))
    assert.deepEqual(at(normal, j * 13), at(normal, j * 13 + 12))
  }
  for (let i = 39; i < 52; i++) near(at(normal, i).y, -1)
  const mesh = new T.Mesh(geometry, material())
  scene.add(mesh)
  const triangles = query(mesh).at({ sourceSeconds: 0 }).triangles()
  assert.equal(triangles.length, 12 * 5)
  assert.ok(triangles.every((f: { area: number }) => f.area > 0))
})

test('非法曲面与退化三角形不创建资源，保留回调原始错误', () => {
  const { geom, resources } = mount()
  for (const bad of [
    { patches: 0 },
    { segments: [1.5, 2] },
    { segments: [1, 0] },
    { segments: [2 ** 32, 2] },
    { wrapU: true },
    { wrapV: 1 },
    { position: () => [0, 0, NaN] },
    { position: () => [0, 0, 1e80] },
    { position: () => [0, 0, 0] },
    { position: planeLine }
  ])
    assert.throws(() => geom.parametric({ segments: [2, 2], position: plane, ...bad }), /E_PARAMETRIC/)
  function planeLine(u: number, v: number) {
    return [u + v, 0, 0]
  }
  const failure = Error('bad sample')
  assert.throws(
    () =>
      geom.parametric({
        segments: [3, 3],
        position: () => {
          throw failure
        }
      }),
    (err) => err === failure
  )
  assert.equal(resources.size, 0)
})

test('弯管端点随绝对局部旋转移动，中间点按投影赋权，父级平移不改变局部绑定', () => {
  const { geom, scene } = mount()
  const parent = new T.Group()
  parent.position.set(5, 2, 0)
  scene.add(parent)
  const { geometry } = geom.parametric({
    segments: [2, 12],
    wrapV: true,
    position: (u: number, v: number) => [u, 0.1 * Math.cos(v * Math.PI * 2), 0.1 * Math.sin(v * Math.PI * 2)] as const
  })
  const { mesh, setPose } = geom.skin({ geometry, material: material(), joints: chain, parent })
  assert.ok(mesh.isSkinnedMesh)
  assert.equal(geometry.attributes.skinWeight, undefined)
  assert.notEqual(mesh.geometry, geometry)
  const w = mesh.geometry.attributes.skinWeight
  near(w.getX(1), 0.5)
  near(w.getY(1), 0.5)
  const vertex = (id: number) => mesh.getVertexPosition(id, new T.Vector3())
  const bend = [identity, [0, 0, 1, 1]] as const
  setPose(bend)
  near(vertex(2).x, 0.9)
  near(vertex(2).y, 0)
  near(vertex(1).x, 0.7)
  near(vertex(1).y, -0.2)
  const p = vertex(1)
  assert.ok(mesh.boundingBox.containsPoint(p))
  assert.ok(mesh.boundingSphere.containsPoint(p))
  assert.throws(
    () =>
      setPose([
        [0, 0, 1, 1],
        [0, 0, 0, 0]
      ]),
    /E_SKIN/
  )
  assert.deepEqual(vertex(1), p)
  setPose([identity, identity])
  near(vertex(1).x, 0.5)
  parent.position.x = 8
  setPose(bend)
  near(vertex(1).x, p.x)
  near(vertex(1).applyMatrix4(mesh.matrixWorld).x, 8 + p.x)
})

test('铰接牌显式赋权后，查询命中和附着位置与已绘姿态一致，释放不会销毁调用方几何和材质', () => {
  const { geom, query, resources } = mount()
  const geometry = new T.PlaneGeometry(2, 2),
    stock = material()
  let releases = 0
  for (const r of [geometry, stock]) r.addEventListener('dispose', () => releases++)
  const { mesh, setPose, dispose } = geom.skin({
    geometry,
    material: stock,
    joints: chain,
    weights: () => [['tip', 3]]
  })
  assert.equal(mesh.geometry.attributes.skinWeight.getX(0), 1)
  const panel = query(mesh)
  const anchor = panel.at({ sourceSeconds: 0 }).ray(ray(0.25, 0.2))[0]!
  setPose([identity, [0, Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6)]])
  const pose = panel.at({ sourceSeconds: 1 })
  const attached = pose.attach(anchor)
  near(attached.worldPoint[0], 0.625)
  near(attached.worldPoint[2], (0.75 * Math.sqrt(3)) / 2)
  const hit = pose.ray(ray(0.625, 0.2))[0]!
  near(hit.worldPoint[2], attached.worldPoint[2])
  near(hit.worldNormal[0], Math.sqrt(3) / 2)
  mesh.skeleton.computeBoneTexture()
  dispose()
  dispose()
  assert.equal(releases, 0)
  assert.equal(mesh.parent, null)
  assert.equal(mesh.skeleton.boneTexture, null)
  assert.equal(resources.size, 0)
  assert.throws(() => setPose([identity, identity]), /E_SKIN/)
  assert.throws(() => pose.ray(ray(0.25, 0.2)), /expired/)
})

test('分叉骨架等距时按输入次序选择，显式四个影响归一化后独立于自动赋权', () => {
  const { geom, resources } = mount()
  const joints = [
    ...chain,
    { id: 'up', parent: 'base', position: [0, 1, 0] as const },
    { id: 'fork', parent: 'tip', position: [1, 1, 0] as const }
  ]
  const { geometry } = geom.parametric({
    segments: [1, 1],
    position: (u: number, v: number) => [0.25 + u * 0.5, 0.25 + v * 0.5, 0] as const
  })
  const input = { joints, geometry, material: material() }
  const auto = geom.skin(input)
  assert.deepEqual([...auto.mesh.geometry.attributes.skinIndex.array.slice(0, 4)], [0, 1, 0, 0])
  assert.deepEqual([...auto.mesh.geometry.attributes.skinWeight.array.slice(0, 4)], [0.75, 0.25, 0, 0])
  const custom = geom.skin({
    ...input,
    weights: () => [
      ['tip', 2],
      ['fork', 4],
      ['up', 1],
      ['base', 1]
    ]
  })
  const attrs = custom.mesh.geometry.attributes
  assert.deepEqual([...attrs.skinIndex.array.slice(0, 4)], [1, 3, 2, 0])
  assert.deepEqual([...attrs.skinWeight.array.slice(0, 4)], [0.25, 0.5, 0.125, 0.125])
  for (const r of resources) r.dispose()
  assert.equal(custom.mesh.parent, null)
  assert.throws(() => auto.setPose(joints.map(() => identity)), /E_SKIN/)
})

test('拒绝非法骨链、权重和跨挂载父级，脱离场景后禁止继续更新', () => {
  const { geom, scene, resources } = mount()
  const input = { geometry: new T.PlaneGeometry(), material: material(), joints: chain }
  for (const bad of [
    { parent: new T.Group() },
    { joints: [] },
    { joints: [joint, joint] },
    { joints: [joint, { id: 'p', parent: 'base', position: [0, 0, 0] }] },
    { joints: [joint, { id: 'p', parent: 'missing', position: [1, 0, 0] }] },
    { weights: () => [] },
    { weights: () => [['base', 0]] },
    {
      weights: () => [
        ['base', 1],
        ['base', 1]
      ]
    },
    { weights: () => [['x', 1]] },
    { weights: () => [['tip', -1]] }
  ])
    assert.throws(() => geom.skin({ ...input, ...bad }), /E_SKIN/)
  assert.equal(scene.children.length, 0)
  assert.equal(resources.size, 0)
  const { mesh, setPose } = geom.skin({ ...input, joints: [joint] })
  setPose([identity])
  scene.remove(mesh)
  assert.throws(() => setPose([identity]), /E_SKIN/)
  for (const r of resources) r.dispose()
  assert.equal(resources.size, 0)
})
