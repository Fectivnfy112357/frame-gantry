import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg'
import { roundSection, type XY } from '../../../packages/engine/scene3d/src/geometry/section.ts'
import { profileGeometry, type ProfileInput } from '../../../packages/engine/scene3d/src/geometry/solid-profile.ts'
import { mountedSolid, pattern } from '../../../packages/engine/scene3d/src/geometry/mounted-solid.ts'
const adapter = { Brush, Evaluator, ops: { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION } }
function mount() {
  const scene = new T.Scene(),
    leases: { dispose(): void }[] = []
  const build = mountedSolid(T, adapter, { readScene: () => scene, retainResource: (r) => leases.push(r) })
  return { scene, leases, build }
}
function volume(g: any) {
  const position = g.attributes.position
  function vertex(i: number) {
    return new T.Vector3().fromBufferAttribute(position, g.index ? g.index.getX(i) : i)
  }
  let result = 0
  for (let k = 0; k < (g.index?.count ?? position.count); k += 3) {
    const a = vertex(k),
      b = vertex(k + 1),
      c = vertex(k + 2)
    result += a.dot(b.cross(c)) / 6
  }
  return result
}
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-5, x + ' != ' + y)
const column: ProfileInput = {
  kind: 'revolve',
  axis: [0, 1, 0],
  radiusHeight: [
    [1, 0],
    [1, 2]
  ],
  profile: 'open',
  caps: 'both',
  divisions: 16,
  hardVertices: [],
  bands: ['wall'],
  fillets: []
}
const section: ProfileInput = {
  kind: 'extrude',
  totalDepth: 2,
  section: {
    outer: [
      [-3, -2],
      [-3, 2],
      [3, 2],
      [3, -2]
    ],
    holes: [
      [
        [-2, -1],
        [-1, -1],
        [-1, 1],
        [-2, 1]
      ],
      [
        [1, -1],
        [2, -1],
        [2, 1],
        [1, 1]
      ]
    ]
  }
}
test('回转柱封端没有零面积面，圆周缝焊合且 UV 分开，侧壁锐边与轴极点法线独立', () => {
  const { geometry: g, groups } = profileGeometry(T, column)
  assert.deepEqual(
    groups.map((row) => [row.count, row.slot]),
    [
      [48, 'start'],
      [96, 'wall'],
      [48, 'end']
    ]
  )
  near(volume(g), 16 * Math.sin(Math.PI / 8))
  const { position: p, normal: n, uv } = g.attributes
  near(n.getY(0), -1)
  near(n.getY(48), 0)
  near(n.getY(144), 1)
  near(uv.getY(48), 0.25)
  near(uv.getY(50), 0.75)
  near(uv.getX(48), 0)
  near(uv.getX(139), 1)
  assert.deepEqual([p.getX(48), p.getZ(48)], [p.getX(139), p.getZ(139)])
  for (const radiusHeight of [
    [
      [-1, 0],
      [1, 2]
    ],
    [
      [1, 0],
      [1, 0]
    ],
    [
      [1, 0],
      [2, 1],
      [1, 1],
      [2, 0]
    ]
  ])
    assert.throws(() => profileGeometry(T, { ...column, radiusHeight: radiusHeight as XY[] }))
  assert.throws(() => profileGeometry(T, { ...column, divisions: 2 }))
})
test('圆角直角切距等于半径，角端切线连续，重叠、凹角与开端拒绝', () => {
  const p: XY[] = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2]
  ]
  const spec = { vertex: 1, radius: 0.5, arcSteps: 4, slot: 'fillet' }
  const { rows } = roundSection(p, true, [spec])
  near(rows[1]![0], 1.5)
  near(rows[5]![1], 0.5)
  for (const [x, y] of rows.slice(1, 6)) near(Math.hypot(x - 1.5, y - 0.5), 0.5)
  assert.throws(() => roundSection(p, false, [{ ...spec, vertex: 0 }]))
  assert.throws(() => roundSection(p, true, [spec, spec]))
  assert.throws(() => roundSection(p, true, [spec, { ...spec, vertex: 2, radius: 1.6 }]))
  assert.throws(() =>
    roundSection(
      [
        [0, 0],
        [2, 0],
        [1, 1],
        [2, 2],
        [0, 2]
      ],
      true,
      [{ ...spec, vertex: 2 }]
    )
  )
})
test('双孔牌净体积、射线穿透、端盖斜面深度和分区逐面可验，孔塌陷及相切拒绝', () => {
  const { build, leases } = mount()
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide })
  const solid = build({ ...section, id: 'plate', material })
  assert.ok(solid.status === 'solid')
  near(volume(solid.object.geometry), 40)
  for (const x of [-1.5, 1.5, 0]) {
    const ray = new T.Raycaster(new T.Vector3(x, 0, 4), new T.Vector3(0, 0, -1))
    const hits: { faceIndex: number }[] = ray.intersectObject(solid.object)
    assert.equal(!!hits.length, x === 0)
    if (hits.length) assert.equal(solid.sourceAt(hits[0]!.faceIndex).slot, 'front')
  }
  const { geometry, groups } = profileGeometry(T, { ...section, edge: { axial: 0.2, lateral: 0.1, steps: 2 } })
  geometry.computeBoundingBox()
  near(geometry.boundingBox.max.z, 2)
  near(geometry.boundingBox.min.z, 0)
  near(geometry.boundingBox.max.x, 3.1)
  assert.equal(
    groups.reduce((n, g) => n + g.count, 0),
    geometry.attributes.position.count
  )
  assert.ok(groups.some((g) => g.slot === 'hole/1/back'))
  assert.throws(() => profileGeometry(T, { ...section, edge: { axial: 0.2, lateral: 0.6, steps: 2 } }))
  assert.throws(() =>
    profileGeometry(T, {
      ...section,
      section: {
        ...section.section,
        holes: [
          [
            [-3, 0],
            [-2, 0],
            [-2, 1]
          ]
        ]
      }
    })
  )
  solid.object.geometry.groups[0].materialIndex++
  assert.throws(() => solid.sourceAt(0), /stale mesh/)
  solid.object.geometry.groups[0].materialIndex--
  const parent = solid.object.parent
  solid.object.removeFromParent()
  parent.add(solid.object)
  assert.throws(() => solid.sourceAt(0), /stale mesh/)
  leases[0]!.dispose()
  assert.throws(() => solid.sourceAt(0))
})
test('按初始变换展开阵列，环阵逐件命中，拒绝模板重复、位置重复、透明及多槽强制合批', () => {
  const source = new T.Mesh(new T.BoxGeometry(0.5, 0.5, 0.5), new T.MeshBasicMaterial())
  source.position.x = 2
  const spec: Parameters<typeof pattern>[2] = {
    kind: 'array',
    source,
    pattern: 'radial',
    count: 4,
    pitch: 90,
    pivot: [0, 0, 0],
    axis: [0, 1, 0],
    followRotation: true,
    mode: 'instances'
  }
  const { object, ids } = pattern(T, 'seat', spec)
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2
    const ray = new T.Raycaster(new T.Vector3(2 * Math.cos(a), 2, -2 * Math.sin(a)), new T.Vector3(0, -1, 0))
    assert.equal(ids[ray.intersectObject(object)[0].instanceId], 'seat/' + i)
  }
  assert.throws(() => pattern(T, 'seat', { ...spec, count: 5 }))
  source.material.transparent = true
  assert.throws(() => pattern(T, 'seat', spec))
  assert.equal(pattern(T, 'seat', { ...spec, mode: 'separate' }).object.children.length, 4)
  source.material = [new T.MeshBasicMaterial()]
  assert.throws(() => pattern(T, 'seat', spec))
  new T.Scene().add(source)
  assert.throws(() => pattern(T, 'seat', { ...spec, mode: 'separate' }))
})
test('相交盒并交差的体积与新切面方向正确，分离有空交证明，开放输入拒绝', () => {
  const { build } = mount()
  const left = new T.Mesh(new T.BoxGeometry(2, 2, 2), new T.MeshBasicMaterial())
  const right = left.clone()
  right.position.set(1, 1, 1)
  const cutMaterial = new T.MeshBasicMaterial()
  for (const op of ['union', 'intersect', 'subtract'] as const) {
    const solid = build({
      kind: 'boolean',
      id: op,
      left,
      right,
      op,
      ...(op === 'subtract' ? { cutSlot: 'cut', cutMaterial } : {})
    })
    assert.ok(solid.status === 'solid')
    near(volume(solid.object.geometry), { union: 15, intersect: 1, subtract: 7 }[op])
    if (op === 'subtract') {
      const hit = new T.Raycaster(new T.Vector3(0.4, 0.6, 3), new T.Vector3(0, 0, -1)).intersectObject(solid.object)[0]
      near(hit.point.z, 0)
      near(hit.face.normal.z, 1)
      assert.equal(solid.sourceAt(hit.faceIndex).slot, 'cut')
      assert.equal(solid.object.material[hit.face.materialIndex], cutMaterial)
    }
  }
  right.position.x = 4
  assert.equal(build({ kind: 'boolean', id: 'none', left, right, op: 'intersect' }).status, 'empty')
  right.geometry = left.geometry.clone()
  const indices = Array.from(right.geometry.index.array)
  right.geometry.setIndex([...indices, ...indices.slice(0, 3)])
  right.geometry.groups.at(-1).count += 3
  assert.throws(() => build({ kind: 'boolean', id: 'duplicate', left, right, op: 'union' }), /open or invalid operand/)
  right.geometry.setIndex([indices[0], indices[2], indices[1], ...indices.slice(3)])
  right.geometry.groups.at(-1).count -= 3
  assert.throws(() => build({ kind: 'boolean', id: 'inverted', left, right, op: 'union' }), /open or invalid operand/)
  right.geometry = new T.PlaneGeometry()
  assert.throws(() => build({ kind: 'boolean', id: 'bad', left, right, op: 'union' }))
})
