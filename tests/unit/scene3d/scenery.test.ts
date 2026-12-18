import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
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

test('路径扫掠经过竖直段与转角，退化段和零面积截面给出明确错误', () => {
  const path = [
    [0, 0, 0],
    [0, 2, 0],
    [0.4, 2.4, 0],
    [2, 2.4, 0]
  ]
  const section = [
    [-0.02, -0.04],
    [0.02, -0.04],
    [0.02, 0.04],
    [-0.02, 0.04]
  ]
  const rail = kit.sweep(path, section, 32)
  assert.ok(rail.attributes.position.array.every(Number.isFinite))
  assert.ok(rail.attributes.normal.array.every(Number.isFinite))
  rail.computeBoundingBox()
  assert.ok(rail.boundingBox.min.y <= 0 && rail.boundingBox.max.x >= 2)
  assert.throws(
    () =>
      kit.sweep(
        [
          [0, 0, 0],
          [0, 0, 0]
        ],
        section,
        5
      ),
    /E_SWEEP_INPUT/
  )
  assert.throws(
    () =>
      kit.sweep(
        path,
        [
          [0, 0],
          [0, 2],
          [0, 3]
        ],
        8
      ),
    /E_SWEEP_SECTION/
  )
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
  const group = kit.staticGroup([a, b, pane, pane2, distinct, callback])
  for (const o of [pane, pane2, distinct, callback]) assert.equal(o.parent, group)
  const instanced = group.children.find((o: any) => o.isInstancedMesh)
  assert.equal(instanced.count, 2)
  const result = new T.Matrix4()
  instanced.getMatrixAt(1, result)
  assert.deepEqual(result.elements, b.matrix.elements)
  const mixed = kit.staticGroup([a, new T.Mesh(new T.SphereGeometry(), mat)])
  assert.equal(mixed.children.length, 1)
  assert.equal(mixed.children[0].isBatchedMesh, true)
  assert.equal(mixed.children[0].instanceCount, 2)
  assert.throws(() => kit.staticGroup([pane]), /E_STATIC_PARENT/)
})

test('群体的坐站姿态与步行路径按本地时间重建，种子相同时逐矩阵复现', () => {
  const base = {
    position: [0, 0, 0],
    height: 1.8,
    seed: 73,
    outfit: kit.surface({ ...paint, kind: 'cloth' }),
    skin: new T.MeshStandardMaterial()
  }
  function group(seed: number) {
    return kit.crowd([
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
  assert.throws(() => kit.crowd([{ ...base, pose: 'walk', path: [[0, 0, 0]] }]), /E_ACTOR_PATH/)
  assert.throws(() => g.setTime(NaN), /E_ACTOR_TIME/)
})
