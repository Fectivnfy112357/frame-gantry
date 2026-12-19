import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE_CORE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg'
import { createModelDoc, ModelDocError } from '../../../packages/engine/scene3d/src/index.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

const THREE = { ...THREE_CORE, RoundedBoxGeometry }
const csg = { Brush, Evaluator, ops: { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION } }
const TOKENS: Record<string, string> = {
  'color.surface': '#1f2937',
  'color.accent': '#38bdf8',
  'color.emissive': '#f97316',
  'material.roughness': '#000000',
  'material.metalness': '#000000'
}
const md = createModelDoc({
  THREE,
  csg,
  resolveToken: (t) => TOKENS[t] ?? null
})

const geometryNodes = [
  { id: 'box', type: 'box', size: [1, 0.5, 2], material: 'body' },
  { id: 'rounded', type: 'box', size: [1, 0.5, 2], radius: 0.05, segments: 2, material: 'body' },
  { id: 'sphere', type: 'sphere', radius: 0.4, material: 'body' },
  { id: 'cylinder', type: 'cylinder', radiusTop: 0.2, radiusBottom: 0.2, height: 0.6, material: 'body' },
  { id: 'cone', type: 'cone', radius: 0.3, height: 0.7, material: 'body' },
  { id: 'torus', type: 'torus', radius: 0.4, tube: 0.08, material: 'body' },
  { id: 'plane', type: 'plane', width: 2, height: 2, material: 'body' },
  { id: 'capsule', type: 'capsule', radius: 0.2, length: 0.5, material: 'body' },
  {
    id: 'lathe',
    type: 'lathe',
    points: [
      [0, 0],
      [0.3, 0],
      [0.2, 0.6],
      [0, 0.6]
    ],
    segments: 12,
    material: 'body'
  },
  {
    id: 'tube',
    type: 'tube',
    points: [
      [0, 0, 0],
      [0.5, 0.3, 0],
      [1, 0, 0]
    ],
    radius: 0.05,
    tubularSegments: 8,
    material: 'body'
  },
  {
    id: 'extrude',
    type: 'extrude',
    shape: [
      [0, 0],
      [0.6, 0],
      [0.6, 0.4],
      [0, 0.4]
    ],
    depth: 0.2,
    material: 'body'
  }
]

const baseDoc = {
  units: 'm',
  materials: {
    body: { base: 'color.surface', roughness: 0.5, metalness: 0.1 },
    accent: { base: 'color.accent', roughness: 0.3, metalness: 0.8 }
  },
  nodes: [
    ...geometryNodes,
    { id: 'rig', type: 'group', children: ['box'] },
    { id: 'wheel', type: 'cylinder', radiusTop: 0.2, radiusBottom: 0.2, height: 0.1, material: 'body' },
    {
      id: 'wheels',
      type: 'instance',
      source: 'wheel',
      transforms: [
        { position: [-0.6, 0, 0.5], rotation: [Math.PI / 2, 0, 0] },
        { position: [0.6, 0, 0.5], rotation: [Math.PI / 2, 0, 0] },
        { position: [-0.6, 0, -0.5], rotation: [Math.PI / 2, 0, 0] },
        { position: [0.6, 0, -0.5], rotation: [Math.PI / 2, 0, 0] }
      ]
    },
    { id: 'cut', type: 'cylinder', radiusTop: 0.1, radiusBottom: 0.1, height: 2, material: 'accent' },
    { id: 'holed', type: 'csg', operation: 'subtract', operands: ['box', 'cut'], material: 'body' }
  ]
}

/** 13 种节点都要能构造成可渲染对象。 */
test('GR-MODELDOC-01 13 种节点全部构造成功', () => {
  const built = md.build(baseDoc)
  const types = new Set(baseDoc.nodes.map((n) => n.type))
  assert.equal(types.size, 13, 'node type coverage: ' + [...types].join(','))
  for (const n of baseDoc.nodes) assert.ok(built.nodeIndex[n.id], 'missing node ' + n.id)
  assert.ok((built.nodeIndex.box as any).isMesh)
  assert.ok((built.nodeIndex.rig as any).isGroup)
  assert.ok((built.nodeIndex.wheels as any).isInstancedMesh)
  assert.equal((built.nodeIndex.wheels as any).count, 4)
  assert.deepEqual(built.degraded, [], JSON.stringify(built.degraded))
})

/** 合法输入走真 CSG，结果是一个网格而不是组合体。 */
test('GR-MODELDOC-02 布尔减算成功：输出网格、无降级', () => {
  const built = md.build(baseDoc)
  const holed = built.nodeIndex.holed as any
  assert.ok(holed.isMesh, 'subtract must produce a Mesh')
  const verts = holed.geometry.attributes.position.count
  assert.ok(verts > 0)
  // 结果必须来自布尔求值，而不是原样退回一个操作数
  const boxVerts = (built.nodeIndex.box as any).geometry.attributes.position.count
  const cutVerts = (built.nodeIndex.cut as any).geometry.attributes.position.count
  assert.notEqual(verts, boxVerts)
  assert.notEqual(verts, cutVerts)
  // 已知边界：布尔库输出是带 T 型接缝的三角汤，闭合性预检对它不成立
  // （嵌套布尔会因此降级，见交付说明的差异清单），这里不把「结果闭合」当判据。
  assert.equal(built.degraded.length, 0)
})

/** 非流形输入不抛错，回退成组合体并标记降级。 */
test('GT-MODELDOC-03 非流形操作数（开放平面）→ 降级组合体，不抛错', () => {
  const doc = {
    units: 'm',
    materials: { body: { base: 'color.surface' } },
    nodes: [
      { id: 'pl', type: 'plane', width: 1, height: 1, material: 'body' },
      { id: 'bx', type: 'box', size: [0.2, 0.2, 0.2], material: 'body' },
      { id: 'bad', type: 'csg', operation: 'subtract', operands: ['pl', 'bx'], material: 'body' }
    ]
  }
  const built = md.build(doc)
  const bad = built.nodeIndex.bad as any
  assert.ok(bad.isGroup, 'fallback must be a combined group, not a mesh')
  assert.equal(bad.children.length, 2)
  assert.equal(built.degraded.length, 1)
  assert.equal(built.degraded[0]!.node, 'bad')
  assert.match(built.degraded[0]!.reason, /non-manifold/)
})

/** 同一文档两次构造，几何摘要必须相等；改一处几何就要变化。 */
test('GR-MODELDOC-04 两次构造哈希一致；改参数则变化', () => {
  const a = md.build(baseDoc)
  const b = md.build(JSON.parse(JSON.stringify(baseDoc)))
  assert.equal(a.digest, b.digest)
  assert.match(a.digest, /^[0-9a-f]{20}$/)
  const changed = JSON.parse(JSON.stringify(baseDoc))
  changed.nodes[0].size = [1.2, 0.5, 2]
  assert.notEqual(md.build(changed).digest, a.digest)
})

/** 材质表不得写色值；token 解析不到必须报错，不回落默认色。 */
test('GT-MODELDOC-05 材质写字面色值 → 拒绝', () => {
  for (const base of ['#ff0000', '0xff0000', 'rgb(255,0,0)']) {
    assert.throws(
      () => md.build({ nodes: [{ id: 'b', type: 'box' }], materials: { m: { base } } }),
      (e: unknown) => e instanceof ModelDocError && e.code === 'E_MODEL_MATERIAL_LITERAL',
      base
    )
  }
})

test('GT-MODELDOC-06 token 解析不到 → 明确报错（不回落默认外观）', () => {
  assert.throws(
    () => md.build({ materials: { m: { base: 'color.unknown' } }, nodes: [{ id: 'b', type: 'box', material: 'm' }] }),
    (e: unknown) => e instanceof ModelDocError && e.code === 'E_MODEL_TOKEN_MISSING'
  )
})

test('GT-MODELDOC-07 未知节点类型 / 未知字段 / 坏引用 → 拒绝并给指针', () => {
  const cases: Array<[unknown, string]> = [
    [{ nodes: [{ id: 'b', type: 'helix' }] }, 'E_MODEL_NODE_TYPE'],
    [{ nodes: [{ id: 'b', type: 'box', wobble: 2 }] }, 'E_MODEL_UNKNOWN_FIELD'],
    [{ nodes: [{ id: 'b', type: 'group', children: ['ghost'] }] }, 'E_MODEL_REF_MISSING'],
    [{ nodes: [{ id: 'b', type: 'group', children: ['b'] }] }, 'E_MODEL_CYCLE'],
    [{ nodes: [{ id: 'b', type: 'box' }], units: 'furlong' }, 'E_MODEL_UNITS']
  ]
  for (const [doc, code] of cases) {
    assert.throws(
      () => md.build(doc),
      (e: unknown) => e instanceof ModelDocError && e.code === code,
      code
    )
  }
})

/** 子节点变换相对父节点；单位声明参与构造。 */
test('GR-MODELDOC-08 层级变换相对父节点；cm 单位按 0.01 缩放', () => {
  const built = md.build({
    units: 'cm',
    nodes: [
      { id: 'p', type: 'group', transform: { position: [100, 0, 0] }, children: ['c'] },
      { id: 'c', type: 'box', size: [20, 20, 20], transform: { position: [10, 0, 0] } }
    ]
  })
  const child = built.nodeIndex.c as any
  const world = new THREE.Vector3()
  child.getWorldPosition(world)
  assert.ok(Math.abs(world.x - 1.1) < 1e-9, 'world x ' + world.x)
  const box = new THREE.Box3().setFromObject(child)
  const size = new THREE.Vector3()
  box.getSize(size)
  assert.ok(Math.abs(size.x - 0.2) < 1e-6, 'size x ' + size.x)
})

test('GR-MODELDOC-09 顶点的构造顺序稳定（同文档同版本逐位一致）', () => {
  const g1 = (md.build(baseDoc).nodeIndex.box as any).geometry.attributes.position.array as Float32Array
  const g2 = (md.build(baseDoc).nodeIndex.box as any).geometry.attributes.position.array as Float32Array
  assert.equal(g1.length, g2.length)
  assert.deepEqual(Array.from(g1), Array.from(g2))
})

test('the official ModelDoc kit shares geometry without changing ordered local transforms or ray instance identities', () => {
  const sdk = install({ THREE }).bind({
    'color.text': '#e2e8f0',
    'color.surface': '#0f172a',
    'color.accent': '#38bdf8',
    'color.muted': '#64748b'
  })
  for (const name of ['kart', 'mascot']) {
    const doc = JSON.parse(
      readFileSync(
        new URL('../../../components/shots/modeldoc/assets/' + name + '.model.json', import.meta.url),
        'utf8'
      )
    )
    const scene = sdk.build(doc)
    assert.equal(sdk.build(doc).digest, scene.digest)
    const assembled = doc.nodes.filter((node: { type: string }) => node.type === 'instance')
    assert.ok(assembled.length > 0)
    for (const node of assembled) {
      const mesh = scene.nodeIndex[node.id] as InstanceType<typeof THREE.InstancedMesh>
      const source = scene.nodeIndex[node.source] as InstanceType<typeof THREE.Mesh>
      assert.ok(mesh.isInstancedMesh)
      assert.equal(mesh.count, node.transforms.length)
      assert.equal(mesh.geometry, source.geometry)
      assert.equal(mesh.material, source.material)
      for (const [index, t] of node.transforms.entries()) {
        const independent = new THREE.Object3D()
        independent.position.fromArray(t.position ?? [0, 0, 0])
        independent.rotation.fromArray(t.rotation ?? [0, 0, 0])
        independent.scale.fromArray(t.scale ?? [1, 1, 1])
        independent.updateMatrix()
        const actual = new THREE.Matrix4()
        mesh.getMatrixAt(index, actual)
        assert.deepEqual(actual.elements, Array.from(Float32Array.from(independent.matrix.elements)))
        const point = new THREE.Vector3().setFromMatrixPosition(actual)
        mesh.updateWorldMatrix(true, false)
        point.applyMatrix4(mesh.matrixWorld)
        if (node.id === 'wheels') {
          const ray = new THREE.Raycaster(point.clone().add(new THREE.Vector3(0, 10, 0)), new THREE.Vector3(0, -1, 0))
          assert.equal(ray.intersectObject(mesh)[0]?.instanceId, index)
        }
      }
    }
  }
})

test('ModelDoc instance positions convert document units once while preserving default rotation and authored scale', () => {
  const spec = {
    units: 'cm',
    materials: baseDoc.materials,
    nodes: [
      { id: 'piece', type: 'box', size: [10, 20, 30], material: 'body' },
      {
        id: 'copies',
        type: 'instance',
        source: 'piece',
        transforms: [{ position: [70, -120, 250], scale: [2, 3, 4] }, {}]
      }
    ]
  }
  const mesh = md.build(spec).nodeIndex.copies as InstanceType<typeof THREE.InstancedMesh>
  const matrix = new THREE.Matrix4()
  mesh.getMatrixAt(0, matrix)
  const expected = new THREE.Matrix4().makeScale(2, 3, 4).setPosition(0.7, -1.2, 2.5)
  assert.deepEqual(matrix.elements, Array.from(Float32Array.from(expected.elements)))
  mesh.getMatrixAt(1, matrix)
  assert.deepEqual(matrix.elements, new THREE.Matrix4().elements)
  const transforms = spec.nodes[1]!.transforms!
  Object.assign(transforms[0]!, { rotation: [0, NaN, 0] })
  assert.throws(() => md.build(spec), { pointer: '/nodes/copies/transforms/0/rotation[1]' })
})
