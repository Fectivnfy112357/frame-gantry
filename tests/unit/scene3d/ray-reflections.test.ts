import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import * as bvh from 'three-mesh-bvh'
import {
  graphPlan,
  type GraphSpec,
  type RayReflections
} from '../../../packages/engine/scene3d/src/render/graph-plan.ts'
import { reflectionGeometry, rayReflections } from '../../../packages/engine/scene3d/src/render/ray-reflections.ts'

function layout() {
  const scene = new T.Scene()
  const box = new T.BoxGeometry(1, 1, 1)
  const light = new T.MeshStandardMaterial({ emissive: 0xffffff, emissiveMap: new T.Texture(), emissiveIntensity: 2 })
  const blocks = new T.InstancedMesh(box, light, 2)
  blocks.setMatrixAt(0, new T.Matrix4().makeTranslation(-3, 1, 0))
  blocks.setMatrixAt(1, new T.Matrix4().makeTranslation(3, 1, 0))
  const parent = new T.Group()
  parent.position.z = -7
  parent.add(blocks)
  const mirror = new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardMaterial())
  scene.add(parent, mirror)
  const rays = {
    staticMeshes: [blocks],
    receivers: [{ mesh: mirror, strength: 0.4 }],
    maxDistance: 50,
    maxTriangles: 24
  }
  const plan = (opts: Partial<RayReflections> = {}) => {
    const graph: GraphSpec = {
      width: 100,
      height: 50,
      output: 'city',
      maxBytes: 60000,
      passes: [{ id: 'city', kind: 'scene', scene, rayReflections: { ...rays, ...opts } }]
    }
    return graphPlan(graph)
  }
  return { scene, mirror, blocks, plan, rays }
}

test('镜面射线保留屏幕外静态实例的世界位置与发光面，不改源索引', () => {
  const { blocks, rays } = layout()
  const initial = blocks.geometry.index!.array.slice()
  const { geometry, uvs, surface, maps } = reflectionGeometry(T, rays)
  const tree = new bvh.MeshBVH(geometry)
  for (const x of [-3, 3]) {
    const hit = tree.raycastFirst(new T.Ray(new T.Vector3(x, 1, 0), new T.Vector3(0, 0, -1)))
    assert.equal(hit?.distance, 6.5)
  }
  assert.equal(tree.raycastFirst(new T.Ray(new T.Vector3(0, 1, 0), new T.Vector3(0, 0, -1))), null)
  assert.equal(uvs.length, blocks.geometry.attributes.position.count * 2 * 4)
  assert.equal(maps[0], blocks.material.emissiveMap)
  assert.deepEqual([...surface.slice(3, 7)], [0, 2, 2, 2])
  assert.deepEqual(blocks.geometry.index!.array, initial)
  assert.throws(() => reflectionGeometry(T, { ...rays, maxTriangles: 23 }), /triangle budget/)
  blocks.geometry.setDrawRange(0, 3)
  assert.throws(() => reflectionGeometry(T, rays), /complete static/)
})

test('反射与光栅共享深度目标，编译后不受数组改写影响，拒绝空场景与失效强度', () => {
  const { plan, mirror, rays } = layout()
  const { bytes, order } = plan()
  assert.equal(bytes, 60000)
  for (const opts of [
    { maxDistance: 0 },
    { maxDistance: '20' as unknown as number },
    { receivers: [{ mesh: mirror, strength: Number.MIN_VALUE }] },
    { receivers: [{ mesh: mirror, strength: 1, normalScale: null as unknown as number }] },
    { maxTriangles: 1.5 },
    { staticMeshes: [] },
    { receivers: [] },
    { receivers: [...rays.receivers, ...rays.receivers] },
    { receivers: [{ mesh: mirror, strength: NaN }] },
    { receivers: [{ mesh: mirror, strength: 1.2 }] },
    { receivers: [{ mesh: mirror, strength: 1, normalScale: -1 }] }
  ])
    assert.throws(() => plan(opts), /E_RENDER_GRAPH/)
  rays.staticMeshes.length = 0
  rays.receivers[0]!.strength = 0
  const pass = order[0]!.pass
  assert.ok(pass.kind === 'scene' && pass.rayReflections?.staticMeshes.length === 1)
  assert.equal(pass.rayReflections.receivers[0]!.strength, 0.4)
})

test('接收面跟随世界变换，要求透视视图和写深度，释放时保留借入的几何与贴图', () => {
  const { scene, mirror, rays, blocks } = layout()
  const api = { ...T, ...bvh }
  assert.throws(() => rayReflections(T, scene, rays), /rayReflections/)
  let disposed = false
  for (const obj of [mirror.geometry, blocks.geometry, blocks.material.emissiveMap!])
    obj.addEventListener('dispose', () => {
      disposed = true
    })
  const reflection = rayReflections(api, scene, rays)
  const locations: number[] = []
  const renderer = {
    render(layer: InstanceType<typeof T.Scene>) {
      locations.push(layer.children[0]!.matrix.elements[12]!)
    }
  }
  for (const x of [1, 2, 1]) {
    mirror.position.x = x
    scene.updateMatrixWorld()
    reflection.draw(renderer, new T.PerspectiveCamera())
  }
  assert.deepEqual(locations, [1, 2, 1])
  assert.throws(() => reflection.draw(renderer, new T.OrthographicCamera()), /perspective/)
  reflection.dispose()
  assert.ok(!disposed)
  mirror.material.depthWrite = false
  assert.throws(() => rayReflections(api, scene, rays), /depth-writing/)
})
