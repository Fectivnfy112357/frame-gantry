import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { queryArchivedSurface } from '@framegantry/scene3d/internal/archived-ray'
import type { WorldRayRecord } from '@framegantry/scene3d/internal/world-motion'

function setup() {
  const scene = new T.Scene()
  const records: WorldRayRecord[] = []
  const verify: (() => void)[] = []
  const resources: { dispose(): void }[] = []
  const { geom } = install({ THREE: T }).bind(
    {},
    {
      instancePath: 'panel',
      readScene: () => scene,
      retainResource: (r: { dispose(): void }) => resources.push(r),
      recordRay: (r: WorldRayRecord, s?: object, check?: () => void) => {
        assert.ok(s)
        records.push(r)
        verify.push(check!)
      }
    }
  )
  const arm = (mesh: any, placements?: string[]) => {
    scene.add(mesh)
    return geom.deformation([{ surfaceId: 'board', mesh, placements }], { units: 'm', record: 'panel', archive: true })
  }
  return { scene, geom, arm, records, verify, dispose: () => resources.forEach((r) => r.dispose()) }
}

function plate() {
  const g = new T.PlaneGeometry(2, 2, 2, 1)
  const n = g.attributes.position.count
  const indices = [],
    weights = []
  for (let i = 0; i < n; i++) {
    indices.push(i % 3 === 2 ? 1 : 0, 0, 0, 0)
    weights.push(1, 0, 0, 0)
  }
  g.setAttribute('skinIndex', new T.Uint16BufferAttribute(indices, 4))
  g.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4))
  const mesh = new T.SkinnedMesh(g, new T.MeshStandardMaterial())
  const base = new T.Bone(),
    wing = new T.Bone()
  base.add(wing)
  mesh.add(base)
  mesh.bind(new T.Skeleton([base, wing]))
  return { g, mesh, wing }
}
const ray = {
  origin: [0.25, 0, 4] as [number, number, number],
  direction: [0, 0, -1] as [number, number, number],
  maxDistance: 8
}
const near = (v: number, w: number) => assert.ok(Math.abs(v - w) < 1e-6, v + ' vs ' + w)

test('两骨铰板的命中、附着、法线、最近点和归档都取当前骨姿，已读后改权重禁止签发', () => {
  const { arm, verify, records, dispose } = setup()
  const { g, mesh, wing } = plate()
  const board = arm(mesh)
  const flat = board.at({ sourceSeconds: 0 })
  const anchor = flat.ray(ray)[0]!
  const foreign = setup().arm(plate().mesh).at({ sourceSeconds: 0 })
  assert.throws(() => foreign.attach(anchor), /stale anchor/)
  assert.equal(anchor.distance, 4)
  verify[0]!()
  wing.rotation.y = Math.PI / 3
  const folded = board.at({ sourceSeconds: 1 })
  const hit = folded.ray(ray)[0]!
  near(hit.distance, 4 + Math.sqrt(3) / 4)
  near(hit.worldNormal[0], Math.sqrt(3) / 2)
  near(hit.worldNormal[2], 0.5)
  near(folded.attach(anchor).worldPoint[2], -Math.sqrt(3) / 8)
  near(folded.nearest([0.25, 0, 0], 4)!.distance, Math.sqrt(3) / 8)
  assert.throws(() => flat.attach(anchor), /expired/)
  verify[1]!()
  const skinIndex = g.getAttribute('skinIndex')
  skinIndex.setX(2, 0)
  assert.throws(verify[1]!, /unpublished/)
  skinIndex.needsUpdate = true
  assert.throws(verify[1]!, /pose changed/)
  dispose()
  assert.throws(() => folded.ray(ray), /expired/)
  near(queryArchivedSurface(records[1]!.surfaces!, ray)[0]!.distance, 4 + Math.sqrt(3) / 4)
})

test('形态目标越过初始包围盒仍可命中，改变绘制范围撤销旧面身份。纯材质位移拒绝', () => {
  const { arm } = setup()
  const g = new T.PlaneGeometry(2, 2)
  g.morphAttributes.position = [g.attributes.position.clone().applyMatrix4(new T.Matrix4().makeTranslation(3, 0, 0))]
  const mesh = new T.Mesh(g, new T.MeshStandardMaterial())
  const board = arm(mesh)
  const old = board.at({ sourceSeconds: 0 }).support(ray)!
  mesh.morphTargetInfluences![0] = 1
  const frame = board.at({ sourceSeconds: 1 })
  near(frame.attach(old).worldPoint[0], 3.25)
  assert.equal(frame.ray(ray).length, 0)
  assert.equal(frame.ray({ ...ray, origin: [3.25, 0, 4] })[0]!.distance, 4)
  g.setDrawRange(old.faceId * 3, 3)
  assert.throws(() => board.at({ sourceSeconds: 2 }).attach(old), /stale anchor/)
  mesh.material.displacementMap = new T.Texture()
  assert.throws(() => board.at({ sourceSeconds: 3 }), /unsupported material/)
})

test('实例稳定名与槽位分离。参考面积上的散布随实例移动，排序不改随机样本，归一化密度和排除区生效', () => {
  const { arm, geom } = setup()
  const mesh = new T.InstancedMesh(new T.PlaneGeometry(2, 2), new T.MeshStandardMaterial(), 2)
  const ids = ['left', 'right']
  const place = () => {
    ids.forEach((id, i) => mesh.setMatrixAt(i, new T.Matrix4().makeTranslation(id === 'left' ? -3 : 3, 0, 0)))
    mesh.instanceMatrix.needsUpdate = true
  }
  place()
  const target = arm(mesh, ids)
  const surface = target.at({ sourceSeconds: 0 })
  const spec = {
    surface,
    count: 64,
    seed: 34,
    revision: 'a',
    seconds: 0,
    densityField: { unit: '1', sampleAt: ([x]: number[]) => (x! > 0 ? 1 : 0) }
  }
  const area = geom.scatterArea(spec)
  const a = area.at(surface)
  assert.ok(a.length > 0 && a.length < 64)
  assert.ok(
    a.every(
      (r: { anchor: { surfaceId: string }; root: number[] }) => r.anchor.surfaceId === 'board/right' && r.root[0]! > 2
    ),
    JSON.stringify(a.slice(0, 2))
  )
  ids.reverse()
  place()
  const current = target.at({ sourceSeconds: 1 })
  assert.deepEqual(area.at(current), a)
  assert.deepEqual(geom.scatterArea({ ...spec, surface: current }).at(current), a)
  const blocked = geom.scatterArea({
    ...spec,
    surface: current,
    exclude: [{ id: 'wall', min: [2, -2, -1], max: [4, 2, 1] }]
  })
  assert.equal(blocked.at(current).length, 0)
  assert.throws(
    () => geom.scatterArea({ ...spec, surface: current, densityField: { unit: 'm/s', sampleAt: () => 1 } }),
    /scalar density/
  )
})

test('投影误差按最坏视图选择，乱序往返不依赖上次级别。未登记反射、阴影或精确要求保留源级', () => {
  const { geom } = setup()
  const view = (z: number) => {
    const camera = new T.PerspectiveCamera(60, 1, 0.1, 1000)
    camera.position.z = z
    camera.updateMatrixWorld()
    return { camera, width: 500, height: 500 }
  }
  const level = (z: number, extra = {}) =>
    geom.selectDetail({
      levels: [
        { id: 'fine', maxError: 0 },
        { id: 'coarse', maxError: 0.1 }
      ],
      worldCenter: [0, 0, 0],
      radius: 1,
      maxPixels: 1,
      allViewsKnown: true,
      views: [view(z)],
      ...extra
    })
  assert.deepEqual(
    [4, 100, 3, 100, 100].map((z) => level(z)),
    ['fine', 'coarse', 'fine', 'coarse', 'coarse']
  )
  for (const spec of [{ exact: true }, { allViewsKnown: false }, { views: [view(100), view(3)] }])
    assert.equal(level(100, spec), 'fine')
})
